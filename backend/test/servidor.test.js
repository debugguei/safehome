'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORTA = 3900 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORTA}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'safehome-'));
const STATIC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'safehome-app-'));
fs.writeFileSync(path.join(STATIC_DIR, 'index.html'), '<!doctype html><title>SafeHome</title>');
fs.writeFileSync(path.join(STATIC_DIR, 'main.js'), 'console.log(1)');
let processo;
let TOKEN_APP = '';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Chama a API do app já com o login da usuária de teste (use semLogin: true para testar sem). */
async function json(caminho, opcoes = {}, { semLogin = false, token } = {}) {
  const headers = { ...(opcoes.headers || {}) };
  const t = token ?? TOKEN_APP;
  if (!semLogin && t) headers.Authorization = `Bearer ${t}`;
  const r = await fetch(BASE + caminho, { ...opcoes, headers });
  return { status: r.status, corpo: await r.json() };
}
const post = (caminho, corpo, extra) => json(caminho, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
}, extra);
function enviar(leitura, { simulado = false, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Device-Token'] = token;
  return fetch(`${BASE}/api/gas${simulado ? '?simulado=1' : ''}`, {
    method: 'POST', headers, body: typeof leitura === 'string' ? leitura : JSON.stringify(leitura),
  });
}

before(async () => {
  processo = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORTA), DATA_DIR, STATIC_DIR, OFFLINE_MS: '1500', TESTE_MS: '1000', CODIGO_CONVITE: '', DATABASE_URL: '' }, stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${BASE}/api/v1/health`); break; } catch (_) { await esperar(100); }
    if (i === 49) throw new Error('servidor não subiu');
  }
  // Primeira conta: cadastro livre (dona da casa).
  const r = await post('/api/v1/auth/registrar', { nome: 'Rafa', email: 'Rafa@Exemplo.com ', senha: 'senha-forte-1' }, { semLogin: true });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  TOKEN_APP = r.corpo.token;
});
after(() => { processo.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(STATIC_DIR, { recursive: true, force: true }); });

test('health responde OK com versão e contagem de dispositivos', async () => {
  const { status, corpo } = await json('/api/v1/health');
  assert.equal(status, 200);
  assert.equal(corpo.status, 'OK');
  assert.equal(corpo.versao, '2.0.0');
  assert.equal(corpo.armazenamento.tipo, 'arquivo');
  assert.equal(typeof corpo.dispositivos, 'number');
});

test('leitura válida vira NORMAL e aparece em devices[]', async () => {
  const r = await enviar({ fumaca: 1000, gas_nat: 900, gas_but: 950, device_id: 'esp32-1' });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'lido');
  const { corpo } = await json('/api/v1/status');
  assert.equal(corpo.overall_state, 'NORMAL');
  const d = corpo.devices.find((x) => x.device_id === 'esp32-1');
  assert.ok(d && d.sensores.fumaca.adc_raw === 1000);
});

test('leitura acima do limite vira CRITICO e gera evento com device_id', async () => {
  await enviar({ fumaca: 1800, gas_nat: 900, gas_but: 950, device_id: 'esp32-1' });
  const { corpo } = await json('/api/v1/status');
  assert.equal(corpo.overall_state, 'CRITICO');
  const ev = await json('/api/v1/events?limit=1');
  assert.equal(ev.corpo.events[0].para, 'CRITICO');
  assert.equal(ev.corpo.events[0].device_id, 'esp32-1');
});

test('segundo dispositivo é independente e o agregado é o pior', async () => {
  await enviar({ fumaca: 1000, gas_nat: 900, gas_but: 950, device_id: 'cozinha' });
  const { corpo } = await json('/api/v1/status');
  assert.equal(corpo.devices.length >= 2, true);
  // esp32-1 ainda CRITICO do teste anterior -> agregado CRITICO
  assert.equal(corpo.overall_state, 'CRITICO');
  const cozinha = corpo.devices.find((d) => d.device_id === 'cozinha');
  assert.equal(cozinha.overall_state, 'NORMAL');
});

test('eventos filtram por device_id', async () => {
  const { corpo } = await json('/api/v1/events?limit=200&device_id=cozinha');
  assert.ok(corpo.events.every((e) => e.device_id === 'cozinha'));
});

test('readings retorna histórico do dispositivo pedido, mais novo primeiro', async () => {
  const { status, corpo } = await json('/api/v1/readings?limit=5&device_id=esp32-1');
  assert.equal(status, 200);
  assert.equal(corpo.device_id, 'esp32-1');
  const t = corpo.readings.map((l) => Date.parse(l.recebido_em));
  assert.deepEqual(t, [...t].sort((a, b) => b - a));
});

test('autoteste força CRITICO temporário e depois volta', async () => {
  await enviar({ fumaca: 100, gas_nat: 100, gas_but: 100, device_id: 'cozinha' });
  let s = await json('/api/v1/status');
  assert.equal(s.corpo.devices.find((d) => d.device_id === 'cozinha').overall_state, 'NORMAL');
  const t = await json('/api/v1/selftest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_id: 'cozinha' }) });
  assert.equal(t.corpo.status, 'TESTE_INICIADO');
  s = await json('/api/v1/status');
  const d = s.corpo.devices.find((x) => x.device_id === 'cozinha');
  assert.equal(d.overall_state, 'CRITICO');
  assert.equal(d.teste, true);
  await esperar(1300); // TESTE_MS=1000
  s = await json('/api/v1/status');
  assert.equal(s.corpo.devices.find((x) => x.device_id === 'cozinha').overall_state, 'NORMAL');
});

test('renomear dispositivo persiste o nome em devices[]', async () => {
  const r = await json('/api/v1/devices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_id: 'cozinha', nome: 'Cozinha' }) });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.nome, 'Cozinha');
  const s = await json('/api/v1/status');
  assert.equal(s.corpo.devices.find((d) => d.device_id === 'cozinha').nome, 'Cozinha');
});

test('renomear rejeita nome vazio e device_id inválido', async () => {
  assert.equal((await json('/api/v1/devices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_id: 'x', nome: '' }) })).status, 400);
  assert.equal((await json('/api/v1/devices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_id: 'a b', nome: 'ok' }) })).status, 400);
});

test('valores inválidos e device_id inválido são rejeitados com 400', async () => {
  for (const ruim of [{ fumaca: 1000 }, { fumaca: -1, gas_nat: 1, gas_but: 1 }, { fumaca: 9999, gas_nat: 1, gas_but: 1 }, { fumaca: 1, gas_nat: 1, gas_but: 1, device_id: 'id invalido!' }, '{nao json']) {
    assert.equal((await enviar(ruim)).status, 400, JSON.stringify(ruim));
  }
});

test('corpo acima de 1 KB -> 413; limit inválido -> 400', async () => {
  assert.equal((await enviar('x'.repeat(2000))).status, 413);
  assert.equal((await json('/api/v1/events?limit=0')).status, 400);
  assert.equal((await json('/api/v1/readings?limit=99999')).status, 400);
});

test('sem leitura por OFFLINE_MS vira SEM_CONEXAO', async () => {
  await enviar({ fumaca: 50, gas_nat: 50, gas_but: 50, device_id: 'temp' });
  await esperar(1800);
  const { corpo } = await json('/api/v1/status');
  assert.equal(corpo.devices.find((d) => d.device_id === 'temp').overall_state, 'SEM_CONEXAO');
});

test('rota desconhecida 404; método errado 405', async () => {
  assert.equal((await json('/api/nada')).status, 404);
  assert.equal((await fetch(`${BASE}/api/v1/status`, { method: 'DELETE' })).status, 405);
});

test('serve o app: index na raiz, rotas do app caem no index, arquivos com MIME certo', async () => {
  const raiz = await fetch(`${BASE}/`);
  assert.equal(raiz.status, 200);
  assert.match(raiz.headers.get('content-type'), /text\/html/);
  assert.match(await raiz.text(), /SafeHome/);
  const rota = await fetch(`${BASE}/tabs/inicio`);
  assert.equal(rota.status, 200);
  assert.match(await rota.text(), /SafeHome/);
  const js = await fetch(`${BASE}/main.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${BASE}/naoexiste.js`)).status, 404);
  assert.equal((await fetch(`${BASE}/..%2f..%2f..%2fetc%2fpasswd`)).status, 403);
});

// ---------------------------------------------------------------- contas
test('rotas do app exigem login; health e app continuam públicos', async () => {
  assert.equal((await json('/api/v1/status', {}, { semLogin: true })).status, 401);
  assert.equal((await json('/api/v1/events', {}, { semLogin: true })).status, 401);
  assert.equal((await post('/api/v1/selftest', {}, { semLogin: true })).status, 401);
  assert.equal((await json('/api/v1/status', {}, { token: 'token-inventado' })).status, 401);
  assert.equal((await json('/api/v1/health', {}, { semLogin: true })).status, 200);
  assert.equal((await fetch(`${BASE}/`)).status, 200);
});

test('depois da primeira conta, o cadastro fica fechado', async () => {
  const cfg = await json('/api/v1/auth/config', {}, { semLogin: true });
  assert.equal(cfg.corpo.cadastro, 'fechado');
  const r = await post('/api/v1/auth/registrar', { nome: 'Outra', email: 'outra@exemplo.com', senha: 'senha-forte-2' }, { semLogin: true });
  assert.equal(r.status, 403);
  assert.equal(r.corpo.error.code, 'CADASTRO_FECHADO');
});

test('entrar: e-mail sem diferença de maiúsculas, senha errada dá 401, eu devolve a usuária', async () => {
  const ok = await post('/api/v1/auth/entrar', { email: 'rafa@exemplo.com', senha: 'senha-forte-1' }, { semLogin: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.corpo.usuario.nome, 'Rafa');
  assert.ok(!('senha_hash' in ok.corpo.usuario));
  const ruim = await post('/api/v1/auth/entrar', { email: 'rafa@exemplo.com', senha: 'errada123' }, { semLogin: true });
  assert.equal(ruim.status, 401);
  const eu = await json('/api/v1/auth/eu', {}, { token: ok.corpo.token });
  assert.equal(eu.corpo.usuario.email, 'rafa@exemplo.com');
});

test('a senha não fica salva em texto no disco', async () => {
  const bruto = fs.readFileSync(path.join(DATA_DIR, 'usuarios.json'), 'utf8');
  assert.ok(!bruto.includes('senha-forte-1'));
  assert.match(bruto, /scrypt\$/);
});

test('sair invalida o token', async () => {
  const s = await post('/api/v1/auth/entrar', { email: 'rafa@exemplo.com', senha: 'senha-forte-1' }, { semLogin: true });
  assert.equal((await json('/api/v1/status', {}, { token: s.corpo.token })).status, 200);
  assert.equal((await post('/api/v1/auth/sair', {}, { token: s.corpo.token })).status, 200);
  assert.equal((await json('/api/v1/status', {}, { token: s.corpo.token })).status, 401);
});

test('validações de cadastro', async () => {
  for (const ruim of [{ nome: '', email: 'a@b.co', senha: '12345678' }, { nome: 'A', email: 'sem-arroba', senha: '12345678' }, { nome: 'A', email: 'a@b.co', senha: 'curta' }]) {
    assert.equal((await post('/api/v1/auth/registrar', ruim, { semLogin: true })).status, 400, JSON.stringify(ruim));
  }
});

test('ESP32: /api/gas/teste dispara o teste sem login e rede/rssi aparecem no status', async () => {
  const r = await fetch(`${BASE}/api/gas/teste`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_id: 'esp-teste' }) });
  assert.equal(r.status, 200);
  await enviar({ fumaca: 10, gas_nat: 10, gas_but: 10, device_id: 'esp-rede', rssi: -61, rede: 'Casa_2G' });
  const { corpo } = await json('/api/v1/status');
  assert.equal(corpo.devices.find((d) => d.device_id === 'esp-teste').teste, true);
  const d = corpo.devices.find((x) => x.device_id === 'esp-rede');
  assert.equal(d.rede, 'Casa_2G');
  assert.equal(d.rssi, -61);
});
