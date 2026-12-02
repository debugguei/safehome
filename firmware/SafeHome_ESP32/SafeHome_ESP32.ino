#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
// Configuração pelo app via Bluetooth: deixe 0 para compilar rápido, sem biblioteca extra.
// Com 1, instale a biblioteca "NimBLE-Arduino" (h2zero) 2.x e use Partition Scheme "Huge APP".
#define USAR_BLUETOOTH 0
#if USAR_BLUETOOTH
  #include <NimBLEDevice.h>
#endif

// =====================================================================================
//  SafeHome ESP32
// =====================================================================================

// ---- Configuração de fábrica (opcional) ----
// Se existir o arquivo segredos.h nesta pasta, o ESP32 já sai conectando com esses dados,
// sem precisar do portal. O segredos.h NÃO vai para o GitHub (está no .gitignore).
#if __has_include("segredos.h")
  #include "segredos.h"
#endif
#ifndef SH_WIFI_SSID
  #define SH_WIFI_SSID ""
#endif
#ifndef SH_WIFI_SENHA
  #define SH_WIFI_SENHA ""
#endif
#ifndef SH_SERVIDOR
  #define SH_SERVIDOR "https://safehome.discloud.dev"
#endif
#ifndef SH_DEVICE_ID
  #define SH_DEVICE_ID "esp32-1"
#endif
#ifndef SH_TOKEN
  #define SH_TOKEN "1a62eb7ea2398cc5eda71da3a18de2bdda53f8871a269a95"
#endif
const char* WIFI_SSID_PADRAO    = SH_WIFI_SSID;
const char* WIFI_PASS_PADRAO    = SH_WIFI_SENHA;
const char* SERVER_BASE_PADRAO  = SH_SERVIDOR;
const char* DEVICE_ID_PADRAO    = SH_DEVICE_ID;
const char* DEVICE_TOKEN_PADRAO = SH_TOKEN;

const char* PORTAL_SENHA = "safehome123";

// ===================== Pinos =====================
// Entradas analógicas (use ADC1: 32..39, que funcionam com o Wi-Fi ligado)
const int PIN_MQ2 = 34; // fumaça
const int PIN_MQ5 = 32; // gás natural
const int PIN_MQ6 = 35; // GLP

const bool TEM_MQ2 = true;   // fumaça
const bool TEM_MQ5 = true;   // gás natural
const bool TEM_MQ6 = true;   // GLP

const int PIN_LED_VERDE    = 25; // Normal
const int PIN_LED_AMARELO  = 26; // Atenção / sem Wi-Fi / sem servidor (piscando = modo configuração)
const int PIN_LED_VERMELHO = 27; // Crítico (pisca durante o alarme)
const int PIN_BOTAO_TESTE = 4;   // botão de teste (ligar ao GND; usa pull-up interno)

// ===================== Limites (provisórios: calibrar em ar limpo) =====================
int LIMIAR_FUMACA  = 1500;
int LIMIAR_GAS_NAT = 1500;
int LIMIAR_GAS_BUT = 1500;
const float FRACAO_ATENCAO = 0.8;

const unsigned long INTERVALO_ENVIO_MS      = 3000;
const unsigned long INTERVALO_RECONEXAO_MS  = 10000;
const unsigned long DURACAO_TESTE_MS        = 4000;   // teste local pelo botão (LED vermelho piscando)
const unsigned long ESPERA_WIFI_BOOT_MS     = 20000;  // sem conectar nesse tempo -> abre o portal
const unsigned long SEGURAR_PORTAL_MS       = 5000;   // segurar o botão -> abre o portal
const unsigned long PORTAL_MINIMO_MS        = 180000; // portal fica aberto pelo menos 3 min
const unsigned long RETENTATIVA_PORTAL_MS   = 30000;  // no portal, tenta o Wi-Fi salvo a cada 30 s
const unsigned long ANTIRREPIQUE_MS         = 200;
// "Cão de guarda": se o ESP32 ficar preso sem conseguir enviar, ele se reinicia e volta sozinho.
const unsigned long SEM_ENVIO_REINICIA_MS   = 3UL * 60 * 1000;  // Wi-Fi ok, mas 3 min sem o servidor aceitar
const unsigned long SEM_WIFI_REINICIA_MS    = 5UL * 60 * 1000;  // 5 min seguidos sem Wi-Fi (depois de já ter conectado)

const IPAddress IP_PORTAL(192, 168, 4, 1);

// ---- Configuração pelo app (Bluetooth) ----
// No modo configuração o ESP32 também aparece por Bluetooth como "SafeHome-XXXX".
// O app mostra "Dispositivo encontrado", lista as redes que o ESP32 enxerga e manda a escolhida.
#define BLE_SERVICO "5afe0001-8f3a-4c2b-9d6e-2f6bff000000"
#define BLE_REDES   "5afe0002-8f3a-4c2b-9d6e-2f6bff000000"  // leitura: redes Wi-Fi que o ESP32 enxerga (JSON)
#define BLE_WIFI    "5afe0003-8f3a-4c2b-9d6e-2f6bff000000"  // escrita: {"s":"rede","p":"senha"} ou {"acao":"procurar"}
#define BLE_ESTADO  "5afe0004-8f3a-4c2b-9d6e-2f6bff000000"  // leitura/aviso: andamento da conexão (JSON)
const unsigned long TEMPO_CONECTAR_APP_MS = 20000;  // tempo para entrar na rede escolhida pelo app
const unsigned long FECHAR_APOS_APP_MS    = 8000;   // depois de conectar pelo app, fecha o modo configuração

// ---- Várias redes salvas: conecta sozinho na que estiver por perto ----
const int MAX_REDES = 5;

// ===================== Estado =====================
struct Config {
  String ssid, senha, servidor, id, token;   // ssid/senha = rede em uso agora
} cfg;

struct RedeSalva { String ssid, senha; };
RedeSalva redes[MAX_REDES];
int nRedes = 0;
int proximaRede = 0;   // rodízio quando nenhuma rede salva aparece na busca

Preferences prefs;
WebServer web(80);
DNSServer dns;
WiFiClient clienteHttp;
WiFiClientSecure clienteHttps;

bool falhaServidor = true;
int ultimoHttp = 0;
unsigned long ultimoEnvio = 0;
unsigned long ultimaTentativaWifi = 0;
unsigned long inicioConexao = 0;
bool jaConectou = false;
unsigned long ultimoEnvioOk = 0;     // último POST aceito pelo servidor
unsigned long semWifiDesde = 0;      // quando o Wi-Fi caiu (0 = conectado)

bool portalAtivo = false;
unsigned long portalAbertoEm = 0;
unsigned long reiniciarEm = 0;
String redesHtml;
String redesJson = "[]";

// Bluetooth (os callbacks rodam em outra tarefa: só guardam o pedido; o loop() executa)
bool bleAtivo = false;
#if USAR_BLUETOOTH
NimBLECharacteristic* chRedes = nullptr;
NimBLECharacteristic* chEstado = nullptr;
#endif
volatile bool bleCliente = false;
volatile bool blePediuBusca = false;
volatile bool bleTemPedido = false;
String blePedido;
bool appConectando = false;
unsigned long appConectandoDesde = 0;
String appRede, appSenha;
unsigned long appConectouEm = 0;

bool botaoAnterior = HIGH;
unsigned long ultimaBorda = 0;
unsigned long botaoPressionadoEm = 0;
bool portalPeloBotao = false;
unsigned long testeLocalAte = 0;

// ===================== Configuração salva (NVS) =====================
void carregarRedes() {
  prefs.begin("safehome", true);
  nRedes = constrain((int)prefs.getInt("redes_n", 0), 0, MAX_REDES);
  for (int i = 0; i < nRedes; i++) {
    redes[i].ssid  = prefs.getString(("rs" + String(i)).c_str(), "");
    redes[i].senha = prefs.getString(("rp" + String(i)).c_str(), "");
  }
  prefs.end();
  int j = 0;  // descarta entradas vazias
  for (int i = 0; i < nRedes; i++) if (!redes[i].ssid.isEmpty()) redes[j++] = redes[i];
  nRedes = j;
}

void salvarRedes() {
  prefs.begin("safehome", false);
  prefs.putInt("redes_n", nRedes);
  for (int i = 0; i < nRedes; i++) {
    prefs.putString(("rs" + String(i)).c_str(), redes[i].ssid);
    prefs.putString(("rp" + String(i)).c_str(), redes[i].senha);
  }
  prefs.end();
}

// Coloca a rede no topo da lista (se já existia, atualiza a senha). Guarda até MAX_REDES.
void adicionarRede(const String& ssid, const String& senha) {
  if (ssid.isEmpty()) return;
  RedeSalva nova = { ssid, senha };
  int j = 1;
  RedeSalva lista[MAX_REDES];
  lista[0] = nova;
  for (int i = 0; i < nRedes && j < MAX_REDES; i++) if (redes[i].ssid != ssid) lista[j++] = redes[i];
  for (int i = 0; i < j; i++) redes[i] = lista[i];
  nRedes = j;
  salvarRedes();
}

bool redeConhecida(const String& ssid) {
  for (int i = 0; i < nRedes; i++) if (redes[i].ssid == ssid) return true;
  return false;
}

void carregarConfig() {
  prefs.begin("safehome", true);
  cfg.ssid     = prefs.getString("ssid", "");
  cfg.senha    = prefs.getString("senha", "");
  cfg.servidor = prefs.getString("servidor", "");
  cfg.id       = prefs.getString("id", "");
  bool temToken = prefs.isKey("token");
  cfg.token    = prefs.getString("token", "");
  prefs.end();

  carregarRedes();
  // Compatibilidade: rede salva pela versão antiga (uma só) ou a do segredos.h entram na lista.
  if (nRedes == 0 && !cfg.ssid.isEmpty()) adicionarRede(cfg.ssid, cfg.senha);
  if (nRedes == 0 && strlen(WIFI_SSID_PADRAO) > 0) adicionarRede(WIFI_SSID_PADRAO, WIFI_PASS_PADRAO);
  if (nRedes > 0) { cfg.ssid = redes[0].ssid; cfg.senha = redes[0].senha; }
  if (cfg.servidor.isEmpty() && strlen(SERVER_BASE_PADRAO) > 0) cfg.servidor = SERVER_BASE_PADRAO;
  if (cfg.id.isEmpty()) cfg.id = DEVICE_ID_PADRAO;
  if (!temToken) cfg.token = DEVICE_TOKEN_PADRAO;
}

void salvarConfig() {
  prefs.begin("safehome", false);
  prefs.putString("ssid", cfg.ssid);
  prefs.putString("senha", cfg.senha);
  prefs.putString("servidor", cfg.servidor);
  prefs.putString("id", cfg.id);
  prefs.putString("token", cfg.token);
  prefs.end();
}

bool idValido(const String& id) {
  if (id.length() < 1 || id.length() > 32) return false;
  for (size_t i = 0; i < id.length(); i++) {
    char c = id[i];
    if (!(isalnum((unsigned char)c) || c == '_' || c == '-')) return false;
  }
  return true;
}

// ===================== LEDs =====================
void setLeds(bool verde, bool amarelo, bool vermelho) {
  digitalWrite(PIN_LED_VERDE, verde ? HIGH : LOW);
  digitalWrite(PIN_LED_AMARELO, amarelo ? HIGH : LOW);
  digitalWrite(PIN_LED_VERMELHO, vermelho ? HIGH : LOW);
}

// Alarme visual: LED vermelho piscando rápido, calculado pelo tempo (não trava o loop).
bool faseAlarme() {
  return (millis() % 500) < 300; // ~300 ms aceso, ~200 ms apagado
}

// ===================== HTTP para o servidor =====================
bool iniciarHttp(HTTPClient& http, const String& url) {
  http.setTimeout(3000);
  if (url.startsWith("https://")) {
    clienteHttps.setInsecure(); // sem validar certificado: suficiente para o protótipo
    return http.begin(clienteHttps, url);
  }
  return http.begin(clienteHttp, url);
}

// Escapa texto para colocar dentro de uma string JSON (o nome da rede pode ter aspas).
String jsonEsc(const String& t) {
  String s; s.reserve(t.length() + 4);
  for (size_t i = 0; i < t.length(); i++) {
    char c = t[i];
    if (c == '"' || c == '\\') { s += '\\'; s += c; }
    else if ((unsigned char)c < 0x20) s += ' ';
    else s += c;
  }
  return s;
}

bool enviarLeitura(int fumaca, int gasNat, int gasBut) {
  if (WiFi.status() != WL_CONNECTED || cfg.servidor.isEmpty()) return false;

  HTTPClient http;
  if (!iniciarHttp(http, cfg.servidor + "/api/gas")) { ultimoHttp = -1; return false; }
  http.addHeader("Content-Type", "application/json");
  if (cfg.token.length() > 0) http.addHeader("X-Device-Token", cfg.token);

  String payload = String("{\"fumaca\":") + fumaca +
                   ",\"gas_nat\":" + gasNat +
                   ",\"gas_but\":" + gasBut +
                   ",\"device_id\":\"" + cfg.id + "\"" +
                   ",\"rssi\":" + String(WiFi.RSSI()) +
                   ",\"rede\":\"" + jsonEsc(cfg.ssid) + "\"}";

  int httpCode = http.POST(payload);
  ultimoHttp = httpCode;
  String resposta = (httpCode > 0) ? http.getString() : "";
  resposta.trim();
  http.end();

  if (httpCode > 0) Serial.printf("POST /api/gas -> %d | %s | %s\n", httpCode, resposta.c_str(), payload.c_str());
  else Serial.printf("POST /api/gas falhou: %s (servidor %s)\n", HTTPClient::errorToString(httpCode).c_str(), cfg.servidor.c_str());
  resposta.toLowerCase();
  bool ok = (httpCode >= 200 && httpCode < 300) && (resposta.indexOf("lido") != -1);
  if (ok) ultimoEnvioOk = millis();
  return ok;
}

// Avisa o servidor que um autoteste começou (faz o app acender também).
void avisarAutoteste() {
  if (WiFi.status() != WL_CONNECTED || cfg.servidor.isEmpty()) return;
  HTTPClient http;
  if (!iniciarHttp(http, cfg.servidor + "/api/gas/teste")) return;
  http.addHeader("Content-Type", "application/json");
  if (cfg.token.length() > 0) http.addHeader("X-Device-Token", cfg.token);
  int c = http.POST(String("{\"device_id\":\"") + cfg.id + "\"}");
  Serial.printf("POST /api/gas/teste -> %d\n", c);
  http.end();
}

// ===================== Wi-Fi =====================
// Escolhe, entre as redes salvas, a de sinal mais forte que estiver por perto e conecta.
void comecarWifi() {
  if (nRedes == 0) return;
  int escolhida = -1;
  if (nRedes == 1) {
    escolhida = 0;
  } else {
    WiFi.disconnect(false);
    int n = WiFi.scanNetworks();
    int melhorSinal = -1000;
    for (int i = 0; i < n; i++) {
      String nome = WiFi.SSID(i);
      for (int k = 0; k < nRedes; k++) {
        if (redes[k].ssid == nome && WiFi.RSSI(i) > melhorSinal) { melhorSinal = WiFi.RSSI(i); escolhida = k; }
      }
    }
    WiFi.scanDelete();
    if (escolhida < 0) escolhida = (proximaRede++) % nRedes;  // nenhuma apareceu: vai tentando uma de cada vez
  }
  cfg.ssid = redes[escolhida].ssid;
  cfg.senha = redes[escolhida].senha;
  Serial.printf("Conectando em \"%s\" (%d rede(s) salva(s))\n", cfg.ssid.c_str(), nRedes);
  if (cfg.senha.isEmpty()) WiFi.begin(cfg.ssid.c_str());
  else WiFi.begin(cfg.ssid.c_str(), cfg.senha.c_str());
  ultimaTentativaWifi = millis();
}

String textoWifi() {
  if (cfg.ssid.isEmpty()) return "nenhuma rede configurada";
  switch (WiFi.status()) {
    case WL_CONNECTED:      return "conectado em \"" + cfg.ssid + "\" (IP " + WiFi.localIP().toString() + ", sinal " + String(WiFi.RSSI()) + " dBm)";
    case WL_NO_SSID_AVAIL:  return "rede \"" + cfg.ssid + "\" não encontrada (o ESP32 só vê redes 2,4 GHz)";
    case WL_CONNECT_FAILED: return "falha ao entrar em \"" + cfg.ssid + "\" (senha errada?)";
    default:                return "tentando conectar em \"" + cfg.ssid + "\"...";
  }
}

String textoServidor() {
  if (cfg.servidor.isEmpty()) return "não configurado";
  String s = cfg.servidor + " — ";
  if (ultimoHttp == 0) s += "ainda não enviou";
  else if (ultimoHttp >= 200 && ultimoHttp < 300) s += "recebendo OK";
  else if (ultimoHttp > 0) s += "respondeu HTTP " + String(ultimoHttp);
  else s += "sem resposta (" + HTTPClient::errorToString(ultimoHttp) + ")";
  return s;
}

// ===================== Portal de configuração =====================
String esc(const String& t) {
  String s; s.reserve(t.length() + 8);
  for (size_t i = 0; i < t.length(); i++) {
    char c = t[i];
    if (c == '&') s += "&amp;"; else if (c == '<') s += "&lt;"; else if (c == '>') s += "&gt;";
    else if (c == '"') s += "&quot;"; else if (c == '\'') s += "&#39;"; else s += c;
  }
  return s;
}

String nomeRedePortal() {
  uint64_t mac = ESP.getEfuseMac();
  char nome[24];
  // Os 4 últimos dígitos do MAC da placa (ex.: ...:AB:CD:EF -> SafeHome-CDEF)
  snprintf(nome, sizeof(nome), "SafeHome-%02X%02X", (unsigned)((mac >> 32) & 0xFF), (unsigned)((mac >> 40) & 0xFF));
  return String(nome);
}

void procurarRedes() {
  int n = WiFi.scanNetworks();
  redesHtml = "";
  redesJson = "[";
  int noJson = 0;
  int mostradas = 0;
  for (int i = 0; i < n && mostradas < 15; i++) {
    String ssid = WiFi.SSID(i);
    if (ssid.isEmpty()) continue;
    String e = esc(ssid);
    if (redesHtml.indexOf("data-s=\"" + e + "\"") >= 0) continue; // repetida
    int rssi = WiFi.RSSI(i);
    const char* barras = rssi > -60 ? "▂▄▆█" : rssi > -70 ? "▂▄▆" : rssi > -80 ? "▂▄" : "▂";
    bool aberta = WiFi.encryptionType(i) == WIFI_AUTH_OPEN;
    redesHtml += "<button type=button class=rede data-s=\"" + e + "\" onclick=\"escolher(this)\">" + e +
                 "<span>" + (aberta ? "" : "🔒 ") + barras + "</span></button>";
    mostradas++;
    String item = String(noJson ? "," : "") + "{\"s\":\"" + jsonEsc(ssid) + "\",\"r\":" + rssi +
                  ",\"a\":" + (aberta ? 1 : 0) + ",\"k\":" + (redeConhecida(ssid) ? 1 : 0) + "}";
    if (noJson < 10 && redesJson.length() + item.length() < 490) { redesJson += item; noJson++; }
  }
  WiFi.scanDelete();
  redesJson += "]";
#if USAR_BLUETOOTH
  if (chRedes) chRedes->setValue((const uint8_t*)redesJson.c_str(), redesJson.length());
#endif
  if (!mostradas) redesHtml = "<p class=sub>Nenhuma rede encontrada. Digite o nome abaixo.</p>";
}

const char CSS[] PROGMEM = R"CSS(
*{box-sizing:border-box}body{margin:0;font:16px -apple-system,Segoe UI,Roboto,sans-serif;background:#f3f5fa;color:#111}
main{max-width:460px;margin:0 auto;padding:20px}h1{margin:0;color:#2f6bff;font-size:1.6rem}
.sub{color:#667;margin:4px 0 16px;font-size:.9rem}.card{background:#fff;border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:0 1px 3px #0001}
label{display:block;font-weight:600;font-size:.9rem;margin:14px 0 6px}input{width:100%;padding:12px;border:1px solid #cdd3e0;border-radius:10px;font-size:1rem}
.rede{display:flex;justify-content:space-between;width:100%;padding:12px;margin:6px 0;border:1px solid #dfe3ee;border-radius:10px;background:#fafbff;font-size:1rem;text-align:left}
.rede.sel{border-color:#2f6bff;background:#eef3ff}.rede span{color:#667;font-size:.85rem}
.ok{background:#2f6bff;color:#fff;border:0;border-radius:12px;padding:14px;width:100%;font-size:1.05rem;font-weight:700;margin-top:18px}
.erro{background:#ffe9e9;color:#a40000;padding:12px;border-radius:10px;margin-bottom:14px}.st{font-size:.88rem;margin:4px 0}a{color:#2f6bff}
small{color:#667;display:block;margin-top:4px}
)CSS";

void enviarPagina(const String& corpo) {
  String h;
  h.reserve(corpo.length() + 1600);
  h += F("<!doctype html><html lang=pt-BR><head><meta charset=utf-8>"
         "<meta name=viewport content='width=device-width,initial-scale=1'><title>SafeHome</title><style>");
  h += FPSTR(CSS);
  h += F("</style></head><body><main><h1>SafeHome</h1>");
  h += corpo;
  h += F("</main></body></html>");
  web.send(200, "text/html; charset=utf-8", h);
}

void responderFormulario(const String& erro) {
  String c;
  c.reserve(4000);
  c += "<p class=sub>Configuração do sensor <b>" + esc(cfg.id) + "</b></p>";
  if (erro.length()) c += "<div class=erro>" + esc(erro) + "</div>";
  c += "<div class=card><p class=st><b>Wi-Fi:</b> " + esc(textoWifi()) + "</p>";
  c += "<p class=st><b>Servidor:</b> " + esc(textoServidor()) + "</p></div>";

  c += F("<form method=post action=/salvar><div class=card><label>Rede Wi-Fi</label>");
  c += redesHtml;
  c += F("<a href=/procurar>Procurar redes de novo</a>"
         "<label for=ssid>Nome da rede</label><input id=ssid name=ssid maxlength=32 required autocapitalize=off autocorrect=off value=\"");
  c += esc(cfg.ssid);
  c += F("\"><label for=senha>Senha do Wi-Fi</label><input id=senha name=senha type=password maxlength=63 placeholder=\"");
  c += cfg.senha.length() ? "deixe vazio para manter a atual" : "senha da rede";
  c += F("\"></div><div class=card><label for=servidor>Endereço do servidor</label>"
         "<input id=servidor name=servidor required inputmode=url autocapitalize=off autocorrect=off placeholder=\"http://192.168.0.10:3000\" value=\"");
  c += esc(cfg.servidor);
  c += F("\"><small>O endereço que aparece ao rodar <b>node server.js</b> no PC, ou o da AWS. Sem /api/gas no fim.</small>"
         "<label for=id>Nome do sensor (device_id)</label><input id=id name=id required maxlength=32 pattern=\"[A-Za-z0-9_-]{1,32}\" autocapitalize=off value=\"");
  c += esc(cfg.id);
  c += F("\"><small>Letras, números, - e _. Um por placa: cozinha, garagem...</small>"
         "<label for=token>Token do dispositivo (opcional)</label><input id=token name=token autocapitalize=off autocorrect=off value=\"");
  c += esc(cfg.token);
  c += F("\"></div><button class=ok>Salvar e conectar</button></form>"
         "<script>function escolher(b){document.querySelectorAll('.rede').forEach(function(x){x.classList.remove('sel')});"
         "b.classList.add('sel');document.getElementById('ssid').value=b.dataset.s;document.getElementById('senha').focus()}</script>");
  enviarPagina(c);
}

void tratarSalvar() {
  String ssid = web.arg("ssid");          ssid.trim();
  String senha = web.arg("senha");
  String servidor = web.arg("servidor");  servidor.trim();
  while (servidor.endsWith("/")) servidor.remove(servidor.length() - 1);
  String id = web.arg("id");              id.trim();
  String token = web.arg("token");        token.trim();

  String erro;
  bool mesmaRede = (ssid == cfg.ssid);
  if (ssid.isEmpty() || ssid.length() > 32) erro = "Informe o nome da rede Wi-Fi (até 32 caracteres).";
  else if (senha.length() > 63 || (senha.length() > 0 && senha.length() < 8)) erro = "A senha do Wi-Fi tem de 8 a 63 caracteres.";
  else if (!(servidor.startsWith("http://") || servidor.startsWith("https://")) || servidor.length() < 10)
    erro = "O endereço do servidor precisa começar com http:// (ex.: http://192.168.0.10:3000).";
  else if (servidor.indexOf("/api") >= 0) erro = "Use só o endereço base do servidor, sem /api/gas no fim.";
  else if (servidor.indexOf("localhost") >= 0 || servidor.indexOf("127.0.0.1") >= 0)
    erro = "localhost não funciona no ESP32: use o IP do PC na rede (ex.: 192.168.0.10) ou o endereço da AWS.";
  else if (!idValido(id)) erro = "O nome do sensor aceita só letras, números, - e _ (até 32).";

  if (erro.length()) {
    cfg.ssid = ssid; cfg.servidor = servidor; cfg.id = id; cfg.token = token; // mantém o que foi digitado
    if (!mesmaRede) cfg.senha = "";
    responderFormulario(erro);
    carregarConfig(); // volta ao que está salvo
    return;
  }
  if (senha.isEmpty() && mesmaRede) senha = cfg.senha; // mantém a senha atual

  cfg.ssid = ssid; cfg.senha = senha; cfg.servidor = servidor; cfg.id = id; cfg.token = token;
  salvarConfig();
  adicionarRede(ssid, senha);
  Serial.printf("Configuração salva: rede \"%s\", servidor %s, id %s\n", cfg.ssid.c_str(), cfg.servidor.c_str(), cfg.id.c_str());

  enviarPagina("<div class=card><h2>Salvo! ✅</h2><p>O sensor vai reiniciar e entrar na rede <b>" + esc(cfg.ssid) +
               "</b>. Pode voltar o celular para o seu Wi-Fi normal.</p>"
               "<p class=sub>Luz verde ou amarela fixa: conectou. Se a rede <b>" + esc(nomeRedePortal()) +
               "</b> aparecer de novo em ~20 s, o nome ou a senha do Wi-Fi estão errados.</p></div>");
  reiniciarEm = millis() + 2500;
}

// ===================== Configuração pelo app (Bluetooth) =====================
String jsonCampo(const String& json, const char* chave) {
  String alvo = String("\"") + chave + "\"";
  int i = json.indexOf(alvo);
  if (i < 0) return "";
  i = json.indexOf(':', i + alvo.length());
  if (i < 0) return "";
  i = json.indexOf('"', i);
  if (i < 0) return "";
  String v;
  for (int k = i + 1; k < (int)json.length(); k++) {
    char c = json[k];
    if (c == '\\' && k + 1 < (int)json.length()) { v += json[++k]; continue; }
    if (c == '"') return v;
    v += c;
  }
  return "";
}

#if USAR_BLUETOOTH
void bleEstado(const char* etapa, const String& msg) {
  if (!chEstado) return;
  String salvas;
  for (int i = 0; i < nRedes; i++) salvas += String(i ? "," : "") + "\"" + jsonEsc(redes[i].ssid) + "\"";
  bool on = WiFi.status() == WL_CONNECTED;
  String j = String("{\"e\":\"") + etapa + "\",\"msg\":\"" + jsonEsc(msg) + "\",\"id\":\"" + jsonEsc(cfg.id) +
             "\",\"rede\":\"" + (on ? jsonEsc(WiFi.SSID()) : "") + "\",\"ip\":\"" + (on ? WiFi.localIP().toString() : "") +
             "\",\"salvas\":[" + salvas + "]}";
  chEstado->setValue((const uint8_t*)j.c_str(), j.length());
  if (bleCliente) chEstado->notify();
}

class BleServidorCb : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* s, NimBLEConnInfo& info) override { bleCliente = true; Serial.println("App conectado por Bluetooth."); }
  void onDisconnect(NimBLEServer* s, NimBLEConnInfo& info, int motivo) override { bleCliente = false; Serial.println("App desconectou do Bluetooth."); }
};

class BleWifiCb : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo& info) override {
    std::string v = c->getValue();
    String pedido = v.c_str();
    if (pedido.indexOf("procurar") >= 0) { blePediuBusca = true; return; }
    blePedido = pedido;
    bleTemPedido = true;
  }
};

void iniciarBle() {
  if (bleAtivo) return;
  String nome = nomeRedePortal();
  WiFi.setSleep(true);  // obrigatório com Wi-Fi e Bluetooth ligados juntos
  NimBLEDevice::init(nome.c_str());
  NimBLEServer* srv = NimBLEDevice::createServer();
  srv->setCallbacks(new BleServidorCb());
  srv->advertiseOnDisconnect(true);
  NimBLEService* svc = srv->createService(BLE_SERVICO);
  chRedes  = svc->createCharacteristic(BLE_REDES, NIMBLE_PROPERTY::READ);
  NimBLECharacteristic* chWifi = svc->createCharacteristic(BLE_WIFI, NIMBLE_PROPERTY::WRITE);
  chWifi->setCallbacks(new BleWifiCb());
  chEstado = svc->createCharacteristic(BLE_ESTADO, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  chRedes->setValue((const uint8_t*)redesJson.c_str(), redesJson.length());
  svc->start();

  NimBLEAdvertisementData anuncio;
  anuncio.setFlags(BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP);
  anuncio.setName(nome.c_str());
  NimBLEAdvertisementData resposta;
  resposta.setCompleteServices(NimBLEUUID(BLE_SERVICO));
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->setAdvertisementData(anuncio);
  adv->setScanResponseData(resposta);
  adv->enableScanResponse(true);
  adv->start();
  bleAtivo = true;
  bleEstado("aguardando", "Escolha a rede Wi-Fi no app.");
  Serial.printf("Bluetooth ligado: \"%s\" aparece no app em Conectar dispositivo.\n", nome.c_str());
}

void pararBle() {
  if (!bleAtivo) return;
  NimBLEDevice::deinit(true);
  chRedes = nullptr; chEstado = nullptr;
  bleAtivo = false; bleCliente = false;
  WiFi.setSleep(false);
  Serial.println("Bluetooth desligado.");
}

void cuidarDoBle(unsigned long agora) {
  if (!bleAtivo) return;
  if (blePediuBusca) {
    blePediuBusca = false;
    bleEstado("procurando", "Procurando redes...");
    procurarRedes();
    bleEstado("redes", "Lista de redes atualizada.");
  }
  if (bleTemPedido) {
    bleTemPedido = false;
    String ssid = jsonCampo(blePedido, "s");
    String senha = jsonCampo(blePedido, "p");
    ssid.trim();
    if (ssid.isEmpty() || ssid.length() > 32) { bleEstado("erro", "Nome da rede inválido."); return; }
    if (senha.length() > 63 || (senha.length() > 0 && senha.length() < 8)) { bleEstado("erro", "A senha do Wi-Fi tem de 8 a 63 caracteres."); return; }
    appRede = ssid; appSenha = senha;
    appConectando = true;
    appConectandoDesde = agora;
    Serial.printf("App pediu a rede \"%s\". Conectando...\n", ssid.c_str());
    bleEstado("conectando", "Conectando em " + ssid + "...");
    WiFi.disconnect(false);
    delay(50);
    if (senha.isEmpty()) WiFi.begin(ssid.c_str()); else WiFi.begin(ssid.c_str(), senha.c_str());
    ultimaTentativaWifi = agora;
  }
  if (appConectando) {
    wl_status_t st = WiFi.status();
    if (st == WL_CONNECTED && WiFi.SSID() == appRede) {
      appConectando = false;
      adicionarRede(appRede, appSenha);
      cfg.ssid = appRede; cfg.senha = appSenha;
      salvarConfig();
      appConectouEm = agora;
      Serial.printf("Conectado em \"%s\" pelo app. Rede salva.\n", appRede.c_str());
      bleEstado("conectado", "Conectado em " + appRede + ".");
    } else if (st == WL_CONNECT_FAILED || agora - appConectandoDesde > TEMPO_CONECTAR_APP_MS) {
      appConectando = false;
      String msg = (st == WL_NO_SSID_AVAIL) ? "Rede não encontrada. O ESP32 só enxerga redes 2,4 GHz."
                                              : "Não conectou. Confira a senha.";
      Serial.printf("Falhou ao conectar em \"%s\" (%s)\n", appRede.c_str(), msg.c_str());
      bleEstado("erro", msg);
    }
  }
}

#else
// Sem Bluetooth: a configuração é só pela rede SafeHome-XXXX (portal no navegador).
void iniciarBle() {}
void pararBle() {}
void cuidarDoBle(unsigned long) {}
#endif

void redirecionarPortal() {
  web.sendHeader("Location", String("http://") + IP_PORTAL.toString() + "/", true);
  web.send(302, "text/plain", "");
}

void abrirPortal(const char* motivo) {
  if (portalAtivo) return;
  Serial.printf("Abrindo portal de configuração (%s)\n", motivo);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_AP_STA);
  procurarRedes();
  WiFi.softAPConfig(IP_PORTAL, IP_PORTAL, IPAddress(255, 255, 255, 0));
  String nome = nomeRedePortal();
  WiFi.softAP(nome.c_str(), PORTAL_SENHA);
  dns.setErrorReplyCode(DNSReplyCode::NoError);
  dns.start(53, "*", IP_PORTAL);
  web.begin();
  portalAtivo = true;
  portalAbertoEm = millis();
  ultimaTentativaWifi = millis();
  appConectouEm = 0;
  iniciarBle();
  Serial.printf(">> No celular, entre na rede \"%s\" (senha: %s). A página abre sozinha ou acesse http://%s\n",
                nome.c_str(), PORTAL_SENHA, IP_PORTAL.toString().c_str());
}

void fecharPortal() {
  pararBle();
  appConectando = false;
  appConectouEm = 0;
  web.stop();
  dns.stop();
  WiFi.softAPdisconnect(true);
  WiFi.setAutoReconnect(true);
  portalAtivo = false;
  Serial.println("Portal fechado. Wi-Fi conectado.");
}

void configurarRotas() {
  web.on("/", HTTP_GET, []() { responderFormulario(""); });
  web.on("/salvar", HTTP_POST, tratarSalvar);
  web.on("/procurar", HTTP_GET, []() { procurarRedes(); web.sendHeader("Location", "/", true); web.send(302, "text/plain", ""); });
  web.onNotFound(redirecionarPortal); // Android/iOS checam uma URL qualquer -> abre o portal sozinho
}

void cuidarDoPortal(unsigned long agora) {
  if (!portalAtivo) return;
  dns.processNextRequest();
  web.handleClient();

  cuidarDoBle(agora);
  // Conectou pela tela do app: espera o app mostrar o resultado e fecha o modo configuração.
  if (appConectouEm && agora - appConectouEm >= FECHAR_APOS_APP_MS) { fecharPortal(); return; }

  bool celularNoPortal = WiFi.softAPgetStationNum() > 0 || bleCliente || appConectando;
  // Tenta a rede salva em segundo plano, só quando ninguém está no portal (a busca atrapalha o AP).
  if (WiFi.status() != WL_CONNECTED && nRedes > 0 && !celularNoPortal &&
      agora - ultimaTentativaWifi >= RETENTATIVA_PORTAL_MS) {
    Serial.println("Modo configuração aberto; tentando as redes salvas de novo...");
    comecarWifi();
  }
  // A rede voltou (ex.: roteador religou) e ninguém está configurando: fecha o portal.
  if (WiFi.status() == WL_CONNECTED && !celularNoPortal && agora - portalAbertoEm >= PORTAL_MINIMO_MS) fecharPortal();
}

// ===================== setup / loop =====================
void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED_VERDE, OUTPUT);
  pinMode(PIN_LED_AMARELO, OUTPUT);
  pinMode(PIN_LED_VERMELHO, OUTPUT);
  pinMode(PIN_BOTAO_TESTE, INPUT_PULLUP);
  setLeds(false, true, false);

  carregarConfig();
  Serial.printf("\nSafeHome | sensor %s | rede \"%s\" | servidor %s\n",
                cfg.id.c_str(), cfg.ssid.c_str(), cfg.servidor.isEmpty() ? "(não configurado)" : cfg.servidor.c_str());

  configurarRotas();
  WiFi.persistent(false); // quem guarda a config é a NVS do SafeHome
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);                  // sem economia de energia no rádio: conexão mais estável
  WiFi.setTxPower(WIFI_POWER_19_5dBm);   // potência máxima de transmissão: mais alcance
  inicioConexao = millis();

  if (nRedes == 0 || cfg.servidor.isEmpty()) abrirPortal("primeira configuração");
  else comecarWifi();
}

void loop() {
  unsigned long agora = millis();

  if (reiniciarEm && agora >= reiniciarEm) { Serial.println("Reiniciando..."); delay(100); ESP.restart(); }

  // ---- Botão: toque = teste; segurar 5 s = abrir configuração ----
  bool botao = digitalRead(PIN_BOTAO_TESTE);
  if (botao != botaoAnterior && agora - ultimaBorda >= ANTIRREPIQUE_MS) {
    ultimaBorda = agora;
    if (botao == LOW) {
      botaoPressionadoEm = agora;
      portalPeloBotao = false;
      testeLocalAte = agora + DURACAO_TESTE_MS;
      Serial.println("Botão de teste: LED vermelho piscando");
      avisarAutoteste();
    }
    botaoAnterior = botao;
  }
  if (botaoAnterior == LOW && !portalPeloBotao && agora - botaoPressionadoEm >= SEGURAR_PORTAL_MS) {
    portalPeloBotao = true;
    testeLocalAte = 0;
    abrirPortal("botão segurado");
  }
  bool emTesteLocal = agora < testeLocalAte;

  // ---- Leitura dos sensores ----
  int fumaca = TEM_MQ2 ? analogRead(PIN_MQ2) : 0;
  int gasNat = TEM_MQ5 ? analogRead(PIN_MQ5) : 0;
  int gasBut = TEM_MQ6 ? analogRead(PIN_MQ6) : 0;

  bool critico = (fumaca >= LIMIAR_FUMACA) || (gasNat >= LIMIAR_GAS_NAT) || (gasBut >= LIMIAR_GAS_BUT);
  bool atencao = (fumaca >= LIMIAR_FUMACA * FRACAO_ATENCAO) ||
                 (gasNat >= LIMIAR_GAS_NAT * FRACAO_ATENCAO) ||
                 (gasBut >= LIMIAR_GAS_BUT * FRACAO_ATENCAO);

  // ---- Rede ----
  cuidarDoPortal(agora);
  bool wifiConectado = (WiFi.status() == WL_CONNECTED);
  if (wifiConectado && !jaConectou) {
    jaConectou = true;
    ultimoEnvioOk = agora;  // começa a contar o cão de guarda a partir daqui
    Serial.printf("Wi-Fi OK. IP do ESP32: %s (sinal %d dBm)\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
  }

  // ---- Cão de guarda: nunca fica offline "travado" ----
  if (wifiConectado) {
    if (semWifiDesde) Serial.printf("Wi-Fi voltou depois de %lu s.\n", (agora - semWifiDesde) / 1000);
    semWifiDesde = 0;
  } else if (jaConectou && !semWifiDesde) {
    semWifiDesde = agora;
    Serial.println("Wi-Fi caiu. Tentando reconectar...");
  }
  if (!portalAtivo && !reiniciarEm) {
    if (wifiConectado && !cfg.servidor.isEmpty() && ultimoEnvioOk && agora - ultimoEnvioOk > SEM_ENVIO_REINICIA_MS) {
      Serial.println("Cão de guarda: 3 min sem conseguir enviar. Reiniciando...");
      reiniciarEm = agora + 200;
    } else if (semWifiDesde && agora - semWifiDesde > SEM_WIFI_REINICIA_MS) {
      Serial.println("Cão de guarda: 5 min sem Wi-Fi. Reiniciando para tentar do zero...");
      reiniciarEm = agora + 200;
    }
  }
  if (!wifiConectado) {
    falhaServidor = true;
    if (!portalAtivo) {
      if (!jaConectou && agora - inicioConexao >= ESPERA_WIFI_BOOT_MS) {
        abrirPortal("não conectou no Wi-Fi salvo");
      } else if (agora - ultimaTentativaWifi >= INTERVALO_RECONEXAO_MS) {
        Serial.printf("Sem Wi-Fi (%s). Tentando de novo...\n", textoWifi().c_str());
        comecarWifi();
      }
    }
  } else if (ultimoEnvio == 0 || agora - ultimoEnvio >= INTERVALO_ENVIO_MS) {
    ultimoEnvio = agora;
    falhaServidor = !enviarLeitura(fumaca, gasNat, gasBut);
  }

  // ---- Alarme LOCAL (independe de rede/app) ----
  bool alarme = critico || emTesteLocal;
  if (alarme) {
    setLeds(false, false, faseAlarme());
  } else if (portalAtivo && !wifiConectado) {
    setLeds(false, (agora / 400) % 2, false);  // amarelo piscando = esperando configuração
  } else if (atencao || falhaServidor) {
    setLeds(false, true, false);
  } else {
    setLeds(true, false, false);
  }

  delay(portalAtivo ? 10 : 80);
}
