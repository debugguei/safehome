'use strict';

/**
 * Monta o pacote para hospedar na Discloud: backend + app compilado num zip só.
 *   npm run empacotar            (subdomínio "safehome")
 *   npm run empacotar meu-sub    (outro subdomínio)
 * Antes: compile o app (cd app && npm run build) e crie backend/.env.producao a partir de .env.exemplo.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const APP = path.join(RAIZ, 'app', 'www', 'browser');
const SAIDA = path.join(RAIZ, 'deploy');
const PASTA = path.join(SAIDA, 'discloud');
const ZIP = path.join(SAIDA, 'safehome-discloud.zip');
const subdominio = (process.argv[2] || process.env.SUBDOMINIO || 'safehome').toLowerCase();

function falhar(msg) { console.error(`\n  ✖ ${msg}\n`); process.exit(1); }

if (!/^[a-z0-9-]{3,63}$/.test(subdominio)) falhar('Subdomínio inválido: use letras minúsculas, números e hífen.');
if (!fs.existsSync(path.join(APP, 'index.html'))) falhar('App não compilado. Rode "npm run build" dentro da pasta app primeiro.');

fs.rmSync(PASTA, { recursive: true, force: true });
fs.mkdirSync(PASTA, { recursive: true });

for (const arq of ['server.js', 'armazenamento.js', 'contas.js']) fs.copyFileSync(path.join(__dirname, arq), path.join(PASTA, arq));
fs.cpSync(APP, path.join(PASTA, 'public'), { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
fs.writeFileSync(path.join(PASTA, 'package.json'), JSON.stringify({
  name: pkg.name, version: pkg.version, private: true, main: 'server.js',
  engines: { node: '>=20.12' }, scripts: { start: 'node server.js' }, dependencies: pkg.dependencies,
}, null, 2));

fs.writeFileSync(path.join(PASTA, 'discloud.config'), [
  'NAME=SafeHome', 'TYPE=site', `ID=${subdominio}`, 'MAIN=server.js', 'RAM=512', 'VERSION=latest', '',
].join('\n'));

// .env: vem do backend/.env.producao; garante porta 8080 / host 0.0.0.0 exigidos pela Discloud.
const arqEnv = path.join(__dirname, '.env.producao');
let env = fs.existsSync(arqEnv) ? fs.readFileSync(arqEnv, 'utf8') : '';
if (!/^PORT=/m.test(env)) env += '\nPORT=8080';
if (!/^HOST=/m.test(env)) env += '\nHOST=0.0.0.0';
fs.writeFileSync(path.join(PASTA, '.env'), env.trim() + '\n');

// Certificado do banco, se houver (alguns provedores exigem).
if (fs.existsSync(path.join(__dirname, 'certificate.pem'))) fs.copyFileSync(path.join(__dirname, 'certificate.pem'), path.join(PASTA, 'certificate.pem'));

const avisos = [];
const valor = (k) => (env.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1]?.trim() || '';
if (!fs.existsSync(arqEnv)) avisos.push('Não achei backend/.env.producao: o pacote vai sem banco, sem token e sem convite.');
if (!valor('DATABASE_URL')) avisos.push('Sem DATABASE_URL: contas e histórico ficam em arquivo e SOMEM a cada novo upload.');
if (!valor('DEVICE_TOKEN')) avisos.push('Sem DEVICE_TOKEN: qualquer pessoa que souber o endereço pode mandar leituras falsas.');

fs.rmSync(ZIP, { force: true });
try {
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command',
      `Compress-Archive -Path (Get-ChildItem -Force -LiteralPath '${PASTA}' | ForEach-Object FullName) -DestinationPath '${ZIP}' -Force`], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-qr', ZIP, '.'], { cwd: PASTA, stdio: 'inherit' });
  }
  console.log(`\n  ✔ Pacote pronto: ${path.relative(RAIZ, ZIP)}`);
} catch (_) {
  console.log(`\n  ✔ Pasta pronta: ${path.relative(RAIZ, PASTA)} (não consegui zipar; compacte o CONTEÚDO dessa pasta)`);
}
console.log(`  Endereço depois do upload: https://${subdominio}.discloud.dev`);
for (const a of avisos) console.log(`  ⚠ ${a}`);
console.log('');
