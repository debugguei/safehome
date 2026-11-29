# SafeHome

**Sistema de detecção de vazamento de gás e fumaça com ESP32, monitoramento remoto e aplicativo Ionic.**

Projeto da disciplina de **Computação Móvel e Embarcada** (ESEG – Faculdade do Grupo Etapa), Prof. Filippo Valiante Filho.

**Grupo:** Felipe Mariano, Lucas Piccoli, Rafaela de Lima Castro e Vinicius Nemet Polli.

> ⚠️ Protótipo acadêmico. Não é um detector certificado e não substitui equipamento de segurança homologado.

---

| | |
|---|---|
| 🌐 **Site (app no navegador)** | **https://safehome.discloud.app** |
| 📱 **APK Android** | GitHub → aba **Actions** → execução mais recente de **Gerar APK** → *Artifacts* → `SafeHome-apk` |
| 🩺 **Servidor no ar?** | https://safehome.discloud.app/api/v1/health (deve mostrar `"status":"OK"` e `"tipo":"postgres"`) |
| 🔌 **Infraestrutura** | Backend e site na **Discloud** · Banco **PostgreSQL** no **Neon** |

---

## 1. Visão geral

Um ESP32 instalado numa maquete de cozinha lê três sensores de gás. Ele aciona um **alarme local**
(LEDs e sirene) e envia as leituras pela internet para um **servidor na nuvem**. O servidor guarda contas
e histórico num banco **PostgreSQL** e entrega os dados ao **aplicativo Ionic**, que roda no navegador
e como APK Android.

Princípio de projeto: **a segurança não depende da nuvem.** O alarme local funciona mesmo sem Wi-Fi,
sem servidor e sem aplicativo. A nuvem acrescenta monitoramento remoto, histórico e notificações.

| Parte | Tecnologia | Onde roda |
|---|---|---|
| Firmware | C++ / Arduino (ESP32) | Placa ESP32 DevKit |
| Backend | Node.js (módulo `http` nativo, sem framework) | Discloud |
| Banco de dados | PostgreSQL | Neon |
| Aplicativo | Ionic 8 + Angular 19 (standalone) + Capacitor 7 | Navegador (site) e Android (APK) |

---

---

## 2. Como executar na sala

Nada precisa ser instalado no computador da sala: o sistema já está publicado na nuvem.

### Pelo navegador (mais simples)

1. Abra **https://safehome.discloud.app** no celular ou no computador (qualquer rede com internet).
2. Entre com a conta de demonstração que o grupo fornece na apresentação.
   Novas contas exigem um código de convite, por segurança.
3. A tela **Início** mostra o estado da cozinha da maquete e as leituras dos sensores, atualizadas a cada 3 s.

### Pelo APK (Android)

1. Baixe o `SafeHome-apk` na aba **Actions** do repositório (é um `.zip` com o `app-debug.apk`).
2. Instale no celular permitindo **fontes desconhecidas**.
3. Entre com a mesma conta: o APK já vem apontando para o servidor da Discloud.

### A maquete (ESP32)

1. Ligue o ESP32 em uma fonte USB de 5 V. O firmware já está gravado e o Wi-Fi fica salvo na placa.
2. **LED verde** = conectado e normal. Em alguns segundos o sensor aparece **Online** no app.
3. Em outra rede (por exemplo, o Wi-Fi da sala), **segure o botão por 5 s**: o ESP32 abre a rede
   `SafeHome-XXXX` (senha `safehome123`). Pelo celular, escolha o Wi-Fi e salve.
   Redes com página de login (portal com usuário e senha) não funcionam no ESP32; nesse caso, use o
   roteador do celular (2,4 GHz).

### Roteiro de demonstração

| Passo | O que fazer | O que acontece |
|---|---|---|
| 1 | Abrir o site/APK | Estado **Normal**, três sensores e gráfico ao vivo |
| 2 | Apertar o **botão físico** do ESP32 | Sirene e LED vermelho na maquete; no app, a **tela de emergência** abre em segundos |
| 3 | Em **Alertas → Testar alarme** | O app manda o servidor disparar o teste; contagem regressiva de 12 s |
| 4 | Abrir **Histórico** | As mudanças de estado ficam registradas no banco (Neon), com data e hora |
| 5 | Tirar o ESP32 da tomada | Depois de 15 s o app mostra **Sem conexão**; o alarme local não depende da nuvem |
| 6 | Sem internet na sala? | Na tela de login, **Explorar no modo demonstração**: o app simula os sensores no próprio aparelho |

> Testes com gás ou chama reais exigem ambiente adequado e supervisão. Para demonstrar o alarme, use o botão de teste.

---

## 3. Arquitetura

```mermaid
flowchart LR
  subgraph Maquete["Maquete (cozinha)"]
    S["MQ-2 · MQ-5 · MQ-6"] --> E["ESP32"]
    E --> A["LEDs + sirene<br/>(alarme local)"]
    B["Botão de teste"] --> E
  end

  E -- "HTTPS POST /api/gas<br/>a cada 3 s + token do dispositivo" --> BK

  subgraph Nuvem
    BK["Backend Node.js<br/>(Discloud)"] <--> DB[("PostgreSQL<br/>(Neon)")]
  end

  APP["App Ionic<br/>site e APK"] -- "HTTPS /api/v1/*<br/>login com token de sessão" --> BK
  CEL["Celular"] -. "configura o Wi-Fi<br/>(portal SafeHome-XXXX)" .-> E
```

### Fluxo de uma leitura

1. O ESP32 lê os três sensores (ADC de 12 bits, 0–4095) e classifica cada um localmente.
   Acima do limite, liga a sirene e o LED vermelho na hora.
2. A cada 3 s, envia `POST /api/gas` com os valores, o identificador da placa, a força do sinal
   e o nome da rede Wi-Fi, autenticado pelo cabeçalho `X-Device-Token`.
3. O backend valida a leitura, atualiza o estado do sensor na memória e, se o estado mudou
   (ex.: Normal → Crítico), registra um **evento** no banco.
4. O aplicativo consulta o backend a cada 3 s (`/api/v1/status`, `events`, `readings`) com o token
   de sessão do usuário e atualiza as telas. Se algum sensor fica crítico, abre a tela de emergência.
5. Se o ESP32 parar de enviar por 15 s, o backend marca o sensor como **Sem conexão**.

### Estados

| Estado | Regra | Ação |
|---|---|---|
| **Normal** | Todas as leituras abaixo de 80% do limite | LED verde |
| **Atenção** | Alguma leitura a partir de 80% do limite | LED amarelo, alerta no app |
| **Crítico** | Alguma leitura igual ou acima do limite | LED vermelho, sirene, tela de emergência no app |
| **Sem conexão** | Nenhuma leitura há mais de 15 s | App avisa; o alarme local continua ativo |

Os limites são **provisórios** (1500 contagens de ADC por sensor), pendentes de calibração em ar limpo.
Os valores não são convertidos para ppm.

---

---

## 4. Infraestrutura na nuvem: Discloud e Neon

O SafeHome usa dois serviços na nuvem, cada um com uma função:

```mermaid
flowchart LR
  E["ESP32"] -- HTTPS --> D
  A["Site / APK"] -- HTTPS --> D
  subgraph Discloud
    D["Backend Node.js<br/>+ site Ionic<br/>safehome.discloud.app"]
  end
  subgraph Neon
    N[("PostgreSQL")]
  end
  D -- "TLS (sslmode=verify-full)" --> N
```

### Discloud: hospedagem do backend e do site

- Roda o `server.js` 24 horas por dia. Ele recebe as leituras do ESP32, faz o login e serve o app Ionic
  compilado **no mesmo endereço**: `https://safehome.discloud.app`. Por ser a mesma origem, não há CORS
  entre site e API.
- Configuração no `discloud.config`: `TYPE=site`, `ID=safehome` (subdomínio), `MAIN=server.js`, `RAM=512`.
  A Discloud exige a porta **8080** em `0.0.0.0`.
- **HTTPS** automático no subdomínio `.discloud.app`. O ESP32 envia por `https://` com `WiFiClientSecure`.
- **Deploy:** `npm run empacotar -- safehome` (pasta `backend`) gera `deploy/safehome-discloud.zip`
  com backend, site compilado, `discloud.config` e as variáveis de ambiente. Esse zip é enviado pelo painel da Discloud.
- Segredos (URL do banco, token do ESP32, credenciais do administrador) ficam no `.env.producao`,
  que vai só dentro do zip e **não é versionado** no GitHub.

### Neon: banco de dados PostgreSQL

- PostgreSQL gerenciado e *serverless*, no plano gratuito. A conexão é feita pelo driver `pg`, com TLS
  obrigatório (`DB_SSL=1`, `sslmode=verify-full`).
- As tabelas (`usuarios`, `sessoes`, `eventos`, `nomes`, `leituras`) são **criadas automaticamente** pelo
  backend na primeira inicialização. Não há script manual de migração.
- O banco é **independente da hospedagem**: o backend pode mudar de servidor sem migrar dados.
- O Neon **desliga o banco após 5 minutos sem uso** e cobra por tempo ativo (o plano grátis tem cota mensal).
  Por isso, as leituras de 3 em 3 s ficam na memória do servidor, e no banco vai só o que tem valor
  histórico (contas, eventos de mudança de estado, nomes dos sensores). Sessões ficam em cache por 5 minutos.
  Com o ESP32 ligado e ninguém usando o app, o banco não é consultado nenhuma vez.

### Sem nuvem

O mesmo backend roda no computador sem banco nenhum: sem `DATABASE_URL`, os dados vão para arquivos em
`backend/data`. Isso é usado no desenvolvimento e nos testes automatizados (seção 9).

---

## 5. Hardware

| Componente | Função | Pino do ESP32 |
|---|---|---|
| MQ-2 | Fumaça | GPIO 34 (ADC1) |
| MQ-5 | Gás natural | GPIO 32 (ADC1) |
| MQ-6 | GLP (gás de cozinha) | GPIO 35 (ADC1) |
| LED verde | Normal | GPIO 25 |
| LED amarelo | Atenção / sem servidor (piscando = modo configuração) | GPIO 26 |
| LED vermelho | Crítico | GPIO 27 |
| Buzzer ativo | Sirene local | GPIO 33 |
| Botão (para o GND) | Toque: teste da sirene · 5 s: configurar Wi-Fi | GPIO 4 (pull-up interno) |

Os sensores usam pinos do **ADC1**, que continua funcionando com o Wi-Fi ligado. O ADC2 do ESP32 fica
indisponível enquanto o Wi-Fi está ativo. Alimentação: fonte USB de 5 V com pelo menos 1 A, por causa
do aquecedor interno dos três sensores MQ.

---

---

## 6. Firmware (`firmware/SafeHome_ESP32/`)

- **Laço não bloqueante:** leitura dos sensores, alarme, rede e botão no mesmo `loop()`, sem `delay` longos.
  A sirene é intermitente e calculada pelo tempo (`millis()`), sem travar o restante.
- **Alarme local independente:** a decisão de ligar a sirene é tomada no próprio ESP32, antes de qualquer envio.
- **Wi-Fi sem depender do PC (portal cativo):** sem rede configurada (ou se a rede salva não aparecer em 20 s),
  o ESP32 cria a rede `SafeHome-XXXX` (os 4 últimos dígitos do MAC). Pelo celular, uma página permite
  escolher o Wi-Fi e informar o endereço do servidor, o nome do sensor e o token. Tudo fica salvo na
  memória não volátil (NVS) e sobrevive a desligamentos. Implementado com `WebServer`, `DNSServer` e `Preferences`.
- **Reconexão automática:** com o portal aberto, continua tentando a rede salva; quando ela volta, o portal fecha.
- **HTTPS:** envia por `https://` com `WiFiClientSecure`.
- **Botão de teste:** um toque dispara a sirene por 4 s e avisa o servidor (`POST /api/gas/teste`),
  que acende o alerta no app. Segurar por 5 s reabre o portal de configuração.

No simulador **Wokwi** o portal não funciona; basta definir `WIFI_SSID_PADRAO = "Wokwi-GUEST"` e o endereço do servidor no código.

---

---

## 7. Backend (`backend/`)

Servidor HTTP em Node.js puro (sem Express). Única dependência: o driver `pg` para PostgreSQL.

| Arquivo | Responsabilidade |
|---|---|
| `server.js` | Rotas, estado dos sensores em memória, classificação, eventos, entrega do site |
| `contas.js` | Cadastro, login, sessões e troca de senha |
| `armazenamento.js` | Persistência: PostgreSQL (produção) ou arquivos (desenvolvimento local) |
| `empacotar.js` | Gera o pacote de deploy para a Discloud |
| `simulador.js` | Envia leituras falsas, para testar sem hardware |
| `test/` | Testes automatizados (27 testes com `node:test`: API, contas, administração e segurança) |

### API

| Método | Rota | Quem chama | Autenticação |
|---|---|---|---|
| POST | `/api/gas` | ESP32 | `X-Device-Token` |
| POST | `/api/gas/teste` | ESP32 (botão físico) | `X-Device-Token` |
| GET | `/api/v1/health` | Monitoramento | Pública |
| GET | `/api/v1/auth/config` | App | Pública |
| POST | `/api/v1/auth/registrar` · `/entrar` | App | Pública (com limite de tentativas) |
| GET/POST | `/api/v1/auth/eu` · `/sair` · `/senha` | App | Sessão |
| GET | `/api/v1/status` | App | Sessão |
| GET | `/api/v1/events?limit=N` | App | Sessão |
| GET | `/api/v1/readings?limit=N&device_id=ID` | App | Sessão |
| POST | `/api/v1/selftest` | App ("Testar alarme") | Sessão |
| POST | `/api/v1/devices` | App (renomear sensor) | Sessão |
| GET/POST | `/api/v1/admin/usuarios` · `/redefinir-senha` · `/admin` · `/remover` | App (área de administração) | Sessão de administrador |

### Banco de dados (criado automaticamente na inicialização)

| Tabela | Conteúdo |
|---|---|
| `usuarios` | id, nome, e-mail (único), hash da senha, administrador (sim/não), data de criação |
| `sessoes` | hash do token de sessão, usuário, validade |
| `eventos` | mudanças de estado de cada sensor, com os valores no momento (JSON) |
| `nomes` | nome amigável de cada ESP32 ("Cozinha", "Garagem") |
| `leituras` | leituras brutas, opcional (`SALVAR_LEITURAS=1`) |

**Decisão de projeto:** por padrão, as leituras (uma a cada 3 s) ficam **só na memória** do servidor,
que mantém as últimas 500 por sensor para o gráfico. Gravar cada leitura manteria o banco ativo 24 h por dia
e esgotaria a cota mensal do plano gratuito do Neon. O que tem valor histórico (contas, eventos de mudança
de estado e nomes) vai para o banco. Sessões e a contagem de usuários ficam em cache por alguns minutos,
pelo mesmo motivo.

### Segurança

- **Senhas** com `scrypt` e sal aleatório; o texto da senha nunca é armazenado.
- **Sessões:** token aleatório de 256 bits entregue ao app; no banco fica só o hash SHA-256 dele. Validade de 30 dias.
- **Cadastro controlado:** só a primeira conta é livre; as seguintes exigem código de convite (`CODIGO_CONVITE`).
- **Administrador:** criado automaticamente na inicialização a partir de `ADMIN_EMAIL` / `ADMIN_SENHA`
  (variáveis de ambiente, nunca no código). Pode listar contas, gerar senha temporária, promover e remover contas.
  Para quem não é administrador, as rotas `/api/v1/admin/*` respondem 404, como se não existissem.
- **Senhas fracas recusadas:** mínimo de 8 caracteres (12 para o administrador) e bloqueio de senhas óbvias
  (`12345678`, `admin123`, caracteres repetidos...).
- **Arquivos do servidor nunca são servidos:** o site só entrega a pasta do app compilado; `.env`, código e dados
  ficam fora dela (coberto por teste automatizado).
- **Força bruta:** 10 tentativas de login erradas em 15 minutos bloqueiam o IP.
- **Dispositivo:** o ESP32 se autentica com `DEVICE_TOKEN`, comparado em tempo constante (`timingSafeEqual`).
- **Validação:** valores de ADC fora de 0–4095, identificadores inválidos e corpos acima de 1 KB são rejeitados.
- **Tráfego** por HTTPS na nuvem; senhas e tokens ficam em variáveis de ambiente, fora do repositório.

### Variáveis de ambiente

| Variável | Padrão | Função |
|---|---|---|
| `PORT` / `HOST` | `3000` / todas | Porta e endereço (a Discloud usa `8080` / `0.0.0.0`) |
| `DATABASE_URL` | vazio | PostgreSQL. Vazio = arquivos locais em `backend/data` |
| `DB_SSL` | `0` | `1` para bancos externos com TLS (Neon) |
| `DEVICE_TOKEN` | vazio | Token exigido do ESP32 |
| `CODIGO_CONVITE` | vazio | Código para novas contas |
| `ADMIN_EMAIL` · `ADMIN_SENHA` · `ADMIN_NOME` | vazio | Conta de administrador criada na inicialização (senha com 12+ caracteres) |
| `LIMIAR_FUMACA` · `LIMIAR_GAS_NAT` · `LIMIAR_GAS_BUT` | `1500` | Limites de cada sensor (ADC) |
| `OFFLINE_MS` | `15000` | Tempo sem leitura até "Sem conexão" |
| `SALVAR_LEITURAS` | `0` | `1` grava cada leitura no banco |

O modelo está em `backend/.env.exemplo`.

---

---

## 8. Aplicativo (`app/`)

Ionic 8 com Angular 19 (componentes standalone e signals). Uma única base de código gera o **site**
e o **APK Android** (via Capacitor). O layout é responsivo: uma coluna no celular, duas no tablet
e até três no computador. Tem tema claro e escuro. A interface foi desenhada no Google Stitch.

| Tela | O que mostra |
|---|---|
| **Login / Criar conta** | Acesso com e-mail e senha; código de convite quando exigido; modo demonstração |
| **Início** | Estado geral da casa, seletor de ambientes, cartões dos três sensores e gráfico das últimas leituras |
| **Histórico** | Mudanças de estado agrupadas por dia, com filtros (Todos / Críticos / Atenção) |
| **Alertas** | Alertas ativos, botão "Testar alarme" (sirene por 12 s) e explicação dos níveis |
| **Dispositivo** | Conexão e rede do ESP32, sensores (renomear), tema, conta, PIN, notificações e modo demonstração |
| **Administração** (só admin) | Contas cadastradas: redefinir senha, promover a administrador, remover |
| **Buscar no Wi-Fi** | ESP32s que estão enviando leituras, com rede e qualidade do sinal |
| **Emergência** | Tela vermelha sobre todo o app quando um sensor fica crítico: instruções e botão "Ligar 193" |

Outros recursos:
- **Modo demonstração:** simula os sensores no próprio aparelho, sem servidor (útil em apresentações sem internet).
- **PIN de 4 dígitos** opcional, guardado com hash só no aparelho. A tela de emergência aparece por cima dele:
  aviso de gás tem prioridade sobre privacidade.
- **Notificação do navegador** quando um sensor fica crítico (requer HTTPS).

O APK é gerado automaticamente pelo **GitHub Actions** (`.github/workflows/apk.yml`) a cada push,
sem precisar de Android Studio.

---

---

## 9. Executar localmente e publicar

Para quem quiser rodar o projeto do zero. **Requisitos:** Node.js 20.12 ou superior; Arduino IDE 2.x com o pacote *esp32 by Espressif*.

### Localmente (sem nuvem e sem banco)

```bash
cd app && npm install && npm run build
cd ../backend && node server.js          # mostra o endereço na rede, ex.: http://192.168.0.10:3000
node simulador.js                        # (outro terminal) leituras falsas, sem hardware
npm test                                 # testes automatizados
```

Abra o endereço mostrado (no PC ou no celular, na mesma rede), crie a primeira conta e acompanhe as leituras.

### ESP32

1. Grave `firmware/SafeHome_ESP32/SafeHome_ESP32.ino` (placa *ESP32 Dev Module*). Não é preciso editar o código.
2. Ligue em uma fonte USB e, no celular, conecte na rede `SafeHome-XXXX` (senha `safehome123`).
3. Informe o Wi-Fi (2,4 GHz), o endereço do servidor, o nome do sensor e o token.

### Publicar uma nova versão

```bash
cd app && npm run build                       # compila o site
cd ../backend && npm run empacotar -- safehome  # gera deploy/safehome-discloud.zip
```

Envie o zip pelo painel da Discloud. As variáveis (Neon, token, administrador) vêm de `backend/.env.producao`;
o modelo está em `backend/.env.exemplo`. O APK é regerado sozinho pelo GitHub Actions a cada push.

---

## 10. Evolução em relação à versão inicial

A primeira versão (*SafeGas*) tinha o ESP32 servindo a API na rede local e um app Android nativo (Java/XML)
que só funcionava na mesma rede Wi-Fi. Esta versão:

| Aspecto | Versão inicial | SafeHome |
|---|---|---|
| Aplicativo | Android nativo (Java + XML) | Ionic (site + APK a partir do mesmo código) |
| Acesso | Só na mesma rede Wi-Fi | De qualquer lugar, pela internet |
| Dados | Na RAM do ESP32 | Backend na nuvem + PostgreSQL |
| Usuários | Nenhum | Contas com login e convite |
| Sensores | MQ-2 e MQ-6 | MQ-2, MQ-5 e MQ-6, vários ESP32 por conta |
| Configuração do Wi-Fi | No código, gravada pelo PC | Pelo celular (portal cativo) |
| Alarme | LEDs | LEDs + sirene + botão de teste + tela de emergência |

---

## 11. Limitações e próximos passos

- Calibrar os sensores e converter as leituras para ppm.
- Notificação com o app fechado (push com service worker / Firebase).
- Recuperação de senha por e-mail.
- Atualização do firmware pela rede (OTA).
- Validar o certificado HTTPS no ESP32 (hoje usa conexão criptografada sem verificar a cadeia).
- Sensor de temperatura e histórico consolidado de leituras.
