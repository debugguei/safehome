#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>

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
  #define SH_SERVIDOR ""      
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

// ===================== Estado =====================
struct Config {
  String ssid, senha, servidor, id, token;
} cfg;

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

bool botaoAnterior = HIGH;
unsigned long ultimaBorda = 0;
unsigned long botaoPressionadoEm = 0;
bool portalPeloBotao = false;
unsigned long testeLocalAte = 0;

// ===================== Configuração salva (NVS) =====================
void carregarConfig() {
  prefs.begin("safehome", true);
  cfg.ssid     = prefs.getString("ssid", "");
  cfg.senha    = prefs.getString("senha", "");
  cfg.servidor = prefs.getString("servidor", "");
  cfg.id       = prefs.getString("id", "");
  bool temToken = prefs.isKey("token");
  cfg.token    = prefs.getString("token", "");
  prefs.end();

  if (cfg.ssid.isEmpty() && strlen(WIFI_SSID_PADRAO) > 0) {
    cfg.ssid = WIFI_SSID_PADRAO;
    cfg.senha = WIFI_PASS_PADRAO;
  }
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
void comecarWifi() {
  if (cfg.ssid.isEmpty()) return;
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
  }
  WiFi.scanDelete();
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
  Serial.printf("Configuração salva: rede \"%s\", servidor %s, id %s\n", cfg.ssid.c_str(), cfg.servidor.c_str(), cfg.id.c_str());

  enviarPagina("<div class=card><h2>Salvo! ✅</h2><p>O sensor vai reiniciar e entrar na rede <b>" + esc(cfg.ssid) +
               "</b>. Pode voltar o celular para o seu Wi-Fi normal.</p>"
               "<p class=sub>Luz verde ou amarela fixa: conectou. Se a rede <b>" + esc(nomeRedePortal()) +
               "</b> aparecer de novo em ~20 s, o nome ou a senha do Wi-Fi estão errados.</p></div>");
  reiniciarEm = millis() + 2500;
}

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
  Serial.printf(">> No celular, entre na rede \"%s\" (senha: %s). A página abre sozinha ou acesse http://%s\n",
                nome.c_str(), PORTAL_SENHA, IP_PORTAL.toString().c_str());
}

void fecharPortal() {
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

  bool celularNoPortal = WiFi.softAPgetStationNum() > 0;
  // Tenta a rede salva em segundo plano, só quando ninguém está no portal (a busca atrapalha o AP).
  if (WiFi.status() != WL_CONNECTED && !cfg.ssid.isEmpty() && !celularNoPortal &&
      agora - ultimaTentativaWifi >= RETENTATIVA_PORTAL_MS) {
    Serial.println("Portal aberto; tentando a rede salva de novo...");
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

  if (cfg.ssid.isEmpty() || cfg.servidor.isEmpty()) abrirPortal("primeira configuração");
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
