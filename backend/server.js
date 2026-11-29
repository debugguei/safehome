'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
// .env opcional (na Discloud as variáveis podem ir num .env dentro do zip).
// Precisa vir antes de ler qualquer process.env.
try { if (fs.existsSync(path.join(__dirname, '.env'))) process.loadEnvFile(path.join(__dirname, '.env')); }
catch (err) { console.error('Não foi possível ler o .env:', err.message); }
const { criarArmazenamento } = require('./armazenamento');
const { Contas, ErroConta } = require('./contas');

const VERSAO = '2.0.0';
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || '';
// Pasta do app Ionic compilado (npm run build em app/). O servidor entrega o app
// no mesmo endereço da API, então o celular só precisa abrir http://IP_DO_PC:3000
// No pacote da Square Cloud o app fica em ./public; no projeto, em ../app/www/browser.
const STATIC_DIR = path.resolve(process.env.STATIC_DIR
  || (fs.existsSync(path.join(__dirname, 'public', 'index.html')) ? path.join(__dirname, 'public') : path.join(__dirname, '..', 'app', 'www', 'browser')));
// Login obrigatório para o app (status, histórico, teste...). AUTH_OBRIGATORIO=0 desliga.
const AUTH_OBRIGATORIO = process.env.AUTH_OBRIGATORIO !== '0';

const LIMIARES = {
  fumaca: Number(process.env.LIMIAR_FUMACA) || 1500,
  gas_natural: Number(process.env.LIMIAR_GAS_NAT) || 1500,
  gas_glp: Number(process.env.LIMIAR_GAS_BUT) || 1500,
};
const FRACAO_ATENCAO = 0.8;
const OFFLINE_MS = Number(process.env.OFFLINE_MS) || 15000;
const TESTE_MS = Number(process.env.TESTE_MS) || 12000;
const CHECAGEM_MS = 3000;
const MAX_EVENTOS = 200;
const MAX_LEITURAS = 500;
const ADC_MAX = 4095;
const MAX_CORPO_BYTES = 1024;
const ID_PADRAO = 'esp32-1';
const INICIO = Date.now();

const ORDEM = { NORMAL: 0, ATENCAO: 1, CRITICO: 2 };
const CAMPOS_ENTRADA = { fumaca: 'fumaca', gas_natural: 'gas_nat', gas_glp: 'gas_but' };
const SENSORES = Object.keys(CAMPOS_ENTRADA);

/** id -> { ultimaLeitura, ultimoEstado, leituras:[], teste:{ate}|null } */
const dispositivos = new Map();
let eventos = [];
let sequencia = 0;
let nomes = {};
let leiturasRecebidas = 0;
let store = null;
let contas = null;

class CorpoGrande extends Error {}

function log(nivel, mensagem, extra) {
  const linha = { em: new Date().toISOString(), nivel, mensagem, ...(extra || {}) };
  (nivel === 'erro' ? console.error : console.log)(JSON.stringify(linha));
}

function idValido(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(id);
}

function disp(id) {
  let d = dispositivos.get(id);
  if (!d) {
    d = { ultimaLeitura: null, ultimoEstado: null, leituras: [], teste: null };
    dispositivos.set(id, d);
  }
  return d;
}

function nomeDe(id) {
  return nomes[id] || `Sensor ${id}`;
}

async function restaurar() {
  try { nomes = (await store.carregarNomes()) || {}; } catch (_) { nomes = {}; }
  for (const leitura of await store.carregarLeituras(MAX_LEITURAS)) {
    const id = leitura.device_id || ID_PADRAO;
    const d = disp(id);
    d.leituras.push(leitura);
    if (d.leituras.length > MAX_LEITURAS) d.leituras.shift();
    d.ultimaLeitura = leitura;
  }
  eventos = await store.carregarEventos(MAX_EVENTOS);
  if (eventos.length) {
    sequencia = eventos[eventos.length - 1].sequencia;
    for (const ev of eventos) disp(ev.device_id || ID_PADRAO).ultimoEstado = ev.para;
  }
  log('info', 'estado restaurado', { armazenamento: store.tipo, dispositivos: dispositivos.size, eventos: eventos.length });
}

function classificar(valor, limite) {
  if (valor >= limite) return 'CRITICO';
  if (valor >= limite * FRACAO_ATENCAO) return 'ATENCAO';
  return 'NORMAL';
}

function detalhar(leitura) {
  if (!leitura) return null;
  const saida = {};
  for (const sensor of SENSORES) {
    const adc = leitura[sensor];
    saida[sensor] = { adc_raw: adc, limiar: LIMIARES[sensor], estado: classificar(adc, LIMIARES[sensor]) };
  }
  return saida;
}

function sensoresTeste() {
  const s = {};
  for (const sensor of SENSORES) s[sensor] = { adc_raw: LIMIARES[sensor], limiar: LIMIARES[sensor], estado: 'CRITICO' };
  return s;
}

function testeAtivo(d, agora) {
  return d.teste && agora < d.teste.ate;
}

/** Estado e detalhes de um dispositivo. */
function estadoDisp(d, agora) {
  if (testeAtivo(d, agora)) {
    return { overall: 'CRITICO', sensores: sensoresTeste(), conectado: true, simulado: false, teste: true, ultima_leitura_em: new Date(agora).toISOString() };
  }
  const leitura = d.ultimaLeitura;
  if (!leitura || agora - Date.parse(leitura.recebido_em) > OFFLINE_MS) {
    return { overall: 'SEM_CONEXAO', sensores: detalhar(leitura), conectado: false, simulado: Boolean(leitura && leitura.simulado), teste: false, ultima_leitura_em: leitura ? leitura.recebido_em : null };
  }
  const sensores = detalhar(leitura);
  const overall = Object.values(sensores).reduce((pior, s) => (ORDEM[s.estado] > ORDEM[pior] ? s.estado : pior), 'NORMAL');
  return { overall, sensores, conectado: true, simulado: Boolean(leitura.simulado), teste: false, ultima_leitura_em: leitura.recebido_em };
}

function registrarEvento(id, de, para, info, agora) {
  sequencia += 1;
  const evento = {
    sequencia, em: new Date(agora).toISOString(), de, para,
    device_id: id, nome: nomeDe(id), simulado: info.simulado, teste: info.teste, sensores: info.sensores,
  };
  eventos.push(evento);
  if (eventos.length > MAX_EVENTOS) eventos.shift();
  store.salvarEvento(evento);
  log('info', 'mudança de estado', { device_id: id, de, para, sequencia });
}

function atualizarDisp(id, agora = Date.now()) {
  const d = disp(id);
  const info = estadoDisp(d, agora);
  if (info.overall !== d.ultimoEstado) {
    const anterior = d.ultimoEstado;
    d.ultimoEstado = info.overall;
    registrarEvento(id, anterior, info.overall, info, agora);
  }
  return info;
}

function atualizarTodos(agora = Date.now()) {
  for (const id of dispositivos.keys()) atualizarDisp(id, agora);
}

function estadoAgregado(agora) {
  const infos = [...dispositivos.keys()].map((id) => ({ id, ...estadoDisp(disp(id), agora) }));
  let overall = 'SEM_CONEXAO';
  if (infos.some((i) => i.overall === 'CRITICO')) overall = 'CRITICO';
  else if (infos.some((i) => i.overall === 'ATENCAO')) overall = 'ATENCAO';
  else if (infos.some((i) => i.overall === 'NORMAL')) overall = 'NORMAL';
  return { overall, infos };
}

function validarLeitura(corpo) {
  let dados;
  try { dados = JSON.parse(corpo); } catch (_) { throw new Error('JSON inválido'); }
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('corpo deve ser objeto');
  const valores = {};
  for (const [sensor, campo] of Object.entries(CAMPOS_ENTRADA)) {
    const valor = dados[campo];
    if (!Number.isInteger(valor) || valor < 0 || valor > ADC_MAX) throw new Error(`campo inválido: ${campo}`);
    valores[sensor] = valor;
  }
  let id = dados.device_id;
  if (id === undefined) id = ID_PADRAO;
  else if (!idValido(id)) throw new Error('device_id inválido');
  // Opcionais, enviados pelo firmware: força do sinal e nome da rede Wi-Fi.
  const extras = {};
  if (Number.isInteger(dados.rssi) && dados.rssi >= -127 && dados.rssi <= 0) extras.rssi = dados.rssi;
  if (typeof dados.rede === 'string' && dados.rede.length >= 1 && dados.rede.length <= 32) extras.rede = dados.rede;
  return { id, valores, extras };
}

function receberLeitura(corpo, simulado, idQuery) {
  const { id: idCorpo, valores, extras } = validarLeitura(corpo);
  const id = idQuery && idValido(idQuery) ? idQuery : idCorpo;
  const leitura = { recebido_em: new Date().toISOString(), device_id: id, simulado, ...valores, ...extras };
  const d = disp(id);
  d.ultimaLeitura = leitura;
  d.leituras.push(leitura);
  if (d.leituras.length > MAX_LEITURAS) d.leituras.shift();
  leiturasRecebidas += 1;
  store.salvarLeitura(leitura);
  atualizarDisp(id);
}

function autorizado(req) {
  if (!DEVICE_TOKEN) return true;
  const enviado = Buffer.from(String(req.headers['x-device-token'] || ''));
  const esperado = Buffer.from(DEVICE_TOKEN);
  return enviado.length === esperado.length && crypto.timingSafeEqual(enviado, esperado);
}

function lerCorpo(req, limite) {
  return new Promise((resolve, reject) => {
    const pedacos = []; let tamanho = 0;
    req.on('data', (p) => { tamanho += p.length; if (tamanho > limite) { reject(new CorpoGrande()); req.resume(); return; } pedacos.push(p); });
    req.on('end', () => resolve(Buffer.concat(pedacos).toString('utf8')));
    req.on('error', reject);
  });
}

function enviarJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function enviarTexto(res, status, txt) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(txt);
}
function erro(res, status, codigo, mensagem) {
  enviarJson(res, status, { schema_version: 1, error: { code: codigo, message: mensagem } });
}
function inteiro(bruto, padrao, min, max) {
  if (bruto === null) return padrao;
  const n = Number(bruto);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function responderStatus(res) {
  atualizarTodos();
  const agora = Date.now();
  const { overall, infos } = estadoAgregado(agora);
  const devices = infos.map((i) => ({
    device_id: i.id, nome: nomeDe(i.id), overall_state: i.overall, conectado: i.conectado,
    simulado: i.simulado, teste: i.teste, ultima_leitura_em: i.ultima_leitura_em, sensores: i.sensores,
    rede: disp(i.id).ultimaLeitura?.rede ?? null, rssi: disp(i.id).ultimaLeitura?.rssi ?? null,
  }));
  const primario = devices.find((d) => d.device_id === ID_PADRAO) || devices[0] || null;
  enviarJson(res, 200, {
    schema_version: 2,
    overall_state: overall,
    conectado: devices.some((d) => d.conectado),
    limiares: LIMIARES,
    devices,
    // compatibilidade: espelha o dispositivo primário no topo
    sensores: primario ? primario.sensores : null,
    simulado: primario ? primario.simulado : false,
    ultima_leitura_em: primario ? primario.ultima_leitura_em : null,
  });
}

function responderEventos(res, url) {
  atualizarTodos();
  const limite = inteiro(url.searchParams.get('limit'), 50, 1, MAX_EVENTOS);
  if (limite === null) return erro(res, 400, 'INVALID_PARAMETER', `limit deve estar entre 1 e ${MAX_EVENTOS}`);
  const idFiltro = url.searchParams.get('device_id');
  let lista = eventos;
  if (idFiltro !== null) {
    if (!idValido(idFiltro)) return erro(res, 400, 'INVALID_PARAMETER', 'device_id inválido');
    lista = eventos.filter((e) => (e.device_id || ID_PADRAO) === idFiltro);
  }
  enviarJson(res, 200, { schema_version: 2, capacity: MAX_EVENTOS, last_sequence: sequencia, events: lista.slice(-limite).reverse() });
}

function responderLeituras(res, url) {
  const limite = inteiro(url.searchParams.get('limit'), 60, 1, MAX_LEITURAS);
  if (limite === null) return erro(res, 400, 'INVALID_PARAMETER', `limit deve estar entre 1 e ${MAX_LEITURAS}`);
  const idFiltro = url.searchParams.get('device_id');
  let id = idFiltro;
  if (idFiltro !== null && !idValido(idFiltro)) return erro(res, 400, 'INVALID_PARAMETER', 'device_id inválido');
  if (id === null) id = dispositivos.has(ID_PADRAO) ? ID_PADRAO : [...dispositivos.keys()][0];
  const d = id ? dispositivos.get(id) : null;
  enviarJson(res, 200, {
    schema_version: 2, device_id: id || null, capacity: MAX_LEITURAS,
    readings: d ? d.leituras.slice(-limite).reverse() : [],
  });
}

async function responderHealth(res) {
  enviarJson(res, 200, {
    schema_version: 2, status: store.estado.gravando ? 'OK' : 'DEGRADADO', versao: VERSAO,
    uptime_s: Math.floor((Date.now() - INICIO) / 1000), armazenamento: store.estado,
    leituras_recebidas: leiturasRecebidas, dispositivos: dispositivos.size, token_obrigatorio: Boolean(DEVICE_TOKEN),
    login_obrigatorio: AUTH_OBRIGATORIO, cadastro: await contas.modoCadastro(),
  });
}

function dispararTeste(id) {
  const agora = Date.now();
  disp(id).teste = { ate: agora + TESTE_MS };
  atualizarDisp(id, agora);
  log('info', 'autoteste disparado', { device_id: id, ate_ms: TESTE_MS });
}

function responderSelftest(res, corpo) {
  let id = ID_PADRAO;
  if (corpo.trim()) {
    try {
      const d = JSON.parse(corpo);
      if (d.device_id !== undefined) { if (!idValido(d.device_id)) return erro(res, 400, 'INVALID_PARAMETER', 'device_id inválido'); id = d.device_id; }
    } catch (_) { return erro(res, 400, 'INVALID_PARAMETER', 'JSON inválido'); }
  }
  dispararTeste(id);
  enviarJson(res, 200, { schema_version: 2, status: 'TESTE_INICIADO', device_id: id, dura_ms: TESTE_MS });
}

async function responderRenomear(res, corpo) {
  let d;
  try { d = JSON.parse(corpo); } catch (_) { return erro(res, 400, 'INVALID_PARAMETER', 'JSON inválido'); }
  if (!idValido(d.device_id)) return erro(res, 400, 'INVALID_PARAMETER', 'device_id inválido');
  const nome = typeof d.nome === 'string' ? d.nome.trim() : '';
  if (!nome || nome.length > 40) return erro(res, 400, 'INVALID_PARAMETER', 'nome deve ter de 1 a 40 caracteres');
  nomes[d.device_id] = nome;
  try { await store.salvarNome(d.device_id, nome); }
  catch (err) { log('erro', 'falha ao salvar nome', { erro: err.message }); return erro(res, 500, 'INTERNAL', 'Não foi possível salvar o nome.'); }
  enviarJson(res, 200, { schema_version: 2, device_id: d.device_id, nome });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
};

/** Entrega os arquivos do app. Rotas sem extensão (ex.: /tabs/inicio) caem no index.html (SPA). */
function servirEstatico(res, caminho, soCabecalho = false) {
  const indice = path.join(STATIC_DIR, 'index.html');
  if (!fs.existsSync(indice)) {
    return enviarTexto(res, 404, 'App ainda não compilado. Rode "npm run build" dentro da pasta app e recarregue.');
  }
  let relativo;
  try { relativo = decodeURIComponent(caminho); } catch (_) { return erro(res, 400, 'INVALID_PARAMETER', 'Caminho inválido'); }
  let arquivo = path.resolve(STATIC_DIR, '.' + relativo);
  if (arquivo !== STATIC_DIR && !arquivo.startsWith(STATIC_DIR + path.sep)) return erro(res, 403, 'FORBIDDEN', 'Acesso negado');
  let info = null;
  try { info = fs.statSync(arquivo); } catch (_) { info = null; }
  if (!info || info.isDirectory()) {
    if (path.extname(relativo)) return erro(res, 404, 'NOT_FOUND', 'Arquivo inexistente');
    arquivo = indice;
  }
  const ext = path.extname(arquivo).toLowerCase();
  const semCache = ext === '.html' || ext === '.webmanifest';
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': semCache ? 'no-cache' : 'public, max-age=3600' });
  if (soCabecalho) return res.end();
  fs.createReadStream(arquivo).on('error', () => res.end()).pipe(res);
}

function ipsDaRede() {
  const ips = [];
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
  }
  return ips;
}

function ipCliente(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf) return cf;
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff) return xff.split(',')[0].trim();
  return req.socket.remoteAddress || '?';
}

async function corpoJson(req) {
  const corpo = await lerCorpo(req, MAX_CORPO_BYTES);
  if (!corpo.trim()) return {};
  let dados;
  try { dados = JSON.parse(corpo); } catch (_) { throw new ErroConta(400, 'INVALID_PARAMETER', 'JSON inválido'); }
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new ErroConta(400, 'INVALID_PARAMETER', 'corpo deve ser objeto');
  return dados;
}

/** Rotas de conta: /api/v1/auth/... */
async function tratarConta(req, res, rota) {
  if (req.method === 'GET' && rota === 'config') {
    return enviarJson(res, 200, { schema_version: 2, login_obrigatorio: AUTH_OBRIGATORIO, cadastro: await contas.modoCadastro() });
  }
  if (req.method === 'POST' && rota === 'registrar') {
    const sessao = await contas.registrar(await corpoJson(req));
    log('info', 'conta criada', { usuario: sessao.usuario.id });
    return enviarJson(res, 201, { schema_version: 2, ...sessao });
  }
  if (req.method === 'POST' && rota === 'entrar') {
    return enviarJson(res, 200, { schema_version: 2, ...(await contas.entrar(await corpoJson(req), ipCliente(req))) });
  }
  const usuario = await contas.autenticar(req);
  if (!usuario) return erro(res, 401, 'NAO_AUTENTICADO', 'Faça login para continuar.');
  if (req.method === 'GET' && rota === 'eu') return enviarJson(res, 200, { schema_version: 2, usuario });
  if (req.method === 'POST' && rota === 'sair') { await contas.sair(req); return enviarJson(res, 200, { schema_version: 2, status: 'SAIU' }); }
  if (req.method === 'POST' && rota === 'senha') {
    return enviarJson(res, 200, { schema_version: 2, ...(await contas.trocarSenha(usuario, await corpoJson(req))) });
  }
  return erro(res, 404, 'NOT_FOUND', 'Rota inexistente');
}

async function tratar(req, res) {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Device-Token, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const rota = url.pathname;
  const ehApi = rota.startsWith('/api/');

  // ---- ESP32 (token do dispositivo) ----
  if (req.method === 'POST' && (rota === '/api/gas' || rota === '/api/gas/teste')) {
    if (!autorizado(req)) return enviarTexto(res, 401, 'nao autorizado');
    try {
      const corpo = await lerCorpo(req, MAX_CORPO_BYTES);
      if (rota === '/api/gas') {
        receberLeitura(corpo, url.searchParams.get('simulado') === '1', url.searchParams.get('id'));
        return enviarTexto(res, 200, 'lido');
      }
      let id = ID_PADRAO;
      try { const d = corpo.trim() ? JSON.parse(corpo) : {}; if (d.device_id !== undefined) id = d.device_id; } catch (_) { id = null; }
      if (!idValido(id)) return enviarTexto(res, 400, 'invalido');
      dispararTeste(id);
      return enviarTexto(res, 200, 'teste');
    } catch (err) {
      if (err instanceof CorpoGrande) return enviarTexto(res, 413, 'muito grande');
      log('aviso', 'leitura rejeitada', { motivo: err.message });
      return enviarTexto(res, 400, 'invalido');
    }
  }

  // ---- Contas ----
  if (rota.startsWith('/api/v1/auth/')) return tratarConta(req, res, rota.slice('/api/v1/auth/'.length));
  if (rota.startsWith('/api/v1/admin/')) return tratarAdmin(req, res, rota.slice('/api/v1/admin/'.length));

  // ---- Públicas ----
  if (req.method === 'GET' && rota === '/api/v1/health') return responderHealth(res);
  if (!ehApi) {
    if (req.method === 'GET' || req.method === 'HEAD') return servirEstatico(res, rota, req.method === 'HEAD');
    res.setHeader('Allow', 'GET, HEAD');
    return erro(res, 405, 'METHOD_NOT_ALLOWED', 'Método não permitido');
  }

  // ---- App (login) ----
  const rotasApp = {
    'GET /api/v1/status': () => responderStatus(res),
    'GET /api/v1/events': () => responderEventos(res, url),
    'GET /api/v1/readings': () => responderLeituras(res, url),
    'POST /api/v1/selftest': async () => responderSelftest(res, await lerCorpo(req, MAX_CORPO_BYTES)),
    'POST /api/v1/devices': async () => responderRenomear(res, await lerCorpo(req, MAX_CORPO_BYTES)),
  };
  const acao = rotasApp[`${req.method} ${rota}`];
  if (!acao) {
    if (Object.keys(rotasApp).some((k) => k.endsWith(` ${rota}`))) {
      res.setHeader('Allow', 'GET, POST, OPTIONS');
      return erro(res, 405, 'METHOD_NOT_ALLOWED', 'Método não permitido');
    }
    return erro(res, 404, 'NOT_FOUND', 'Rota inexistente');
  }
  if (AUTH_OBRIGATORIO && !(await contas.autenticar(req))) return erro(res, 401, 'NAO_AUTENTICADO', 'Faça login para continuar.');
  return acao();
}

/** Rotas de administração: /api/v1/admin/... (só contas com admin = true). */
async function tratarAdmin(req, res, rota) {
  // Para quem não é administrador (ou nem está logado) estas rotas "não existem": responde 404,
  // igual a qualquer endereço inválido, para não revelar que há uma área de administração.
  const usuario = await contas.autenticar(req);
  if (!usuario || !usuario.admin) return erro(res, 404, 'NOT_FOUND', 'Rota inexistente');
  if (req.method === 'GET' && rota === 'usuarios') {
    return enviarJson(res, 200, { schema_version: 2, usuarios: await contas.listarUsuarios(), cadastro: await contas.modoCadastro() });
  }
  if (req.method !== 'POST') return erro(res, 405, 'METHOD_NOT_ALLOWED', 'Método não permitido');
  const dados = await corpoJson(req);
  if (rota === 'usuarios/redefinir-senha') {
    const r = await contas.redefinirSenha(usuario, dados.id);
    log('info', 'senha redefinida pelo administrador', { admin: usuario.id, usuario: r.usuario.id });
    return enviarJson(res, 200, { schema_version: 2, usuario: r.usuario, senha_temporaria: r.senha_temporaria });
  }
  if (rota === 'usuarios/admin') {
    const u = await contas.definirAdmin(usuario, dados.id, dados.admin === true);
    log('info', 'permissão de administrador alterada', { admin: usuario.id, usuario: u.id, valor: u.admin });
    return enviarJson(res, 200, { schema_version: 2, usuario: u });
  }
  if (rota === 'usuarios/remover') {
    const u = await contas.removerUsuario(usuario, dados.id);
    log('info', 'conta removida pelo administrador', { admin: usuario.id, usuario: u.id });
    return enviarJson(res, 200, { schema_version: 2, removido: u.id });
  }
  return erro(res, 404, 'NOT_FOUND', 'Rota inexistente');
}

function tratarSeguro(req, res) {
  tratar(req, res).catch((err) => {
    if (err instanceof CorpoGrande) return erro(res, 413, 'TOO_LARGE', 'Corpo muito grande');
    if (err instanceof ErroConta) return erro(res, err.status, err.codigo, err.message);
    log('erro', 'falha na resposta', { rota: req.url, erro: err.message });
    if (!res.headersSent) erro(res, 500, 'INTERNAL', 'Erro interno');
    else res.end();
  });
}

const servidor = http.createServer(tratarSeguro);
servidor.requestTimeout = 10000;
servidor.headersTimeout = 10000;
servidor.keepAliveTimeout = 5000;

async function iniciar() {
  store = criarArmazenamento({ dataDir: DATA_DIR, log });
  await store.iniciar();
  contas = new Contas(store);
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_SENHA) {
    try {
      const r = await contas.garantirAdmin({
        email: process.env.ADMIN_EMAIL, senha: process.env.ADMIN_SENHA,
        nome: process.env.ADMIN_NOME || 'Administrador', redefinir: process.env.ADMIN_REDEFINIR === '1',
      });
      log('info', r.criado ? 'conta de administrador criada' : 'conta de administrador confirmada', { usuario: r.id });
    } catch (err) {
      log('erro', 'não foi possível preparar o administrador', { erro: err.message });
    }
  }
  await restaurar();
  setInterval(() => { try { atualizarTodos(); } catch (err) { log('erro', 'checagem', { erro: err.message }); } }, CHECAGEM_MS).unref();
  servidor.listen(PORT, process.env.HOST || undefined, () => {
    const ips = ipsDaRede();
    log('info', 'servidor no ar', {
      versao: VERSAO, porta: PORT, armazenamento: store.tipo, token: Boolean(DEVICE_TOKEN), login: AUTH_OBRIGATORIO,
      ips, app: fs.existsSync(path.join(STATIC_DIR, 'index.html')),
    });
    console.log('\n  SafeHome no ar. Use um destes endereços (celular e ESP32 na mesma rede Wi-Fi):');
    for (const ip of ips) console.log(`    http://${ip}:${PORT}`);
    if (!ips.length) console.log(`    http://localhost:${PORT}  (nenhuma rede encontrada)`);
    console.log('');
  });
  const encerrar = (sinal) => {
    log('info', 'encerrando', { sinal });
    servidor.close(() => { store.fechar().finally(() => process.exit(0)); });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', () => encerrar('SIGINT'));
  process.on('SIGTERM', () => encerrar('SIGTERM'));
  process.on('unhandledRejection', (err) => log('erro', 'promessa rejeitada', { erro: String(err) }));
}

if (require.main === module) {
  iniciar().catch((err) => { log('erro', 'não foi possível iniciar', { erro: err.message }); process.exit(1); });
}

module.exports = { servidor, classificar, validarLeitura, LIMIARES };
