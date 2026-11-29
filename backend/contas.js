'use strict';

/**
 * Contas de usuário do app SafeHome.
 * - Senhas: scrypt com sal aleatório (nunca guardamos a senha).
 * - Sessão: token aleatório entregue ao app; no banco fica só o SHA-256 dele.
 * - Cadastro: se CODIGO_CONVITE estiver definido, exige o código. Se não estiver,
 *   só o PRIMEIRO cadastro é livre (a dona da casa); depois disso fica fechado.
 */

const crypto = require('crypto');
const { ErroDuplicado } = require('./armazenamento');

const SESSAO_MS = (Number(process.env.SESSAO_DIAS) || 30) * 86400000;
const SCRYPT = { N: 16384, r: 8, p: 1, tamanho: 64 };
const MAX_FALHAS = 10;
// O app consulta o servidor a cada 3 s. Sem cache, cada consulta iria ao banco conferir o login
// e o Neon nunca dormiria. Guardamos sessões e o total de contas na memória por alguns minutos.
const CACHE_SESSAO_MS = 5 * 60 * 1000;
const CACHE_CONTAGEM_MS = 10 * 60 * 1000;
const JANELA_FALHAS_MS = 15 * 60 * 1000;

class ErroConta extends Error {
  constructor(status, codigo, mensagem) { super(mensagem); this.status = status; this.codigo = codigo; }
}

function scrypt(senha, sal, { N, r, p, tamanho }) {
  return new Promise((ok, falha) => crypto.scrypt(senha, sal, tamanho, { N, r, p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? falha(e) : ok(k))));
}

async function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  const chave = await scrypt(senha, sal, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${sal.toString('base64')}$${chave.toString('base64')}`;
}

async function conferirSenha(senha, armazenado) {
  const partes = String(armazenado || '').split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, N, r, p, sal64, chave64] = partes;
  const esperado = Buffer.from(chave64, 'base64');
  const chave = await scrypt(senha, Buffer.from(sal64, 'base64'), { N: Number(N), r: Number(r), p: Number(p), tamanho: esperado.length });
  return chave.length === esperado.length && crypto.timingSafeEqual(chave, esperado);
}

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

function limparEmail(email) { return typeof email === 'string' ? email.trim().toLowerCase() : ''; }

function validarEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Senhas óbvias recusadas mesmo tendo o tamanho mínimo.
const SENHAS_FRACAS = new Set(['12345678', '123456789', '1234567890', '87654321', 'password', 'senha123', 'senha1234',
  'admin123', 'admin1234', 'administrador', 'adminadmin', 'qwerty123', 'safehome', 'safehome123', '11111111', '00000000']);

function validarSenha(senha, minimo = 8) {
  if (typeof senha !== 'string' || senha.length < minimo) throw new ErroConta(400, 'SENHA_FRACA', `A senha precisa ter pelo menos ${minimo} caracteres.`);
  if (senha.length > 128) throw new ErroConta(400, 'SENHA_LONGA', 'A senha pode ter no máximo 128 caracteres.');
  if (SENHAS_FRACAS.has(senha.toLowerCase()) || /^(.)\1+$/.test(senha)) {
    throw new ErroConta(400, 'SENHA_FRACA', 'Essa senha é fácil demais de adivinhar. Escolha outra.');
  }
}

/** Senha temporária legível (sem 0/O/1/l), usada quando o administrador redefine uma conta. */
function senhaTemporaria() {
  const letras = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(14);
  let s = '';
  for (const b of bytes) s += letras[b % letras.length];
  return `${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10)}`;
}

class Contas {
  constructor(store, { convite = process.env.CODIGO_CONVITE || '' } = {}) {
    this.store = store;
    this.convite = convite;
    this.falhas = new Map(); // ip -> { n, desde }
    this.cacheSessoes = new Map(); // hash do token -> { usuario, expira, ate }
    this.cacheContagem = null;     // { n, ate }
    // Hash "falso" para gastar o mesmo tempo quando o e-mail não existe.
    this.hashFalso = hashSenha(crypto.randomBytes(12).toString('hex'));
  }

  async totalUsuarios() {
    if (this.cacheContagem && this.cacheContagem.ate > Date.now()) return this.cacheContagem.n;
    const n = await this.store.contarUsuarios();
    this.cacheContagem = { n, ate: Date.now() + CACHE_CONTAGEM_MS };
    return n;
  }

  async modoCadastro() {
    if (this.convite) return 'convite';
    return (await this.totalUsuarios()) === 0 ? 'aberto' : 'fechado';
  }

  esquecerSessoes(filtro) {
    for (const [k, v] of this.cacheSessoes) if (filtro(k, v)) this.cacheSessoes.delete(k);
  }

  async novaSessao(usuario) {
    const token = crypto.randomBytes(32).toString('base64url');
    const expira = new Date(Date.now() + SESSAO_MS);
    await this.store.criarSessao(hashToken(token), usuario.id, expira);
    return { token, expira_em: expira.toISOString(), usuario: { id: usuario.id, nome: usuario.nome, email: usuario.email, admin: Boolean(usuario.admin) } };
  }

  async registrar(dados) {
    const nome = typeof dados.nome === 'string' ? dados.nome.trim() : '';
    const email = limparEmail(dados.email);
    if (!nome || nome.length > 60) throw new ErroConta(400, 'NOME_INVALIDO', 'Informe seu nome (até 60 caracteres).');
    if (!validarEmail(email)) throw new ErroConta(400, 'EMAIL_INVALIDO', 'E-mail inválido.');
    validarSenha(dados.senha);

    const modo = await this.modoCadastro();
    if (modo === 'fechado') throw new ErroConta(403, 'CADASTRO_FECHADO', 'O cadastro está fechado. Peça um código de convite para quem administra o SafeHome.');
    if (modo === 'convite') {
      const enviado = Buffer.from(String(dados.convite || '').trim());
      const certo = Buffer.from(this.convite);
      if (enviado.length !== certo.length || !crypto.timingSafeEqual(enviado, certo)) {
        throw new ErroConta(403, 'CONVITE_INVALIDO', 'Código de convite inválido.');
      }
    }

    let usuario;
    // Cadastro aberto confere de novo no banco (sem cache) para não deixar passar duas "primeiras contas".
    if (modo === 'aberto' && (await this.store.contarUsuarios()) > 0) {
      this.cacheContagem = null;
      throw new ErroConta(403, 'CADASTRO_FECHADO', 'O cadastro está fechado. Peça um código de convite para quem administra o SafeHome.');
    }
    try { usuario = await this.store.criarUsuario({ nome, email, senhaHash: await hashSenha(dados.senha) }); this.cacheContagem = null; }
    catch (err) {
      if (err instanceof ErroDuplicado) throw new ErroConta(409, 'EMAIL_EM_USO', 'Já existe uma conta com esse e-mail.');
      throw err;
    }
    return this.novaSessao(usuario);
  }

  bloqueado(ip) {
    const f = this.falhas.get(ip);
    if (!f) return false;
    if (Date.now() - f.desde > JANELA_FALHAS_MS) { this.falhas.delete(ip); return false; }
    return f.n >= MAX_FALHAS;
  }

  contarFalha(ip) {
    const f = this.falhas.get(ip);
    if (!f || Date.now() - f.desde > JANELA_FALHAS_MS) this.falhas.set(ip, { n: 1, desde: Date.now() });
    else f.n += 1;
    if (this.falhas.size > 5000) this.falhas.clear(); // evita crescer sem limite
  }

  async entrar(dados, ip) {
    if (this.bloqueado(ip)) throw new ErroConta(429, 'MUITAS_TENTATIVAS', 'Muitas tentativas. Espere 15 minutos e tente de novo.');
    const email = limparEmail(dados.email);
    const senha = typeof dados.senha === 'string' ? dados.senha : '';
    const usuario = email ? await this.store.usuarioPorEmail(email) : null;
    const ok = await conferirSenha(senha, usuario ? usuario.senha_hash : await this.hashFalso);
    if (!usuario || !ok) {
      this.contarFalha(ip);
      throw new ErroConta(401, 'CREDENCIAIS', 'E-mail ou senha incorretos.');
    }
    this.falhas.delete(ip);
    return this.novaSessao(usuario);
  }

  tokenDe(req) {
    const h = String(req.headers.authorization || '');
    return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  }

  /** Usuário da sessão ou null. */
  async autenticar(req) {
    const token = this.tokenDe(req);
    if (!token || token.length > 200) return null;
    const h = hashToken(token);
    const agora = Date.now();
    const c = this.cacheSessoes.get(h);
    if (c && c.ate > agora && c.expira > agora) return c.usuario;
    const s = await this.store.sessao(h);
    if (!s) { this.cacheSessoes.delete(h); return null; }
    if (s.expira_em.getTime() < agora) { this.cacheSessoes.delete(h); await this.store.apagarSessao(h); return null; }
    const usuario = await this.store.usuarioPorId(s.usuario_id);
    if (!usuario) return null;
    if (this.cacheSessoes.size > 1000) this.cacheSessoes.clear();
    this.cacheSessoes.set(h, { usuario, expira: s.expira_em.getTime(), ate: agora + CACHE_SESSAO_MS });
    return usuario;
  }

  async sair(req) {
    const token = this.tokenDe(req);
    if (token) { this.cacheSessoes.delete(hashToken(token)); await this.store.apagarSessao(hashToken(token)); }
  }

  async trocarSenha(usuario, dados) {
    const completo = await this.store.usuarioPorEmail(usuario.email);
    if (!completo || !(await conferirSenha(String(dados.atual || ''), completo.senha_hash))) {
      throw new ErroConta(401, 'CREDENCIAIS', 'Senha atual incorreta.');
    }
    validarSenha(dados.nova);
    await this.store.atualizarSenha(usuario.id, await hashSenha(dados.nova));
    await this.store.apagarSessoesDoUsuario(usuario.id);
    this.esquecerSessoes((_, v) => v.usuario.id === usuario.id);
    return this.novaSessao(usuario);
  }

  // ------------------------------------------------------------------ administração

  /**
   * Garante que a conta de administrador definida em ADMIN_EMAIL / ADMIN_SENHA existe.
   * Se o e-mail já tem conta, só vira administradora (a senha não é trocada, a menos que ADMIN_REDEFINIR=1).
   */
  async garantirAdmin({ email, senha, nome = 'Administrador', redefinir = false }) {
    const e = limparEmail(email);
    if (!validarEmail(e)) throw new Error('ADMIN_EMAIL inválido.');
    const existente = await this.store.usuarioPorEmail(e);
    if (existente) {
      if (!existente.admin) await this.store.definirAdmin(existente.id, true);
      if (redefinir) {
        validarSenha(senha, 12);
        await this.store.atualizarSenha(existente.id, await hashSenha(senha));
        await this.store.apagarSessoesDoUsuario(existente.id);
      }
      this.esquecerSessoes((_, v) => v.usuario.id === existente.id);
      return { criado: false, id: existente.id };
    }
    validarSenha(senha, 12);
    const u = await this.store.criarUsuario({ nome, email: e, senhaHash: await hashSenha(senha), admin: true });
    this.cacheContagem = null;
    return { criado: true, id: u.id };
  }

  async listarUsuarios() { return this.store.listarUsuarios(); }

  async alvo(id) {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) throw new ErroConta(400, 'INVALID_PARAMETER', 'Conta inválida.');
    const u = await this.store.usuarioPorId(n);
    if (!u) throw new ErroConta(404, 'NOT_FOUND', 'Conta não encontrada.');
    return u;
  }

  /** Gera uma senha temporária para a conta e desconecta todos os aparelhos dela. */
  async redefinirSenha(admin, id) {
    const u = await this.alvo(id);
    const senha = senhaTemporaria();
    await this.store.atualizarSenha(u.id, await hashSenha(senha));
    await this.store.apagarSessoesDoUsuario(u.id);
    this.esquecerSessoes((_, v) => v.usuario.id === u.id);
    return { usuario: u, senha_temporaria: senha, por: admin.id };
  }

  async definirAdmin(admin, id, valor) {
    const u = await this.alvo(id);
    if (u.id === admin.id && !valor) throw new ErroConta(400, 'PROPRIA_CONTA', 'Você não pode tirar o seu próprio acesso de administrador.');
    await this.store.definirAdmin(u.id, Boolean(valor));
    this.esquecerSessoes((_, v) => v.usuario.id === u.id);
    return { ...u, admin: Boolean(valor) };
  }

  async removerUsuario(admin, id) {
    const u = await this.alvo(id);
    if (u.id === admin.id) throw new ErroConta(400, 'PROPRIA_CONTA', 'Você não pode remover a sua própria conta.');
    await this.store.removerUsuario(u.id);
    this.esquecerSessoes((_, v) => v.usuario.id === u.id);
    this.cacheContagem = null;
    return u;
  }
}

module.exports = { Contas, ErroConta, hashSenha, conferirSenha };
