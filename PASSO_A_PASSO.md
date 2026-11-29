# SafeHome: passo a passo para subir tudo

Ordem recomendada: **testar no PC → banco → Discloud → ESP32 → celular → APK**.
Cada parte termina com um "Como saber se deu certo".

---

## 0. O que você precisa

- **Node.js 20.12 ou mais novo** no PC (`node -v` no PowerShell para conferir).
- **Arduino IDE 2.x** com o pacote **esp32 by Espressif** (Ferramentas → Placa → Gerenciador de placas).
- **Conta na Discloud** com plano que hospeda site (pela documentação deles, Platinum ou acima).
- **Um banco PostgreSQL**: o da Discloud (plano Diamond) **ou** um grátis de fora, como o Neon (parte 2).
- Wi-Fi **2,4 GHz** para o ESP32 (ele não enxerga redes só 5 GHz).

---

## 1. Testar no PC (uns 10 minutos)

```powershell
cd app
npm install
npm run build
cd ..\backend
node server.js
```

O servidor mostra endereços como `http://192.168.0.10:3000`.

1. Abra esse endereço no navegador (no PC ou no celular, na mesma rede).
2. Na tela de login, vá em **Criar conta** e crie a sua. A primeira conta é livre.
3. Sem ESP32 por perto? Em outro terminal, rode `node simulador.js` dentro de `backend`. Ele manda leituras falsas.

**Como saber se deu certo:** o Início mostra os três sensores com números mudando, e a bolinha do topo fica **Online**.

> Sem banco, o PC guarda tudo em `backend/data`. Isso basta para testar.
> Se o celular não abrir a página, libere o Node.js no Firewall do Windows em **Redes privadas**.

---

## 2. Criar o banco PostgreSQL

Escolha **uma** opção.

### Opção A: banco da Discloud (plano Diamond)

1. No painel da Discloud, crie um banco **PostgreSQL** na área de bancos de dados.
2. Copie a URL do card **Private connection**. Ela tem o formato `postgresql://usuario:senha@host:porta/banco`.
3. Anote: depois do upload, você vai precisar **ligar a VLAN (rede privada)** no app.
4. No `.env.producao` (parte 3), use `DB_SSL=0`.

### Opção B: Neon (grátis, fora da Discloud)

1. Crie uma conta em neon.tech e um projeto (região mais perto do Brasil).
2. Copie a **connection string** (`postgresql://...`).
3. No `.env.producao` (parte 3), use `DB_SSL=1`.

**Você não precisa criar as tabelas.** O servidor cria tudo sozinho na primeira vez que liga.

---

## 3. Preencher o `.env.producao`

1. Na pasta `backend`, copie `.env.exemplo` e renomeie a cópia para **`.env.producao`**.
2. Gere um token aleatório para o ESP32:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```
3. Preencha o arquivo:
   ```
   PORT=8080
   HOST=0.0.0.0
   DATABASE_URL=postgresql://...      (copiado na parte 2)
   DB_SSL=0                           (1 se for Neon)
   DEVICE_TOKEN=o-token-que-voce-gerou
   CODIGO_CONVITE=um-codigo-para-o-grupo
   ```

> **Nunca** mande o `.env.producao` para o GitHub nem para o grupo do WhatsApp. Ele já está no `.gitignore`.
> Guarde o `DEVICE_TOKEN`: ele vai no ESP32 na parte 5.

---

## 4. Subir na Discloud

1. **Registre um subdomínio** na Discloud (pelo painel ou pelo bot). Exemplo: `safehome-rafa`.
2. Gere o pacote, usando o mesmo subdomínio:
   ```powershell
   cd app
   npm run build
   cd ..\backend
   npm run empacotar -- safehome-rafa
   ```
   Sai o arquivo `deploy\safehome-discloud.zip`. Se aparecer algum **⚠** (sem banco, sem token), volte na parte 3.
3. Faça **upload** do `safehome-discloud.zip` na Discloud. O zip já vem com o `discloud.config` (site, porta 8080, 512 MB).
4. Se o banco for o da Discloud (opção A): nas configurações do app, **ligue a VLAN** e reinicie o app.

**Como saber se deu certo:**
- Nos logs do app aparecem `servidor no ar` e `"armazenamento":"postgres"`.
- Abrindo `https://safehome-rafa.discloud.app/api/v1/health`, aparece `"tipo":"postgres"`.
- Se aparecer `"tipo":"arquivo"`, o `DATABASE_URL` não foi lido. Confira o `.env.producao` e gere o zip de novo.

### Primeira conta e o grupo

1. Abra `https://safehome-rafa.discloud.app` e crie **a sua** conta primeiro.
2. Passe o endereço e o `CODIGO_CONVITE` para o grupo. Cada um cria a própria conta em **Criar conta**, usando o código.

### Atualizar depois

Mudou alguma coisa no código? Repita a parte 4: `npm run build`, `npm run empacotar`, novo upload.
Com banco, contas e histórico **continuam lá**. Sem banco, somem a cada upload.

---

## 5. Configurar o ESP32 (sem depender do PC)

1. Abra `firmware/SafeHome_ESP32/SafeHome_ESP32.ino` na Arduino IDE.
2. Escolha a placa **ESP32 Dev Module**, a porta COM do ESP32, e grave. **Não precisa editar nada no código.**
3. Desconecte do PC e ligue o ESP32 em qualquer carregador USB.
4. O LED amarelo fica **piscando**: isso é o modo configuração.
5. No celular, entre na rede Wi-Fi **`SafeHome-XXXX`** (senha `safehome123`). A página de configuração abre sozinha (se não abrir, acesse `http://192.168.4.1`).
6. Preencha:
   - **Rede Wi-Fi:** toque na sua rede na lista e digite a senha.
   - **Endereço do servidor:** `https://safehome-rafa.discloud.app` (sem `/api/gas` no fim).
   - **Nome do sensor:** `cozinha` (um nome por placa).
   - **Token:** o `DEVICE_TOKEN` da parte 3.
7. Toque em **Salvar e conectar**. O ESP32 reinicia e entra no seu Wi-Fi.

**Como saber se deu certo:** o LED fica **verde**, e o sensor aparece no app em Dispositivo → Sensores como **Online**.

| LED | Significado |
|---|---|
| Verde | Tudo normal, mandando leituras |
| Amarelo fixo | Atenção (perto do limite) **ou** sem conseguir falar com o servidor |
| Amarelo piscando | Modo configuração (rede `SafeHome-XXXX` aberta) |
| Vermelho + sirene | Crítico ou teste de alarme |

- **Mudar o Wi-Fi ou o servidor depois:** segure o botão de teste por **5 segundos**.
- **Toque rápido no botão:** testa a sirene por 4 s e acende o alerta no app.
- O alarme local (LED e sirene) funciona **mesmo sem internet**.

---

## 6. Usar no celular

1. Abra `https://safehome-rafa.discloud.app` e entre na sua conta.
2. No menu do navegador, toque em **Adicionar à tela inicial**. Ele vira um ícone, como um app.
3. Em Dispositivo → Notificações, ative **Avisar quando um sensor ficar crítico**. Como a Discloud usa HTTPS, os avisos funcionam.

---

## 7. Gerar o APK (opcional, sem Android Studio)

1. Abra `app/src/app/config.ts` e coloque o endereço da Discloud:
   ```ts
   export const SERVIDOR_APP = 'https://safehome-rafa.discloud.app';
   ```
   Assim o APK já nasce sabendo o servidor, e o login fica só com e-mail e senha.
2. Dê **commit e push** do projeto para o GitHub (`debugguei/safehome`).
3. No GitHub, abra **Actions → Gerar APK** e espere ficar verde (5 a 10 minutos).
4. Baixe o **SafeHome-apk** (vem num `.zip` com o `app-debug.apk` dentro) e instale no celular, permitindo **fontes desconhecidas**.
5. Abra o app e entre com a sua conta.

---

## 7b. Site na Vercel (opcional)

O backend continua na Discloud (ou outro servidor ligado 24 h). A Vercel só hospeda as telas
e repassa tudo que for `/api/...` para o backend, então o app funciona sem mudar nada.

1. Em `app/vercel.json`, troque `https://SEU-BACKEND.discloud.app` pelo endereço real do backend.
2. Dê commit e push.
3. Na Vercel: **Add New → Project**, importe o repositório `debugguei/safehome` e, em
   **Root Directory**, escolha **`app`**. O resto (build, pasta de saída) já vem do `vercel.json`.
4. **Não** coloque `DATABASE_URL` nem outras senhas na Vercel: quem fala com o Neon é o backend.
5. Abra o endereço `.vercel.app` e entre com a mesma conta.

O ESP32 continua apontando para o **backend** (Discloud), não para a Vercel.

## 8. Checklist para o dia da apresentação

- [ ] `.../api/v1/health` mostra `"status":"OK"` e `"tipo":"postgres"`.
- [ ] ESP32 com LED verde e **Online** no app.
- [ ] O botão físico de teste acende a tela de alerta no celular.
- [ ] Alertas → **Testar alarme** faz a sirene tocar.
- [ ] Plano B sem internet: na tela de login, use **Explorar no modo demonstração** (simula tudo no próprio celular).

---

## 9. Se algo der errado

| Problema | O que fazer |
|---|---|
| Site da Discloud não abre | Confira nos logs se aparece `porta: 8080`. O `discloud.config` precisa de `TYPE=site` e do `ID` igual ao subdomínio registrado. |
| `"tipo":"arquivo"` no health | O `DATABASE_URL` não chegou. Confira o `.env.producao`, rode `npm run empacotar` e suba de novo. |
| Erro de conexão com o banco nos logs | Banco da Discloud: a VLAN está ligada? Neon: está com `DB_SSL=1`? |
| "O cadastro está fechado" | A primeira conta já existe. Defina o `CODIGO_CONVITE` e use o código no cadastro. |
| ESP32 volta para a rede `SafeHome-XXXX` | Nome ou senha do Wi-Fi errados, ou a rede é só 5 GHz. Configure de novo. |
| LED amarelo fixo e sensor Offline no app | Endereço do servidor ou token errados. Segure o botão 5 s e confira. O Monitor Serial (115200) mostra o motivo. |
| "Sua sessão expirou" | Entre de novo. Isso acontece depois de 30 dias ou de trocar a senha. |
