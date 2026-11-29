import { Component, computed, inject, signal } from '@angular/core';
import { IonContent, IonRefresher, IonRefresherContent, RefresherCustomEvent, ToastController } from '@ionic/angular/standalone';
import { Estado, SENSORES, infoEstado, piorSensor, tempoRelativo } from '../models/safehome.models';
import { SafeHomeService } from '../services/safehome.service';
import { TopoComponent } from '../shared/topo.component';

interface Alerta { id: string; estado: Estado; titulo: string; local: string; desde: string; texto: string; icone: string; }

@Component({
  selector: 'app-alertas',
  standalone: true,
  imports: [IonContent, IonRefresher, IonRefresherContent, TopoComponent],
  template: `
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="atualizar($event)"><ion-refresher-content></ion-refresher-content></ion-refresher>
      <div class="sh-pagina">
        <app-topo></app-topo>
        <h1 class="t-hl">Alertas</h1>

        <div class="sh-duas">
        <div class="sh-bloco">
        <!-- Alertas ativos -->
        <section class="sh-coluna" aria-label="Alertas ativos">
          @for (a of alertas(); track a.id) {
            <article [class]="'sh-card tom est-' + a.estado">
              <div class="sh-entre topo-alerta">
                <div class="sh-linha-flex g12">
                  <div class="sh-icone-caixa forte"><span class="ms fill">{{ a.icone }}</span></div>
                  <div>
                    <h2 class="t-title">{{ a.titulo }}</h2>
                    <p class="t-body opaco">{{ a.local }}</p>
                  </div>
                </div>
                @if (a.desde) { <span class="desde t-mono num">{{ a.desde }}</span> }
              </div>
              <p class="t-body">{{ a.texto }}</p>
            </article>
          } @empty {
            <article class="sh-card calmo">
              <div class="circulo"><span class="ms fill">notifications_paused</span></div>
              <h2 class="t-title">Nenhum alerta ativo</h2>
              <p class="t-body var">
                @if (safehome.erro()) { Sem contato com o servidor agora. O alarme local do ESP32 continua funcionando. }
                @else { Todos os ambientes estão dentro do limite seguro neste momento. }
              </p>
            </article>
          }
        </section>

        <!-- Teste do alarme -->
        <section class="sh-card" aria-label="Teste do alarme">
          <div class="sh-coluna-sm">
            <h2 class="t-title">Alarme do dispositivo</h2>
            <p class="t-body var">
              Simula um alerta crítico por {{ segundosTeste }} segundos: o app abre a tela de emergência e o alerta aparece para todos.
              @if (alvo(); as n) { <br>Sensor: <b>{{ n }}</b> }
            </p>
          </div>
          <button type="button" class="sh-btn grande" [disabled]="restante() > 0 || enviando() || !alvo()" (click)="testar()">
            <span class="ms">notifications_active</span>
            <span class="num">{{ restante() > 0 ? 'Testando (' + restante() + ' s)' : enviando() ? 'Enviando…' : 'Testar alarme' }}</span>
          </button>
          @if (restante() > 0) {
            <div class="tocando est-CRITICO">
              <span class="t-label">Teste em andamento</span>
              <span class="t-hm num">{{ restante() }} s</span>
            </div>
          }
        </section>

        </div>
        <div class="sh-bloco">
        <!-- Níveis -->
        <section class="sh-coluna" aria-label="Explicação dos níveis">
          <h2 class="t-title">Níveis de monitoramento</h2>
          <div class="sh-card niveis">
            @for (n of niveis; track n; let ultimo = $last) {
              <div class="sh-linha-flex g12" [class]="'sh-linha-flex g12 est-' + n">
                <span class="sh-ponto grande"></span>
                <div class="sh-coluna-sm">
                  <span class="t-title">{{ info(n).curto }}</span>
                  <p class="t-body var">{{ info(n).descricao }}</p>
                </div>
              </div>
              @if (!ultimo) { <div class="sh-divisor"></div> }
            }
          </div>
        </section>
        </div>
        </div>
      </div>
    </ion-content>
  `,
  styles: [`
    .g12 { gap: 12px; }
    .topo-alerta { align-items: flex-start; }
    .opaco { opacity: 0.9; }
    .desde { padding: 4px 12px; border-radius: 999px; background: color-mix(in srgb, var(--sh-card) 80%, transparent); flex-shrink: 0; }
    .calmo { align-items: center; text-align: center; padding: 28px 24px; gap: 8px; }
    .calmo .circulo { width: 64px; height: 64px; border-radius: 50%; background: var(--sh-normal-c); color: var(--sh-normal);
      display: flex; align-items: center; justify-content: center; margin-bottom: 8px; }
    .calmo .circulo .ms { font-size: 32px; }
    .tocando { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-radius: var(--sh-r);
      background: var(--e-c); color: var(--e-on-c); }
    .niveis { gap: 16px; }
    .sh-ponto.grande { width: 12px; height: 12px; }
  `],
})
export class AlertasPage {
  readonly safehome = inject(SafeHomeService);
  private readonly toast = inject(ToastController);
  readonly enviando = signal(false);
  readonly niveis: Estado[] = ['NORMAL', 'ATENCAO', 'CRITICO'];
  readonly segundosTeste = 12;
  readonly alvo = computed(() => this.safehome.dispositivoAtual()?.nome ?? null);
  readonly restante = computed(() => Math.max(0, Math.ceil((this.safehome.testeAte() - this.safehome.agora()) / 1000)));

  readonly alertas = computed<Alerta[]>(() => {
    const agora = this.safehome.agora();
    const eventos = this.safehome.eventos();
    return this.safehome.dispositivos()
      .filter((d) => d.teste || d.overall_state === 'ATENCAO' || d.overall_state === 'CRITICO')
      .sort((a, b) => (b.overall_state === 'CRITICO' ? 1 : 0) - (a.overall_state === 'CRITICO' ? 1 : 0))
      .map((d) => {
        const estado: Estado = d.teste ? 'CRITICO' : d.overall_state;
        const inicio = eventos.find((e) => (e.device_id ?? d.device_id) === d.device_id && e.para === d.overall_state);
        const desde = inicio ? tempoRelativo(inicio.em, agora) : '';
        if (d.teste) {
          return { id: d.device_id, estado, titulo: 'Teste de alarme', local: d.nome, desde, icone: 'notifications_active',
            texto: 'Este é um teste do alarme. Nenhum gás foi detectado.' };
        }
        const p = piorSensor(d.sensores);
        const sensor = p ? SENSORES[p.nome].nome : '';
        const pct = p ? Math.round(p.pct * 100) : 0;
        const leitura = p ? `Leitura em ${p.s.adc_raw} / ${p.s.limiar} (${pct}% do limite).` : '';
        return {
          id: d.device_id, estado, titulo: `Alerta: ${infoEstado(estado).curto}`, local: sensor ? `${d.nome} • ${sensor}` : d.nome, desde,
          icone: 'warning',
          texto: estado === 'CRITICO'
            ? `${leitura} Não acenda luzes nem fogo, abra as janelas e feche o registro do gás.`
            : `${leitura} Verifique a ventilação do ambiente.`,
        };
      });
  });

  info(estado: Estado) { return infoEstado(estado); }

  async testar(): Promise<void> {
    this.enviando.set(true);
    try {
      await this.safehome.testarAlarme();
    } catch (err) {
      const t = await this.toast.create({ message: err instanceof Error ? err.message : 'Falha ao testar', duration: 2600, color: 'danger', position: 'top' });
      await t.present();
    } finally {
      this.enviando.set(false);
    }
  }

  async atualizar(evento: RefresherCustomEvent): Promise<void> { await this.safehome.atualizar(); evento.target.complete(); }
}
