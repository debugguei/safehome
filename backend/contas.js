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

function validarSenha(senha) {
  if (typeof senha !== 'string' || senha.length < 8) throw new ErroConta(400, 'SENHA_FRACA', 'A senha precisa ter pelo menos 8 caracteres.');
  if (senha.length > 128) throw new ErroConta(400, 'SENHA_LONGA', 'A senha pode ter no máximo 128 caracteres.');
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
    return { token, expira_em: expira.toISOString(), usuario: { id: usuario.id, nome: usuario.nome, email: usuario.email } };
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
}

module.exports = { Contas, ErroConta, hashSenha, conferirSenha };
