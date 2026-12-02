import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { qualidadeSinal } from '../models/safehome.models';
import { SafeHomeService, ehApp } from '../services/safehome.service';

/**
 * "Conectar dispositivo": acha a maquete por Bluetooth e manda pra ela o Wi-Fi de onde você estiver.
 * O ESP32 guarda várias redes e entra sozinho na que estiver por perto.
 * Protocolo (igual ao firmware): serviço 5afe0001, redes 5afe0002 (leitura), wifi 5afe0003 (escrita), estado 5afe0004 (aviso).
 */
const SERVICO = '5afe0001-8f3a-4c2b-9d6e-2f6bff000000';
const CH_REDES = '5afe0002-8f3a-4c2b-9d6e-2f6bff000000';
const CH_WIFI = '5afe0003-8f3a-4c2b-9d6e-2f6bff000000';
const CH_ESTADO = '5afe0004-8f3a-4c2b-9d6e-2f6bff000000';
const TEMPO_BUSCA_MS = 12000;

type Etapa = 'inicio' | 'procurando' | 'ligando' | 'redes' | 'senha' | 'enviando' | 'pronto';
interface Encontrado { id: string; nome: string; rssi: number | null; }
interface RedeWifi { s: string; r: number; a: number; k: number; }
interface EstadoEsp { e: string; msg: string; id: string; rede: string; ip: string; salvas: string[]; }

const codificar = (t: string) => { const b = new TextEncoder().encode(t); return new DataView(b.buffer, b.byteOffset, b.byteLength); };
const decodificar = (v: DataView) => new TextDecoder().decode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));

@Component({
  selector: 'app-buscar',
  standalone: true,
  imports: [IonContent],
  template: `
    <ion-content>
      <div class="sh-pagina estreita">
        <header class="sh-topo">
          <button type="button" class="sh-btn-icone voltar" (click)="voltar()" aria-label="Voltar">
            <span class="ms">arrow_back</span><span class="t-label">{{ podeVoltarEtapa() ? 'Voltar' : 'Dispositivo' }}</span>
          </button>
        </header>

        @switch (etapa()) {
          <!-- 1. Explicação -->
          @case ('inicio') {
            <section class="cabeca">
              <div class="radar parado"><span class="onda"></span><span class="onda d2"></span><span class="onda d3"></span>
                <div class="centro"><span class="ms">wifi_add</span></div></div>
              <h1 class="t-hl">Conectar ao Wi-Fi</h1>
              <p class="t-body var">Conecte a maquete à internet de onde você estiver: casa, faculdade ou o roteador do celular. Ela guarda até 5 redes e entra sozinha na que estiver por perto.</p>
            </section>

            <section class="sh-card passos">
              <h2 class="t-title">Pelo Wi-Fi da maquete</h2>
              <div class="passo"><span class="num-passo">1</span><p class="t-body">Ligue a maquete. Se ela não achar rede conhecida, o <b>LED amarelo pisca</b> em até 20 s. Se não piscar, <b>segure o botão por 5 s</b>.</p></div>
              <div class="passo"><span class="num-passo">2</span><p class="t-body">No Wi-Fi do celular, entre na rede <b>SafeHome-XXXX</b> (senha <b>safehome123</b>).</p></div>
              <div class="passo"><span class="num-passo">3</span><p class="t-body">A página da maquete abre sozinha. Se não abrir, toque no botão abaixo. Escolha a rede, digite a senha e salve.</p></div>
              <div class="passo"><span class="num-passo">4</span><p class="t-body">Volte o celular pra internet normal. Usando o roteador do celular? Ligue ele depois de salvar.</p></div>
              <button type="button" class="sh-btn" (click)="abrirPortal()"><span class="ms">open_in_new</span>Abrir página da maquete</button>
            </section>

            <section class="sh-card sm bt">
              <div class="sh-linha-flex g12">
                <div class="sh-icone-caixa est-TESTE"><span class="ms">bluetooth</span></div>
                <div class="sh-coluna-sm cresce">
                  <span class="t-title">Por Bluetooth</span>
                  <span class="t-label-sm var">Só se o firmware foi gravado com o Bluetooth ligado.</span>
                </div>
              </div>
              <button type="button" class="sh-btn tonal" (click)="procurar()"><span class="ms">bluetooth_searching</span>Procurar dispositivo</button>
            </section>
            @if (erro(); as m) { <div class="sh-erro"><span class="ms">error</span>{{ m }}</div> }
          }

          <!-- 2. Procurando / encontrados -->
          @case ('procurando') {
            <section class="cabeca">
              <div class="radar" [class.parado]="!buscando()"><span class="onda"></span><span class="onda d2"></span><span class="onda d3"></span>
                <div class="centro"><span class="ms">bluetooth_searching</span></div></div>
              <h1 class="t-hl">{{ encontrados().length ? 'Dispositivo encontrado' : buscando() ? 'Procurando…' : 'Nada por perto' }}</h1>
              <p class="t-body var">{{ encontrados().length ? 'Toque na maquete para configurar o Wi-Fi.' : 'Procurando maquetes SafeHome no modo configuração.' }}</p>
            </section>
            <section class="sh-coluna">
              @for (d of encontrados(); track d.id) {
                <button type="button" class="sh-card sm item clicavel" (click)="conectar(d)">
                  <div class="sh-icone-caixa est-TESTE"><span class="ms">sensors</span></div>
                  <div class="sh-coluna-sm min0 cresce">
                    <span class="t-title elip">{{ d.nome }}</span>
                    <span class="t-label-sm var">{{ d.rssi !== null ? 'Bluetooth · ' + forca(d.rssi) : 'Bluetooth' }}</span>
                  </div>
                  <span class="ms var">chevron_right</span>
                </button>
              }
              @if (!buscando() && !encontrados().length) {
                <div class="sh-card sm dica"><span class="ms var">tips_and_updates</span>
                  <p class="t-body var">Confira se o LED amarelo da maquete está piscando. Se não estiver, segure o botão por 5 s e procure de novo.</p></div>
              }
              @if (!buscando()) {
                <button type="button" class="sh-btn tonal" (click)="procurar()"><span class="ms">refresh</span>Procurar de novo</button>
              }
            </section>
          }

          <!-- 3. Conectando por Bluetooth -->
          @case ('ligando') {
            <section class="cabeca centro-tela">
              <div class="giro"></div>
              <h1 class="t-hl">Conectando à maquete</h1>
              <p class="t-body var">{{ dispositivo()?.nome }}</p>
            </section>
          }

          <!-- 4. Escolher a rede -->
          @case ('redes') {
            <section class="cabeca esquerda">
              <span class="sh-badge t-label-sm est-TESTE"><span class="ms icone-pequeno">bluetooth_connected</span>{{ dispositivo()?.nome }}</span>
              <h1 class="t-hl">Escolha o Wi-Fi</h1>
              <p class="t-body var">Redes que a maquete está enxergando agora. Ela só funciona com redes 2,4 GHz.</p>
            </section>
            <section class="sh-card lista">
              @for (r of redes(); track r.s; let ultimo = $last) {
                <button type="button" class="linha-rede" (click)="escolher(r)">
                  <span class="ms">{{ iconeSinal(r.r) }}</span>
                  <span class="t-body cresce elip">{{ r.s }}</span>
                  @if (r.k) { <span class="sh-badge sm t-label-sm est-NORMAL">Salva</span> }
                  @if (!r.a) { <span class="ms var icone-pequeno">lock</span> }
                </button>
                @if (!ultimo) { <div class="sh-divisor"></div> }
              } @empty {
                <p class="t-body var vazio">{{ atualizandoRedes() ? 'Procurando redes…' : 'Nenhuma rede encontrada.' }}</p>
              }
            </section>
            <div class="sh-par">
              <button type="button" class="sh-btn tonal" [disabled]="atualizandoRedes()" (click)="atualizarRedes()">
                <span class="ms">refresh</span>{{ atualizandoRedes() ? 'Procurando…' : 'Atualizar' }}
              </button>
              <button type="button" class="sh-btn contorno" (click)="outraRede()"><span class="ms">edit</span>Outra rede</button>
            </div>
            @if (salvas().length) {
              <p class="t-label-sm var salvas">Redes já salvas na maquete: {{ salvas().join(', ') }}</p>
            }
          }

          <!-- 5. Senha -->
          @case ('senha') {
            <section class="cabeca esquerda">
              <h1 class="t-hl">{{ redeEscolhida() ? redeEscolhida() : 'Outra rede' }}</h1>
              <p class="t-body var">Digite {{ redeEscolhida() ? 'a senha' : 'o nome e a senha' }} do Wi-Fi.</p>
            </section>
            <section class="sh-card">
              @if (!redeEscolhida()) {
                <label class="sh-campo"><span>Nome da rede</span>
                  <input class="sh-input" autocapitalize="off" autocomplete="off" spellcheck="false" maxlength="32"
                         [value]="nomeDigitado()" (input)="nomeDigitado.set(valor($event))"></label>
              }
              <label class="sh-campo"><span>Senha</span>
                <div class="sh-input-wrap">
                  <input class="sh-input" [type]="verSenha() ? 'text' : 'password'" autocomplete="off" maxlength="63"
                         [value]="senha()" (input)="senha.set(valor($event))" (keyup.enter)="enviar()">
                  <button type="button" class="olho" (click)="verSenha.set(!verSenha())" [attr.aria-label]="verSenha() ? 'Esconder senha' : 'Mostrar senha'">
                    <span class="ms">{{ verSenha() ? 'visibility_off' : 'visibility' }}</span></button>
                </div>
              </label>
              @if (erro(); as m) { <div class="sh-erro"><span class="ms">error</span>{{ m }}</div> }
            </section>
            <button type="button" class="sh-btn grande" (click)="enviar()"><span class="ms">wifi</span>Conectar</button>
          }

          <!-- 6. Aguardando o ESP32 -->
          @case ('enviando') {
            <section class="cabeca centro-tela">
              <div class="giro"></div>
              <h1 class="t-hl">Conectando ao Wi-Fi</h1>
              <p class="t-body var">{{ mensagem() || 'A maquete está entrando na rede ' + redeFinal() + '…' }}</p>
            </section>
          }

          <!-- 7. Pronto -->
          @case ('pronto') {
            <section class="cabeca centro-tela">
              <div class="ok"><span class="ms fill">check</span></div>
              <h1 class="t-hl">Tudo certo!</h1>
              <p class="t-body var">A maquete está conectada em <b>{{ redeFinal() }}</b> e guardou essa rede. Na próxima vez ela entra sozinha.</p>
            </section>
            <button type="button" class="sh-btn grande" (click)="verSensores()">Ver sensores</button>
          }
        }
      </div>
    </ion-content>
  `,
  styles: [`
    .estreita { max-width: 520px; margin-inline: auto; }
    .voltar { margin-left: -10px; }
    .cabeca { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 10px; padding: 4px 0 8px; }
    .cabeca.esquerda { align-items: flex-start; text-align: left; }
    .centro-tela { padding-top: 48px; gap: 14px; }
    .radar { position: relative; width: 152px; height: 152px; display: flex; align-items: center; justify-content: center; margin-bottom: 4px; }
    .onda { position: absolute; inset: 0; border-radius: 50%; border: 2px solid var(--sh-brand); opacity: 0; animation: onda 2.4s ease-out infinite; }
    .onda.d2 { animation-delay: 0.8s; } .onda.d3 { animation-delay: 1.6s; }
    .radar.parado .onda { animation: none; opacity: 0.12; }
    @keyframes onda { 0% { transform: scale(0.45); opacity: 0.6; } 100% { transform: scale(1); opacity: 0; } }
    .centro { width: 80px; height: 80px; border-radius: 50%; background: var(--sh-secondary-c); color: var(--sh-primary);
      display: flex; align-items: center; justify-content: center; box-shadow: var(--sh-shadow-ring); }
    .centro .ms { font-size: 38px; }
    .passos { gap: 14px; }
    .bt { gap: 12px; }
    .g12 { gap: 12px; }
    .passo { display: flex; gap: 12px; align-items: flex-start; }
    .num-passo { flex-shrink: 0; width: 28px; height: 28px; border-radius: 50%; background: var(--sh-secondary-c); color: var(--sh-on-secondary-c);
      display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }
    .item { flex-direction: row; align-items: center; gap: 12px; width: 100%; text-align: left; border: 0; cursor: pointer; font: inherit; color: inherit; }
    .lista { padding: 4px 0; gap: 0; }
    .linha-rede { display: flex; align-items: center; gap: 12px; width: 100%; padding: 14px 20px; border: 0; background: none;
      color: var(--sh-on-surface); font: inherit; text-align: left; cursor: pointer; }
    .linha-rede:active { background: var(--sh-surface-mid); }
    .lista .sh-divisor { margin: 0 20px; }
    .vazio { padding: 20px; text-align: center; }
    .salvas { text-align: center; }
    .cresce { flex: 1; } .min0 { min-width: 0; }
    .elip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .icone-pequeno { font-size: 18px; }
    .dica { flex-direction: row; align-items: flex-start; gap: 12px; }
    .giro { width: 56px; height: 56px; border-radius: 50%; border: 4px solid var(--sh-secondary-c); border-top-color: var(--sh-brand);
      animation: girar 0.9s linear infinite; }
    @keyframes girar { to { transform: rotate(360deg); } }
    .ok { width: 88px; height: 88px; border-radius: 50%; background: var(--sh-normal-c); color: var(--sh-normal);
      display: flex; align-items: center; justify-content: center; animation: surgir 300ms var(--sh-ease); }
    .ok .ms { font-size: 48px; }
    @keyframes surgir { from { transform: scale(0.6); opacity: 0; } to { transform: none; opacity: 1; } }
  `],
})
export class BuscarPage implements OnDestroy {
  private readonly safehome = inject(SafeHomeService);
  private readonly router = inject(Router);

  readonly etapa = signal<Etapa>('inicio');
  readonly erro = signal('');
  readonly buscando = signal(false);
  readonly encontrados = signal<Encontrado[]>([]);
  readonly dispositivo = signal<Encontrado | null>(null);
  readonly redes = signal<RedeWifi[]>([]);
  readonly salvas = signal<string[]>([]);
  readonly atualizandoRedes = signal(false);
  readonly redeEscolhida = signal('');
  readonly nomeDigitado = signal('');
  readonly senha = signal('');
  readonly verSenha = signal(false);
  readonly mensagem = signal('');
  readonly redeFinal = computed(() => this.redeEscolhida() || this.nomeDigitado().trim());
  readonly podeVoltarEtapa = computed(() => this.etapa() === 'senha');

  private timerBusca: ReturnType<typeof setTimeout> | null = null;
  private timerResposta: ReturnType<typeof setTimeout> | null = null;
  private conectadoId: string | null = null;

  forca(rssi: number): string { return qualidadeSinal(rssi).rotulo; }
  iconeSinal(rssi: number): string {
    return rssi > -60 ? 'signal_wifi_4_bar' : rssi > -70 ? 'network_wifi_3_bar' : rssi > -80 ? 'network_wifi_2_bar' : 'network_wifi_1_bar';
  }
  valor(e: Event): string { return (e.target as HTMLInputElement).value; }

  abrirPortal(): void { window.open('http://192.168.4.1', '_system'); }

  // ---------- 1. Procurar ----------
  async procurar(): Promise<void> {
    this.erro.set('');
    try {
      await BleClient.initialize();
      if (ehApp() && !(await BleClient.isEnabled())) {
        try { await BleClient.requestEnable(); } catch { /* usuário recusou */ }
        if (!(await BleClient.isEnabled())) { this.erro.set('Ligue o Bluetooth do celular para procurar a maquete.'); return; }
      }
    } catch (e) {
      this.erro.set(this.textoErro(e, 'Este navegador não tem Bluetooth. Use o app instalado ou o Chrome no Android.'));
      return;
    }

    // Navegador: o próprio Chrome mostra a lista e você escolhe a maquete.
    if (!ehApp()) {
      try {
        const d = await BleClient.requestDevice({ namePrefix: 'SafeHome', optionalServices: [SERVICO] });
        await this.conectar({ id: d.deviceId, nome: d.name ?? 'SafeHome', rssi: null });
      } catch (e) {
        this.erro.set(this.textoErro(e, 'Nenhuma maquete escolhida.'));
      }
      return;
    }

    this.encontrados.set([]);
    this.etapa.set('procurando');
    this.buscando.set(true);
    try {
      await BleClient.requestLEScan({ namePrefix: 'SafeHome' }, (r) => {
        const nome = r.localName ?? r.device.name ?? 'SafeHome';
        const novo: Encontrado = { id: r.device.deviceId, nome, rssi: r.rssi ?? null };
        this.encontrados.update((lista) => [...lista.filter((x) => x.id !== novo.id), novo].sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999)));
      });
      this.timerBusca = setTimeout(() => void this.pararBusca(), TEMPO_BUSCA_MS);
    } catch (e) {
      this.buscando.set(false);
      this.etapa.set('inicio');
      this.erro.set(this.textoErro(e, 'Não foi possível procurar. Permita o acesso a Bluetooth e localização para o SafeHome.'));
    }
  }

  private async pararBusca(): Promise<void> {
    if (this.timerBusca) { clearTimeout(this.timerBusca); this.timerBusca = null; }
    if (this.buscando()) { this.buscando.set(false); try { await BleClient.stopLEScan(); } catch { /* já parou */ } }
  }

  // ---------- 2. Conectar por Bluetooth ----------
  async conectar(d: Encontrado): Promise<void> {
    await this.pararBusca();
    this.dispositivo.set(d);
    this.etapa.set('ligando');
    this.erro.set('');
    try {
      await BleClient.connect(d.id, () => this.caiu(), { timeout: 15000 });
      this.conectadoId = d.id;
      await BleClient.startNotifications(d.id, SERVICO, CH_ESTADO, (v) => this.tratarEstado(decodificar(v)));
      this.tratarEstado(decodificar(await BleClient.read(d.id, SERVICO, CH_ESTADO)));
      await this.lerRedes();
      this.etapa.set('redes');
    } catch (e) {
      await this.desconectar();
      this.etapa.set('inicio');
      this.erro.set(this.textoErro(e, 'Não conectou na maquete. Chegue mais perto e tente de novo.'));
    }
  }

  private async lerRedes(): Promise<void> {
    if (!this.conectadoId) return;
    try {
      const lista = JSON.parse(decodificar(await BleClient.read(this.conectadoId, SERVICO, CH_REDES))) as RedeWifi[];
      this.redes.set(lista.filter((r) => r.s).sort((a, b) => b.k - a.k || b.r - a.r));
    } catch { this.redes.set([]); }
    this.atualizandoRedes.set(false);
  }

  async atualizarRedes(): Promise<void> {
    if (!this.conectadoId) return;
    this.atualizandoRedes.set(true);
    try {
      await BleClient.write(this.conectadoId, SERVICO, CH_WIFI, codificar('{"acao":"procurar"}'));
      setTimeout(() => { if (this.atualizandoRedes()) void this.lerRedes(); }, 8000); // garantia, se o aviso não chegar
    } catch { this.atualizandoRedes.set(false); }
  }

  // ---------- 3. Escolher e enviar ----------
  escolher(r: RedeWifi): void {
    this.redeEscolhida.set(r.s);
    this.senha.set('');
    this.erro.set('');
    if (r.a) { void this.enviar(); return; }  // rede aberta: não precisa de senha
    this.etapa.set('senha');
  }

  outraRede(): void {
    this.redeEscolhida.set('');
    this.nomeDigitado.set('');
    this.senha.set('');
    this.erro.set('');
    this.etapa.set('senha');
  }

  async enviar(): Promise<void> {
    const ssid = this.redeFinal();
    const senha = this.senha();
    if (!ssid) { this.erro.set('Digite o nome da rede.'); return; }
    if (senha && (senha.length < 8 || senha.length > 63)) { this.erro.set('A senha do Wi-Fi tem de 8 a 63 caracteres.'); return; }
    if (!this.conectadoId) { this.erro.set('A conexão com a maquete caiu. Procure de novo.'); return; }
    this.erro.set('');
    this.mensagem.set('');
    this.etapa.set('enviando');
    try {
      await BleClient.write(this.conectadoId, SERVICO, CH_WIFI, codificar(JSON.stringify({ s: ssid, p: senha })));
      this.timerResposta = setTimeout(() => {
        if (this.etapa() === 'enviando') { this.etapa.set('senha'); this.erro.set('A maquete não respondeu. Tente de novo.'); }
      }, 30000);
    } catch (e) {
      this.etapa.set('senha');
      this.erro.set(this.textoErro(e, 'Não foi possível enviar para a maquete.'));
    }
  }

  // ---------- Respostas do ESP32 ----------
  private tratarEstado(texto: string): void {
    let est: EstadoEsp;
    try { est = JSON.parse(texto) as EstadoEsp; } catch { return; }
    this.salvas.set(est.salvas ?? []);
    if (est.e === 'redes') { void this.lerRedes(); return; }
    if (est.e === 'procurando') { this.atualizandoRedes.set(true); return; }
    if (this.etapa() !== 'enviando') return;
    if (est.e === 'conectando') this.mensagem.set(est.msg);
    else if (est.e === 'conectado') {
      if (this.timerResposta) clearTimeout(this.timerResposta);
      this.etapa.set('pronto');
      void this.desconectar();
      void this.safehome.atualizar();
    } else if (est.e === 'erro') {
      if (this.timerResposta) clearTimeout(this.timerResposta);
      this.etapa.set('senha');
      this.erro.set(est.msg || 'Não conectou. Confira a senha.');
    }
  }

  private caiu(): void {
    this.conectadoId = null;
    if (this.etapa() !== 'pronto' && this.etapa() !== 'inicio') {
      this.etapa.set('inicio');
      this.erro.set('A conexão Bluetooth com a maquete caiu. Se o LED amarelo parou de piscar, segure o botão por 5 s.');
    }
  }

  private async desconectar(): Promise<void> {
    const id = this.conectadoId;
    this.conectadoId = null;
    if (id) { try { await BleClient.disconnect(id); } catch { /* já desconectado */ } }
  }

  private textoErro(e: unknown, padrao: string): string {
    const m = e instanceof Error ? e.message : String(e ?? '');
    if (/cancel|chosen|not selected/i.test(m)) return 'Nenhuma maquete escolhida.';
    if (/permission|denied|permiss/i.test(m)) return 'Permita o acesso a Bluetooth e localização para o SafeHome nas configurações do celular.';
    if (/location/i.test(m)) return 'Ligue a localização do celular: o Android exige isso para procurar Bluetooth.';
    return padrao;
  }

  // ---------- Navegação ----------
  verSensores(): void { void this.router.navigateByUrl('/tabs/inicio'); }

  async voltar(): Promise<void> {
    if (this.etapa() === 'senha') { this.erro.set(''); this.etapa.set('redes'); return; }
    await this.pararBusca();
    await this.desconectar();
    void this.router.navigateByUrl('/tabs/dispositivo');
  }

  async ngOnDestroy(): Promise<void> {
    if (this.timerResposta) clearTimeout(this.timerResposta);
    await this.pararBusca();
    await this.desconectar();
  }
}
