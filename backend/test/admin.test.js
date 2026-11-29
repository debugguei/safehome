'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORTA = 4500 + Math.floor(Math.random() * 400);
const BASE = `http://localhost:${PORTA}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'safehome-adm-'));
const ADMIN = { email: 'admin@safehome.app', senha: 'Senha-Forte-De-Admin-42' };
let processo;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function chamar(caminho, { metodo = 'GET', corpo, token } = {}) {
  const headers = {};
  if (corpo !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(BASE + caminho, { method: metodo, headers, body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
  return { status: r.status, corpo: await r.json() };
}
const entrar = async (email, senha) => (await chamar('/api/v1/auth/entrar', { metodo: 'POST', corpo: { email, senha } }));

before(async () => {
  processo = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORTA), DATA_DIR, DATABASE_URL: '', ADMIN_EMAIL: ADMIN.email, ADMIN_SENHA: ADMIN.senha, CODIGO_CONVITE: 'convite-teste' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${BASE}/api/v1/health`); return; } catch (_) { await esperar(100); }
  }
  throw new Error('servidor não subiu');
});
after(() => { processo.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

test('ADMIN_EMAIL/ADMIN_SENHA criam a conta de administrador na inicialização', async () => {
  const r = await entrar(ADMIN.email, ADMIN.senha);
  assert.equal(r.status, 200);
  assert.equal(r.corpo.usuario.admin, true);
});

test('senhas óbvias são recusadas', async () => {
  for (const senha of ['12345678', 'admin123', 'aaaaaaaa', 'safehome123']) {
    const r = await chamar('/api/v1/auth/registrar', { metodo: 'POST', corpo: { nome: 'X', email: `x${senha}@a.com`, senha, convite: 'convite-teste' } });
    assert.equal(r.status, 400, senha);
  }
});

test('conta comum não acessa a administração', async () => {
  const r = await chamar('/api/v1/auth/registrar', { metodo: 'POST', corpo: { nome: 'Lucas', email: 'lucas@a.com', senha: 'lucas-senha-boa', convite: 'convite-teste' } });
  assert.equal(r.status, 201);
  assert.equal(r.corpo.usuario.admin, false);
  // A área de administração fica invisível: 404, igual a uma rota que não existe.
  assert.equal((await chamar('/api/v1/admin/usuarios', { token: r.corpo.token })).status, 404);
  assert.equal((await chamar('/api/v1/admin/usuarios')).status, 404);
  assert.equal((await chamar('/api/v1/admin/usuarios/remover', { metodo: 'POST', corpo: { id: 1 }, token: r.corpo.token })).status, 404);
});

test('administrador lista contas, redefine senha e remove', async () => {
  const adm = (await entrar(ADMIN.email, ADMIN.senha)).corpo.token;
  const lista = await chamar('/api/v1/admin/usuarios', { token: adm });
  assert.equal(lista.status, 200);
  const lucas = lista.corpo.usuarios.find((u) => u.email === 'lucas@a.com');
  assert.ok(lucas && !('senha_hash' in lucas));

  const tokenLucas = (await entrar('lucas@a.com', 'lucas-senha-boa')).corpo.token;
  const red = await chamar('/api/v1/admin/usuarios/redefinir-senha', { metodo: 'POST', corpo: { id: lucas.id }, token: adm });
  assert.equal(red.status, 200);
  assert.match(red.corpo.senha_temporaria, /^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}-[A-Za-z0-9]{4}$/);
  assert.equal((await chamar('/api/v1/status', { token: tokenLucas })).status, 401, 'sessão antiga deve cair');
  assert.equal((await entrar('lucas@a.com', 'lucas-senha-boa')).status, 401);
  assert.equal((await entrar('lucas@a.com', red.corpo.senha_temporaria)).status, 200);

  const eu = lista.corpo.usuarios.find((u) => u.email === ADMIN.email);
  assert.equal((await chamar('/api/v1/admin/usuarios/remover', { metodo: 'POST', corpo: { id: eu.id }, token: adm })).status, 400);
  assert.equal((await chamar('/api/v1/admin/usuarios/remover', { metodo: 'POST', corpo: { id: lucas.id }, token: adm })).status, 200);
  assert.equal((await entrar('lucas@a.com', red.corpo.senha_temporaria)).status, 401);
});

test('administrador promove outra conta', async () => {
  const adm = (await entrar(ADMIN.email, ADMIN.senha)).corpo.token;
  const r = await chamar('/api/v1/auth/registrar', { metodo: 'POST', corpo: { nome: 'Vini', email: 'vini@a.com', senha: 'vini-senha-boa', convite: 'convite-teste' } });
  const p = await chamar('/api/v1/admin/usuarios/admin', { metodo: 'POST', corpo: { id: r.corpo.usuario.id, admin: true }, token: adm });
  assert.equal(p.status, 200);
  assert.equal((await chamar('/api/v1/admin/usuarios', { token: r.corpo.token })).status, 200);
});

test('nenhum arquivo do servidor ou segredo pode ser baixado pelo site', async () => {
  const caminhos = ['/.env', '/.env.producao', '/server.js', '/contas.js', '/package.json', '/certificate.pem',
    '/data/usuarios.json', '/..%2f.env', '/..%2fserver.js', '/..%2f..%2fbackend%2f.env.producao', '/%2e%2e/server.js'];
  for (const c of caminhos) {
    const r = await fetch(BASE + c);
    const texto = await r.text();
    assert.ok(!texto.includes('ADMIN_SENHA') && !texto.includes('senha_hash') && !texto.includes('require('), `${c} vazou conteúdo (${r.status})`);
  }
});
