'use strict';

/**
 * Onde o SafeHome guarda os dados.
 * - Sem DATABASE_URL: arquivos em DATA_DIR (bom para testar no PC, sem instalar nada).
 * - Com DATABASE_URL: PostgreSQL (ex.: banco gerenciado da Square Cloud), via pacote `pg`.
 *
 * As duas classes têm a mesma interface. As gravações de leitura/evento são
 * "dispare e esqueça" (o servidor não espera o disco/banco para responder ao ESP32);
 * falhas aparecem em `estado` (usado no /api/v1/health).
 */

const fs = require('fs');
const path = require('path');

const MAX_ARQUIVO_BYTES = 5 * 1024 * 1024;
const DIAS_RETENCAO = Number(process.env.DIAS_RETENCAO) || 7;
// No PostgreSQL, gravar cada leitura (a cada 3 s) deixa o banco acordado 24 h e estoura
// o plano grátis do Neon (100 CU-horas/mês). Por padrão as leituras ficam só na memória
// (o gráfico usa as últimas 500); contas, eventos e nomes continuam no banco.
// SALVAR_LEITURAS=1 grava todas (só vale a pena em banco pago).
const SALVAR_LEITURAS = process.env.SALVAR_LEITURAS === '1';
const LIMPEZA_MS = 6 * 60 * 60 * 1000;

class ErroDuplicado extends Error {}

// ============================================================================
// Arquivos (NDJSON + JSON)
// ============================================================================
class ArmazenamentoArquivo {
  constructor(dir, log) {
    this.tipo = 'arquivo';
    this.dir = dir;
    this.log = log;
    this.estado = { gravando: true, erro: null, tipo: 'arquivo' };
    this.arq = {
      leituras: path.join(dir, 'leituras.ndjson'),
      eventos: path.join(dir, 'eventos.ndjson'),
      nomes: path.join(dir, 'nomes.json'),
      usuarios: path.join(dir, 'usuarios.json'),
      sessoes: path.join(dir, 'sessoes.json'),
    };
    this.usuarios = [];
    this.sessoes = {};
  }

  async iniciar() {
    fs.mkdirSync(this.dir, { recursive: true });
    this.usuarios = this.lerJson(this.arq.usuarios, []);
    this.sessoes = this.lerJson(this.arq.sessoes, {});
  }

  async fechar() {}

  lerJson(arquivo, padrao) {
    try { return fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')) || padrao : padrao; }
    catch (_) { return padrao; }
  }

  gravarJson(arquivo, obj) {
    const tmp = `${arquivo}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, arquivo);
  }

  ok() {
    if (!this.estado.gravando) this.log('info', 'gravação restabelecida');
    this.estado.gravando = true; this.estado.erro = null;
  }

  falha(err, oque) {
    this.estado.gravando = false; this.estado.erro = err.message;
    this.log('erro', 'falha ao gravar', { oque, erro: err.message });
  }

  anexar(arquivo, objeto) {
    try {
      if (fs.existsSync(arquivo) && fs.statSync(arquivo).size > MAX_ARQUIVO_BYTES) {
        fs.renameSync(arquivo, arquivo.replace(/\.ndjson$/, `-${Date.now()}.ndjson`));
      }
      fs.appendFileSync(arquivo, JSON.stringify(objeto) + '\n');
      this.ok();
    } catch (err) { this.falha(err, path.basename(arquivo)); }
  }

  lerUltimasLinhas(arquivo, n) {
    if (!fs.existsSync(arquivo)) return [];
    const tamanho = fs.statSync(arquivo).size;
    if (tamanho === 0) return [];
    const bloco = Math.min(tamanho, n * 1024 + 8192);
    const buffer = Buffer.alloc(bloco);
    const fd = fs.openSync(arquivo, 'r');
    try { fs.readSync(fd, buffer, 0, bloco, tamanho - bloco); } finally { fs.closeSync(fd); }
    const linhas = buffer.toString('utf8').split('\n').filter(Boolean);
    if (bloco < tamanho) linhas.shift();
    const objetos = [];
    for (const linha of linhas.slice(-n)) {
      try { objetos.push(JSON.parse(linha)); } catch (_) { /* ignora linha corrompida */ }
    }
    return objetos;
  }

  // ---- leituras / eventos / nomes ----
  async carregarLeituras(n) { return this.lerUltimasLinhas(this.arq.leituras, n); }
  async carregarEventos(n) { return this.lerUltimasLinhas(this.arq.eventos, n); }
  async carregarNomes() { return this.lerJson(this.arq.nomes, {}); }
  salvarLeitura(l) { this.anexar(this.arq.leituras, l); }
  salvarEvento(e) { this.anexar(this.arq.eventos, e); }
  async salvarNome(id, nome) {
    const nomes = this.lerJson(this.arq.nomes, {});
    nomes[id] = nome;
    this.gravarJson(this.arq.nomes, nomes);
  }

  // ---- contas ----
  async contarUsuarios() { return this.usuarios.length; }

  async criarUsuario({ nome, email, senhaHash, admin = false }) {
    if (this.usuarios.some((u) => u.email === email)) throw new ErroDuplicado('email');
    const id = this.usuarios.reduce((m, u) => Math.max(m, u.id), 0) + 1;
    const u = { id, nome, email, senha_hash: senhaHash, admin: Boolean(admin), criado_em: new Date().toISOString() };
    this.usuarios.push(u);
    this.gravarJson(this.arq.usuarios, this.usuarios);
    return { id, nome, email, admin: u.admin };
  }

  async usuarioPorEmail(email) {
    const u = this.usuarios.find((x) => x.email === email);
    return u ? { ...u, admin: Boolean(u.admin) } : null;
  }

  async usuarioPorId(id) {
    const u = this.usuarios.find((x) => x.id === id);
    return u ? { id: u.id, nome: u.nome, email: u.email, admin: Boolean(u.admin) } : null;
  }

  async listarUsuarios() {
    return this.usuarios.map((u) => ({ id: u.id, nome: u.nome, email: u.email, admin: Boolean(u.admin), criado_em: u.criado_em }));
  }

  async definirAdmin(id, admin) {
    const u = this.usuarios.find((x) => x.id === id);
    if (!u) return false;
    u.admin = Boolean(admin);
    this.gravarJson(this.arq.usuarios, this.usuarios);
    return true;
  }

  async removerUsuario(id) {
    const antes = this.usuarios.length;
    this.usuarios = this.usuarios.filter((u) => u.id !== id);
    if (this.usuarios.length === antes) return false;
    this.gravarJson(this.arq.usuarios, this.usuarios);
    await this.apagarSessoesDoUsuario(id);
    return true;
  }

  async atualizarSenha(id, senhaHash) {
    const u = this.usuarios.find((x) => x.id === id);
    if (!u) return false;
    u.senha_hash = senhaHash;
    this.gravarJson(this.arq.usuarios, this.usuarios);
    return true;
  }

  async criarSessao(tokenHash, usuarioId, expiraEm) {
    const agora = Date.now();
    for (const [k, s] of Object.entries(this.sessoes)) if (Date.parse(s.expira_em) < agora) delete this.sessoes[k];
    this.sessoes[tokenHash] = { usuario_id: usuarioId, expira_em: expiraEm.toISOString() };
    this.gravarJson(this.arq.sessoes, this.sessoes);
  }

  async sessao(tokenHash) {
    const s = this.sessoes[tokenHash];
    return s ? { usuario_id: s.usuario_id, expira_em: new Date(s.expira_em) } : null;
  }

  async apagarSessao(tokenHash) {
    if (this.sessoes[tokenHash]) { delete this.sessoes[tokenHash]; this.gravarJson(this.arq.sessoes, this.sessoes); }
  }

  async apagarSessoesDoUsuario(usuarioId) {
    for (const [k, s] of Object.entries(this.sessoes)) if (s.usuario_id === usuarioId) delete this.sessoes[k];
    this.gravarJson(this.arq.sessoes, this.sessoes);
  }
}

// ============================================================================
// PostgreSQL
// ============================================================================
const ESQUEMA = `
CREATE TABLE IF NOT EXISTS leituras (
  id BIGSERIAL PRIMARY KEY,
  recebido_em TIMESTAMPTZ NOT NULL,
  device_id TEXT NOT NULL,
  simulado BOOLEAN NOT NULL DEFAULT FALSE,
  fumaca INTEGER NOT NULL,
  gas_natural INTEGER NOT NULL,
  gas_glp INTEGER NOT NULL,
  rssi INTEGER,
  rede TEXT
);
CREATE INDEX IF NOT EXISTS leituras_device_em ON leituras (device_id, recebido_em);
CREATE TABLE IF NOT EXISTS eventos (
  sequencia INTEGER PRIMARY KEY,
  em TIMESTAMPTZ NOT NULL,
  device_id TEXT NOT NULL,
  dados JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS nomes (
  device_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usuarios (
  id BIGSERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS admin BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY,
  usuario_id BIGINT NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  expira_em TIMESTAMPTZ NOT NULL
);
`;

class ArmazenamentoPostgres {
  /** @param pool um pg.Pool (ou compatível) */
  constructor(pool, log) {
    this.tipo = 'postgres';
    this.pool = pool;
    this.log = log;
    this.estado = { gravando: true, erro: null, tipo: 'postgres', leituras_no_banco: SALVAR_LEITURAS };
    this.limpeza = null;
  }

  static criarPool() {
    let pg;
    try { pg = require('pg'); }
    catch (_) { throw new Error('DATABASE_URL definido, mas o pacote "pg" não está instalado. Rode "npm install" na pasta backend.'); }
    const arqCert = process.env.DB_CERT || path.join(__dirname, 'certificate.pem');
    let ssl;
    if (fs.existsSync(arqCert)) {
      // Square Cloud: o mesmo certificado serve de CA, cert e key.
      const cert = fs.readFileSync(arqCert, 'utf8');
      ssl = { ca: cert, cert, key: cert, rejectUnauthorized: process.env.DB_SSL_VERIFICAR !== '0' };
    } else if (process.env.DB_SSL === '1') {
      ssl = { rejectUnauthorized: process.env.DB_SSL_VERIFICAR !== '0' };
    }
    return new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 5 });
  }

  async iniciar() {
    for (const comando of ESQUEMA.split(';').map((s) => s.trim()).filter(Boolean)) await this.pool.query(comando);
    await this.limpar();
    this.limpeza = setInterval(() => this.limpar().catch(() => {}), LIMPEZA_MS);
    this.limpeza.unref?.();
  }

  async fechar() {
    if (this.limpeza) clearInterval(this.limpeza);
    await this.pool.end();
  }

  /** Apaga leituras e sessões antigas (o banco não cresce para sempre). */
  async limpar() {
    const limite = new Date(Date.now() - DIAS_RETENCAO * 86400000);
    await this.pool.query('DELETE FROM leituras WHERE recebido_em < $1', [limite]);
    await this.pool.query('DELETE FROM sessoes WHERE expira_em < $1', [new Date()]);
  }

  gravar(oque, sql, params) {
    this.pool.query(sql, params).then(
      () => { if (!this.estado.gravando) this.log('info', 'gravação restabelecida'); this.estado.gravando = true; this.estado.erro = null; },
      (err) => { this.estado.gravando = false; this.estado.erro = err.message; this.log('erro', 'falha ao gravar', { oque, erro: err.message }); },
    );
  }

  static paraLeitura(r) {
    const l = {
      recebido_em: new Date(r.recebido_em).toISOString(), device_id: r.device_id, simulado: Boolean(r.simulado),
      fumaca: r.fumaca, gas_natural: r.gas_natural, gas_glp: r.gas_glp,
    };
    if (r.rssi !== null && r.rssi !== undefined) l.rssi = r.rssi;
    if (r.rede !== null && r.rede !== undefined) l.rede = r.rede;
    return l;
  }

  async carregarLeituras(porDispositivo) {
    const desde = new Date(Date.now() - DIAS_RETENCAO * 86400000);
    const ids = await this.pool.query('SELECT DISTINCT device_id FROM leituras WHERE recebido_em > $1', [desde]);
    const todas = [];
    for (const { device_id: id } of ids.rows) {
      const r = await this.pool.query(
        'SELECT * FROM leituras WHERE device_id = $1 ORDER BY recebido_em DESC LIMIT $2', [id, porDispositivo]);
      todas.push(...r.rows.reverse().map(ArmazenamentoPostgres.paraLeitura));
    }
    return todas.sort((a, b) => a.recebido_em.localeCompare(b.recebido_em));
  }

  async carregarEventos(n) {
    const r = await this.pool.query('SELECT dados FROM eventos ORDER BY sequencia DESC LIMIT $1', [n]);
    return r.rows.map((x) => (typeof x.dados === 'string' ? JSON.parse(x.dados) : x.dados)).reverse();
  }

  async carregarNomes() {
    const r = await this.pool.query('SELECT device_id, nome FROM nomes');
    return Object.fromEntries(r.rows.map((x) => [x.device_id, x.nome]));
  }

  salvarLeitura(l) {
    if (!SALVAR_LEITURAS) return;
    this.gravar('leitura',
      'INSERT INTO leituras (recebido_em, device_id, simulado, fumaca, gas_natural, gas_glp, rssi, rede) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [l.recebido_em, l.device_id, l.simulado, l.fumaca, l.gas_natural, l.gas_glp, l.rssi ?? null, l.rede ?? null]);
  }

  salvarEvento(e) {
    this.gravar('evento',
      'INSERT INTO eventos (sequencia, em, device_id, dados) VALUES ($1,$2,$3,$4) ON CONFLICT (sequencia) DO UPDATE SET em = EXCLUDED.em, device_id = EXCLUDED.device_id, dados = EXCLUDED.dados',
      [e.sequencia, e.em, e.device_id, JSON.stringify(e)]);
  }

  async salvarNome(id, nome) {
    await this.pool.query(
      'INSERT INTO nomes (device_id, nome) VALUES ($1,$2) ON CONFLICT (device_id) DO UPDATE SET nome = EXCLUDED.nome', [id, nome]);
  }

  async contarUsuarios() {
    const r = await this.pool.query('SELECT COUNT(*)::int AS n FROM usuarios');
    return Number(r.rows[0].n);
  }

  async criarUsuario({ nome, email, senhaHash, admin = false }) {
    try {
      const r = await this.pool.query(
        'INSERT INTO usuarios (nome, email, senha_hash, admin) VALUES ($1,$2,$3,$4) RETURNING id, nome, email, admin', [nome, email, senhaHash, Boolean(admin)]);
      const u = r.rows[0];
      return { id: Number(u.id), nome: u.nome, email: u.email, admin: Boolean(u.admin) };
    } catch (err) {
      if (err.code === '23505' || /unique|duplicate/i.test(err.message)) throw new ErroDuplicado('email');
      throw err;
    }
  }

  async usuarioPorEmail(email) {
    const r = await this.pool.query('SELECT id, nome, email, senha_hash, admin FROM usuarios WHERE email = $1', [email]);
    return r.rows[0] ? { ...r.rows[0], id: Number(r.rows[0].id), admin: Boolean(r.rows[0].admin) } : null;
  }

  async usuarioPorId(id) {
    const r = await this.pool.query('SELECT id, nome, email, admin FROM usuarios WHERE id = $1', [id]);
    return r.rows[0] ? { ...r.rows[0], id: Number(r.rows[0].id), admin: Boolean(r.rows[0].admin) } : null;
  }

  async listarUsuarios() {
    const r = await this.pool.query('SELECT id, nome, email, admin, criado_em FROM usuarios ORDER BY id');
    return r.rows.map((u) => ({ id: Number(u.id), nome: u.nome, email: u.email, admin: Boolean(u.admin), criado_em: new Date(u.criado_em).toISOString() }));
  }

  async definirAdmin(id, admin) {
    const r = await this.pool.query('UPDATE usuarios SET admin = $2 WHERE id = $1', [id, Boolean(admin)]);
    return r.rowCount > 0;
  }

  async removerUsuario(id) {
    await this.pool.query('DELETE FROM sessoes WHERE usuario_id = $1', [id]);
    const r = await this.pool.query('DELETE FROM usuarios WHERE id = $1', [id]);
    return r.rowCount > 0;
  }

  async atualizarSenha(id, senhaHash) {
    const r = await this.pool.query('UPDATE usuarios SET senha_hash = $2 WHERE id = $1', [id, senhaHash]);
    return r.rowCount > 0;
  }

  async criarSessao(tokenHash, usuarioId, expiraEm) {
    await this.pool.query('INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES ($1,$2,$3)', [tokenHash, usuarioId, expiraEm]);
  }

  async sessao(tokenHash) {
    const r = await this.pool.query('SELECT usuario_id, expira_em FROM sessoes WHERE token_hash = $1', [tokenHash]);
    return r.rows[0] ? { usuario_id: Number(r.rows[0].usuario_id), expira_em: new Date(r.rows[0].expira_em) } : null;
  }

  async apagarSessao(tokenHash) { await this.pool.query('DELETE FROM sessoes WHERE token_hash = $1', [tokenHash]); }

  async apagarSessoesDoUsuario(usuarioId) { await this.pool.query('DELETE FROM sessoes WHERE usuario_id = $1', [usuarioId]); }
}

function criarArmazenamento({ dataDir, log }) {
  if (process.env.DATABASE_URL) return new ArmazenamentoPostgres(ArmazenamentoPostgres.criarPool(), log);
  return new ArmazenamentoArquivo(dataDir, log);
}

module.exports = { criarArmazenamento, ArmazenamentoArquivo, ArmazenamentoPostgres, ErroDuplicado };
