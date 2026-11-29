# SafeHome: detecção de gás e fumaça com monitoramento remoto

Projeto da disciplina de Computação Embarcada (ESEG). Três partes:

| Pasta | O que é |
|---|---|
| `firmware/SafeHome_ESP32/` | Sketch do ESP32 que lê MQ-2 (fumaça), MQ-5 (gás natural) e MQ-6 (GLP) e envia por Wi-Fi |
| `backend/` | Servidor Node.js. Recebe as leituras, guarda contas e histórico (arquivos ou PostgreSQL) e entrega o app |
| `app/` | Aplicativo Ionic 8 (Angular 19, componentes standalone) com as abas Início, Histórico, Alertas e Dispositivo |
| `stitch_safehome_gas_leak_monitor/` | Telas originais do Google Stitch (referência visual do app) |
| `PASSO_A_PASSO.md` | **Comece por aqui:** como subir tudo (PC, Discloud, ESP32, celular e APK) |

Fluxo:

```
MQ-2 / MQ-5 / MQ-6 → ESP32 → POST /api/gas (token do dispositivo) → backend → GET /api/v1/status (login) → app Ionic
```

O alarme local (LEDs) funciona no ESP32 mesmo sem o servidor. O app mostra "Sem conexão" quando não recebe leituras por 15 segundos.

---

## 0. Tudo conectado, com o app no celular (jeito mais rápido)

Celular, ESP32 e PC na **mesma rede Wi-Fi** (2,4 GHz para o ESP32).

1. **Compile o app uma vez** (gera `app/www/`, que o backend entrega):
   ```powershell
   cd app
   npm install
   npm run build
   ```
2. **Suba o backend:**
   ```powershell
   cd backend
   node server.js
   ```
   Ele mostra os endereços da rede, por exemplo `http://192.168.0.10:3000`.
3. **No celular**, abra esse endereço no navegador. O app já usa o próprio endereço como servidor.
   Na primeira vez, **crie a sua conta** (a primeira conta do servidor é livre; as próximas precisam de
   código de convite). Para ficar com cara de app: menu do navegador → **Adicionar à tela inicial**.
4. **No ESP32**, configure o Wi-Fi e coloque esse mesmo endereço como servidor (seção 2).

Se o celular não abrir: no Windows, libere o Node no firewall para **Redes privadas**
(o Windows pergunta na primeira vez que roda o `node server.js`; se você negou, vá em
*Segurança do Windows → Firewall → Permitir um aplicativo* e marque Node.js em "Privada"),
e confirme que o Wi-Fi do PC está como rede **Privada**, não Pública.

> Para o sistema funcionar com o **PC desligado**, o backend precisa rodar em outro lugar
> (Discloud, ver `PASSO_A_PASSO.md`). Aí ESP32 e celular apontam para o endereço da Discloud, de qualquer rede.

---

## 1. Testar localmente (sem hardware e sem nuvem)

Requisitos: Node.js 20 ou superior.

**Backend**

```powershell
cd backend
node server.js
```

Em outro terminal, simule leituras:

```powershell
cd backend
node simulador.js
```

Testes automatizados do backend (sobe o servidor numa porta temporária):

```powershell
cd backend
npm test
```

Teste rápido:

```powershell
Invoke-RestMethod http://localhost:3000/api/v1/status
```

**App**

```powershell
cd app
npm install
npm start
```

Abra `http://localhost:4200`. Na aba **Dispositivo**, confirme o endereço `http://localhost:3000` (padrão) e, se quiser ver tudo sem hardware, ative o **modo demonstração**.

Para abrir o servidor de desenvolvimento no celular: `npm run start:rede` e acesse `http://IP_DO_PC:4200`
(o app aponta sozinho para `http://IP_DO_PC:3000`).

---

## 2. Firmware no ESP32

1. Abra `firmware/SafeHome_ESP32/SafeHome_ESP32.ino` na Arduino IDE 2.x. Placa: **ESP32 Dev Module**. Grave **uma vez** (não precisa editar nada).
2. Ligue o ESP32 em qualquer carregador USB (não precisa do PC). Sem configuração, ele cria a rede
   **`SafeHome-XXXX`** (senha `safehome123`, definida em `PORTAL_SENHA`) e o LED amarelo fica **piscando**.
3. No celular, entre nessa rede. A página de configuração abre sozinha (se não abrir, acesse `http://192.168.4.1`).
4. Toque no seu Wi-Fi, digite a senha, informe o **endereço do servidor** (o que o `node server.js` mostrou,
   ou o da Discloud; sem `/api/gas`), o nome do sensor (`cozinha`, `garagem`...) e o token, se usar. **Salvar e conectar**.
5. O ESP32 reinicia e entra no seu Wi-Fi. Tudo fica salvo na memória dele, mesmo desligando da tomada.

**Mudar Wi-Fi ou servidor depois:** segure o botão de teste por **5 segundos** → a rede `SafeHome-XXXX` volta.
**Se o Wi-Fi salvo sumir na hora de ligar** (roteador desligado, senha trocada), depois de 20 s o portal abre
sozinho e o ESP32 continua tentando a rede salva a cada 30 s; quando ela voltar, o portal fecha.
O alarme local funciona o tempo todo, inclusive com o portal aberto.

**Wokwi:** o simulador não suporta o portal. Coloque `"Wokwi-GUEST"` e `""` em `WIFI_SSID_PADRAO`/`WIFI_PASS_PADRAO`
e o endereço em `SERVER_BASE_PADRAO`; com isso ele conecta direto.

Monitor serial (115200) mostra o IP do ESP32 e o resultado de cada envio, útil para depurar.

O ESP32 envia a cada 3 s com `device_id` e o cabeçalho `X-Device-Token` (quando configurado).

### Ligações (pinos)

| Função | Pino |
|---|---|
| MQ-2 (fumaça) | GPIO 34 |
| MQ-5 (gás natural) | GPIO 32 |
| MQ-6 (GLP) | GPIO 35 |
| LED verde (normal) | GPIO 25 |
| LED amarelo (atenção / sem Wi-Fi; piscando = modo configuração) | GPIO 26 |
| LED vermelho (crítico) | GPIO 27 |
| **Buzzer / sirene** | GPIO 33 |
| **Botão de teste** (toque = teste; segurar 5 s = configurar Wi-Fi) | GPIO 4 → GND |

A **sirene local toca mesmo sem Wi-Fi e sem servidor** — o alarme não depende da nuvem. O **botão de teste** aciona a sirene e os LEDs por alguns segundos e, se houver rede, avisa o servidor para o app acender junto.

---

## 3. Variáveis do backend

| Variável | Padrão | Função |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `DATA_DIR` | `backend/data` | Onde as leituras e eventos são gravados |
| `LIMIAR_FUMACA` | `1500` | Limite ADC do MQ-2 |
| `LIMIAR_GAS_NAT` | `1500` | Limite ADC do MQ-5 |
| `LIMIAR_GAS_BUT` | `1500` | Limite ADC do MQ-6 |
| `OFFLINE_MS` | `15000` | Tempo sem leitura até "Sem conexão" |
| `TESTE_MS` | `12000` | Duração do alerta de teste (botão "Testar alarme" / botão físico) |
| `STATIC_DIR` | `app/www/browser` | Pasta do app compilado que o servidor entrega em `/` |
| `DATABASE_URL` | (vazio) | PostgreSQL (`postgresql://usuario:senha@host:porta/banco`). Vazio = arquivos em `DATA_DIR` |
| `DB_SSL` | `0` | `1` para bancos externos que exigem TLS (Neon, Supabase...). Um `certificate.pem` na pasta também liga o TLS |
| `CODIGO_CONVITE` | (vazio) | Código para criar contas. Vazio = só a primeira conta é livre, depois o cadastro fecha |
| `AUTH_OBRIGATORIO` | `1` | `0` desliga o login nas rotas do app (só para testes) |
| `SESSAO_DIAS` | `30` | Validade do login no aparelho |
| `DIAS_RETENCAO` | `7` | Leituras mais antigas que isso são apagadas do banco |
| `SALVAR_LEITURAS` | `0` | `1` grava cada leitura no PostgreSQL. Desligado por padrão: com leitura a cada 3 s o banco nunca dorme e estoura o plano grátis do Neon. Contas, eventos e nomes sempre vão pro banco |
| `HOST` | (todas) | Endereço de escuta. A Discloud pede `0.0.0.0` |
| `DEVICE_TOKEN` | (vazio) | Se definido, o ESP32 precisa enviar o cabeçalho `X-Device-Token` com este valor. Sem ele, o POST é aceito de qualquer um na rede |

Leitura a partir de 80% do limite vira **ATENÇÃO**. Igual ou acima do limite vira **CRÍTICO**.

### Contrato da API

| Método | Rota | Quem usa | Descrição |
|---|---|---|---|
| POST | `/api/gas` | ESP32 | Corpo `{"fumaca":1000,"gas_nat":900,"gas_but":950,"device_id":"esp32-1","rssi":-60,"rede":"Casa"}` (`device_id`, `rssi` e `rede` opcionais). Responde `lido` |
| POST | `/api/gas/teste` | ESP32 | Botão físico de teste. Corpo `{"device_id":"esp32-1"}`. Mesmo token do `/api/gas` |
| GET | `/api/v1/auth/config` | App | `cadastro`: `aberto`, `convite` ou `fechado` |
| POST | `/api/v1/auth/registrar` | App | `{"nome","email","senha","convite"?}` → `{token, usuario}` |
| POST | `/api/v1/auth/entrar` | App | `{"email","senha"}` → `{token, usuario}` (10 erros em 15 min bloqueiam o IP) |
| GET / POST | `/api/v1/auth/eu`, `/api/v1/auth/sair`, `/api/v1/auth/senha` | App | Usuária atual, sair, trocar senha (`{"atual","nova"}`) |
| GET | `/api/v1/status` | App | Estado agregado + lista `devices[]` (um por sensor), com nome, estado e sensores |
| GET | `/api/v1/events?limit=N` | App | Mudanças de estado, da mais nova para a mais antiga (N de 1 a 200) |
| GET | `/api/v1/readings?limit=N&device_id=ID` | App | Últimas leituras brutas de um sensor (N de 1 a 500), usadas no gráfico |
| POST | `/api/v1/selftest` | App | Corpo `{"device_id":"esp32-1"}`. Dispara um alerta de teste por alguns segundos |
| POST | `/api/v1/devices` | App | Corpo `{"device_id":"esp32-1","nome":"Cozinha"}`. Renomeia um sensor |
| GET | `/api/v1/health` | Operação | Servidor no ar, versão, tipo de armazenamento e modo de cadastro (público) |

As rotas `/api/v1/status`, `events`, `readings`, `selftest` e `devices` exigem o cabeçalho
`Authorization: Bearer <token>` recebido no login.

---

## 4. O que mudou em relação ao projeto do Felipe

O projeto do Felipe (`SafeGas`) tinha um ESP32 que **servia** a API local, e um app Android nativo (Java/XML) que consumia essa API na mesma rede. Esta versão mantém a ideia de telas, estados e contrato de eventos, mas muda a arquitetura para a nuvem:

| Aspecto | SafeGas (Felipe) | SafeHome (esta pasta) |
|---|---|---|
| App | Android nativo, Java + XML | Ionic (Angular), roda no navegador e pode virar app com Capacitor |
| Quem guarda os dados | ESP32, em RAM | Servidor (PC ou Discloud), em arquivos ou PostgreSQL |
| Como o app acessa | Mesma rede Wi-Fi via mDNS/IP | Qualquer rede, pelo endereço do servidor |
| Sensores | MQ-2 e MQ-6 | MQ-2, MQ-5 e MQ-6 |
| Estados | Normal, Atenção, Crítico, Sem conexão | Mesmos quatro |
| Modo demonstração | Sim, isolado | Sim, só no app, nada vai ao servidor |
| Limiares | Provisórios | Provisórios (ADC, sem ppm) |

Do projeto do Felipe, foram mantidos: as quatro abas, os estados e rótulos, o modo demonstração separado do histórico real, o aviso de que os valores são provisórios e não calibrados, e o contrato de eventos com número de sequência.

Agora incluídos: sirene local (buzzer, GPIO 33) e botão de teste no ESP32, vários sensores nomeados no app, botão "Testar alarme", notificação no navegador, trava por PIN e modo claro/escuro.

Agora também: configuração de Wi-Fi e servidor pelo celular (portal no próprio ESP32) e o backend servindo o app para abrir no celular.

Não foram incluídos ainda: descoberta mDNS, atualização OTA, e calibração em ppm.

---

## 5. Pendências

- Confirmar a placa ESP32 exata e os GPIOs. O sketch usa 34 (MQ-2), 32, 35, 25, 26 e 27; a versão antiga deste README dizia 36 para o MQ-2. Confirme antes de usar em apresentação.
- Adicionar o buzzer, com o pino e o driver confirmados.
- Calibrar os limiares em ar limpo. Hoje o valor 1500 é provisório.
- Decidir se o app vai ser publicado como APK (Capacitor) e, se sim, validar o acesso HTTP em Android.
- Autenticação no endpoint `/api/gas`. Hoje qualquer um que conheça o endereço consegue enviar dados.

## 6. Aviso de segurança

Este é um protótipo acadêmico. Não é um detector certificado e não substitui equipamento de segurança homologado. Testes com gás ou chama reais exigem laboratório adequado e supervisão. Para demonstração, use o simulador.

---

## 6. Recursos do app

- **Vários sensores**: cada ESP32 manda um `device_id`; o painel lista os sensores por nome (renomeáveis em Dispositivo → Sensores) e mostra o pior estado no topo.
- **Testar alarme**: aba Alertas → "Testar alarme" dispara um alerta de teste no sensor selecionado por ~12 s (o botão físico do ESP32 faz o mesmo).
- **Notificação no navegador**: Dispositivo → Notificações. Avisa quando um sensor fica crítico, mesmo com o app em outra aba. (Aviso completo com o app fechado exige push com service worker — não incluído.) No celular, o navegador só libera notificação em HTTPS: pelo IP da rede (http) ela não aparece.
- **Trava por PIN**: Dispositivo → Segurança. PIN de 4 dígitos, guardado só no aparelho (com hash).
- **Tema**: Sistema / Claro / Escuro (padrão acompanha o aparelho).

## 7. Segurança da comunicação (HTTPS)

Hoje o tráfego é HTTP. Para produção, coloque o backend atrás de um proxy reverso com TLS
(ex.: **Caddy** ou **Nginx + Let's Encrypt**) num domínio, e aponte o app e o `SERVER_BASE`
do firmware para `https://seu-dominio`. O token do dispositivo (`DEVICE_TOKEN`) só deve ser
usado sobre HTTPS, senão ele trafega em texto. Isso exige domínio/certificado, por isso não
vem configurado aqui.
"# safehome"

## 8. Contas e login

- O app pede login antes de mostrar qualquer dado (ou entra no **modo demonstração**, sem servidor).
- Senhas são guardadas com **scrypt** e sal aleatório; o app guarda só um token de sessão, e o servidor guarda só o hash dele.
- **Primeira conta é livre.** Depois disso o cadastro fecha. Para o grupo criar contas, defina `CODIGO_CONVITE`
  no servidor e passe o código para elas.
- Esqueceu a senha? Ainda não há envio de e-mail. Quem administra pode apagar a conta no banco
  (tabela `usuarios`, ou `backend/data/usuarios.json` sem banco) e a pessoa cria de novo.
- A trava por **PIN** continua existindo, como camada extra no aparelho.
- Se um sensor fica **crítico**, a tela de emergência aparece por cima de tudo, até do PIN.

## 9. Hospedar na Discloud

Pela documentação da Discloud: site precisa de `TYPE=site`, subdomínio (`ID`), pelo menos 512 MB de RAM
e porta **8080** (plano Platinum). O banco PostgreSQL gerenciado da Discloud exige o plano **Diamond**
e a rede privada (VLAN) ligada no app. Sem Diamond, use um PostgreSQL externo (Neon, Supabase...) com `DB_SSL=1`.

1. Compile o app: `cd app` → `npm install` → `npm run build`.
2. Na pasta `backend`, copie `.env.exemplo` para **`.env.producao`** e preencha `DATABASE_URL`,
   `DEVICE_TOKEN` (um valor longo e aleatório) e, se quiser convidar o grupo, `CODIGO_CONVITE`.
3. Gere o pacote: `cd backend` → `npm run empacotar -- seu-subdominio`. Sai `deploy/safehome-discloud.zip`
   (backend + app + `discloud.config` + `.env`).
4. Registre o subdomínio na Discloud e faça upload do zip (site ou bot `.upconfig`).
   Se o banco for o da Discloud, ligue a **VLAN** no app.
5. Abra `https://seu-subdominio.discloud.app` e crie a primeira conta.
6. No ESP32 (segure o botão 5 s para abrir a rede `SafeHome-XXXX`): servidor `https://seu-subdominio.discloud.app`
   e o mesmo `DEVICE_TOKEN`. O firmware aceita `https://`.
7. Para o APK, coloque o mesmo endereço em `app/src/app/config.ts` (`SERVIDOR_APP`) antes de gerar.

> Sem `DATABASE_URL`, contas e histórico ficam em arquivos dentro do app e **somem a cada novo upload**.
> O `npm run empacotar` avisa quando falta banco ou token. Nunca suba o `.env.producao` para o GitHub.
