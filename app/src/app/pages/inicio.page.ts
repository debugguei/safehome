import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRefresher, IonRefresherContent, RefresherCustomEvent } from '@ionic/angular/standalone';
import {
  Estado, NomeSensor, ORDEM_SENSORES, SENSORES, infoEstado, pesoEstado, tempoRelativo,
} from '../models/safehome.models';
import { SafeHomeService } from '../services/safehome.service';
import { TopoComponent } from '../shared/topo.component';

const LARG = 310;
const ALT = 120;
const Y_TOPO = 22;   // onde fica a linha do limite
const Y_BASE = 105;

interface Cartao { nome: NomeSensor; titulo: string; icone: string; estado: Estado; valor: string; limiar: number; pct: number; }
interface Grafico { linha: string; area: string; ultimo: { x: number; y: number }; rotulos: string[]; limiar: number; yLimite: number; }

@Component({
  selector: 'app-inicio',
  standalone: true,
  imports: [IonContent, IonRefresher, IonRefresherContent, RouterLink, TopoComponent],
  template: `
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="atualizar($event)"><ion-refresher-content></ion-refresher-content></ion-refresher>

      <div class="sh-pagina">
        <app-topo></app-topo>

        <!-- Indicador circular do estado geral -->
        <section [class]="'hero est-' + estadoGeral()">
          <div class="anel-fora">
            <div class="anel">
              <span class="ms fill icone">{{ info(estadoGeral()).icone }}</span>
              <span class="t-hm rotulo">{{ rotuloGeral() }}</span>
            </div>
          </div>
          <p class="t-body var num">{{ subtitulo() }}</p>
        </section>

        <!-- Seletor de ambientes -->
        @if (dispositivos().length) {
          <section class="sh-chips" aria-label="Selecionar ambiente">
            @for (d of dispositivos(); track d.device_id) {
              <button type="button" [class]="'sh-chip est-' + (d.teste ? 'CRITICO' : d.overall_state) + (d.device_id === atual()?.device_id ? ' ativo' : '')"
                      [attr.aria-pressed]="d.device_id === atual()?.device_id" (click)="safehome.selecionar(d.device_id)">
                <span class="sh-ponto"></span>
                <span class="t-label">{{ d.nome }}</span>
              </button>
            }
          </section>
        }

        <!-- Fora do ar -->
        @if (semDados()) {
          <section class="sh-card fora">
            <div class="sh-coluna-sm">
              <h2 class="t-title">{{ erro() ? 'Servidor fora do ar' : 'Dispositivo fora do ar' }}</h2>
              <p class="t-body var">
                @if (erro(); as m) { {{ m }} }
                @else if (!dispositivos().length) { Nenhum sensor enviou leituras ainda. Ligue o ESP32 e configure o Wi-Fi dele. }
                @else { A maquete está sem internet. Em outro lugar? Conecte ela ao Wi-Fi daqui pelo Bluetooth. }
              </p>
            </div>
            <div class="sh-par">
              <button type="button" class="sh-btn" [disabled]="tentando()" (click)="reconectar()">
                <span class="ms" [class.girando]="tentando()">refresh</span>Tentar reconectar
              </button>
              <a class="sh-btn contorno" routerLink="/buscar"><span class="ms">bluetooth_searching</span>Conectar ao Wi-Fi</a>
            </div>
          </section>
        }

        <!-- Cartões dos sensores -->
        <section class="sh-grade g3" aria-label="Leituras dos sensores">
          @for (c of cartoes(); track c.nome) {
            <article [class]="'sh-card est-' + c.estado">
              <header class="sh-entre">
                <div class="sh-linha-flex g12">
                  <div class="sh-icone-caixa"><span class="ms">{{ c.icone }}</span></div>
                  <h2 class="t-title">{{ c.titulo }}</h2>
                </div>
                <span class="sh-badge"><span class="sh-ponto sm"></span><span class="t-label-sm">{{ info(c.estado).curto }}</span></span>
              </header>
              <div class="valor">
                <span class="t-hl num">{{ c.valor }}</span>
                <span class="t-body var num">/ {{ c.limiar }}</span>
              </div>
              <div class="sh-barra"><div [style.width.%]="c.pct"></div></div>
            </article>
          }
        </section>

        <!-- Gráfico -->
        @if (grafico(); as g) {
          <section class="sh-card" aria-label="Gráfico das últimas leituras">
            <div class="sh-entre">
              <div>
                <h2 class="t-title">Últimas leituras</h2>
                <p class="t-label-sm var">{{ janela() }}</p>
              </div>
              <span class="t-mono limite">Limite: {{ g.limiar }}</span>
            </div>
            <div class="sh-seg mini" role="group" aria-label="Sensor do gráfico">
              @for (n of nomes; track n) {
                <button type="button" [class.ativo]="sensorGrafico() === n" (click)="escolha.set(n)">{{ SENSORES[n].nome }}</button>
              }
            </div>
            <div>
              <svg [attr.viewBox]="'0 0 ' + LARG + ' ' + ALT" preserveAspectRatio="none" class="grafico" role="img"
                   [attr.aria-label]="'Gráfico de ' + SENSORES[sensorGrafico()].nome + ' com linha tracejada no limite ' + g.limiar">
                <line x1="0" [attr.y1]="g.yLimite" [attr.x2]="LARG" [attr.y2]="g.yLimite" class="l-limite" stroke-width="1.5" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"></line>
                <line x1="0" y1="62" [attr.x2]="LARG" y2="62" class="l-grade" stroke-width="1" vector-effect="non-scaling-stroke"></line>
                <line x1="0" y1="102" [attr.x2]="LARG" y2="102" class="l-grade" stroke-width="1" vector-effect="non-scaling-stroke"></line>
                <path [attr.d]="g.area" class="area"></path>
                <path [attr.d]="g.linha" fill="none" class="linha" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>
                <!-- ponto final: linhas de comprimento zero com ponta redonda continuam redondas mesmo esticando o gráfico -->
                <line [attr.x1]="g.ultimo.x" [attr.y1]="g.ultimo.y" [attr.x2]="g.ultimo.x" [attr.y2]="g.ultimo.y" class="ponta-borda" stroke-width="12" stroke-linecap="round" vector-effect="non-scaling-stroke"></line>
                <line [attr.x1]="g.ultimo.x" [attr.y1]="g.ultimo.y" [attr.x2]="g.ultimo.x" [attr.y2]="g.ultimo.y" class="ponta" stroke-width="8" stroke-linecap="round" vector-effect="non-scaling-stroke"></line>
              </svg>
              <div class="eixo t-mono var num">
                @for (r of g.rotulos; track $index) { <span>{{ r }}</span> }
              </div>
            </div>
          </section>
        }

        <div class="centro">
          <span class="aviso t-label-sm var"><span class="ms">info</span>Valores provisórios, sem calibração</span>
        </div>
      </div>
    </ion-content>
  `,
  styles: [`
    .hero { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; padding-top: 8px; }
    .anel-fora { width: 176px; height: 176px; border-radius: 50%; padding: 12px; background: var(--sh-card);
      box-shadow: var(--sh-shadow-ring); border: 1px solid var(--sh-card-border); }
    .anel { width: 100%; height: 100%; border-radius: 50%; border: 6px solid var(--e);
      background: color-mix(in srgb, var(--e-c) 60%, transparent); display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 4px; transition: border-color 250ms var(--sh-ease), background 250ms var(--sh-ease); }
    .ion-palette-dark .anel { background: color-mix(in srgb, var(--e-c) 40%, transparent); }
    .anel .icone { font-size: 40px; color: var(--e); }
    .anel .rotulo { color: var(--e-on-c); padding: 0 8px; }
    .hero.est-CRITICO .anel-fora { animation: sh-alerta 1.2s ease-in-out infinite; }
    @keyframes sh-alerta { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--sh-critical) 40%, transparent); } 50% { box-shadow: 0 0 0 14px transparent; } }
    .g12 { gap: 12px; }
    .valor { display: flex; align-items: baseline; justify-content: space-between; }
    .fora .sh-par .sh-btn { padding: 12px 10px; }
    .girando { animation: girar 0.9s linear infinite; }
    @keyframes girar { to { transform: rotate(360deg); } }
    .limite { color: var(--sh-critical); }
    .sh-seg.mini button { padding: 6px 4px; font-size: 12px; }
    .grafico { width: 100%; height: 128px; overflow: visible; display: block; }
    @media (min-width: 900px) { .grafico { height: 180px; } }
    .l-limite { stroke: var(--sh-critical); }
    .l-grade { stroke: var(--sh-hairline); }
    .area { fill: color-mix(in srgb, var(--sh-brand) 10%, transparent); }
    .linha { stroke: var(--sh-brand); }
    .ponta { stroke: var(--sh-brand); } .ponta-borda { stroke: var(--sh-card); }
    .eixo { display: flex; justify-content: space-between; padding-top: 4px; }
    .centro { display: flex; justify-content: center; padding-bottom: 8px; }
    .aviso { display: inline-flex; align-items: center; gap: 4px; padding: 4px 12px; border-radius: 999px; background: var(--sh-surface-mid); }
    .aviso .ms { font-size: 14px; }
  `],
})
export class InicioPage {
  readonly safehome = inject(SafeHomeService);
  readonly nomes = ORDEM_SENSORES;
  readonly SENSORES = SENSORES;
  readonly LARG = LARG;
  readonly ALT = ALT;
  readonly dispositivos = this.safehome.dispositivos;
  readonly atual = this.safehome.dispositivoAtual;
  readonly erro = this.safehome.erro;
  readonly tentando = signal(false);
  readonly escolha = signal<NomeSensor | null>(null);

  /** Estado do ambiente selecionado (o teste de alarme aparece como crítico). */
  readonly estadoGeral = computed<Estado>(() => {
    if (this.erro()) return 'SEM_CONEXAO';
    const d = this.atual();
    if (!d) return 'SEM_CONEXAO';
    return d.teste ? 'CRITICO' : d.overall_state;
  });

  readonly rotuloGeral = computed(() => {
    if (this.atual()?.teste) return 'Teste de alarme';
    if (!this.safehome.status() && !this.erro()) return 'Conectando…';
    return infoEstado(this.estadoGeral()).rotulo;
  });

  readonly semDados = computed(() => Boolean(this.erro()) || (this.safehome.status() !== null && this.estadoGeral() === 'SEM_CONEXAO'));

  readonly subtitulo = computed(() => {
    const agora = this.safehome.agora();
    const d = this.atual();
    if (this.erro()) {
      const t = this.safehome.ultimaAtualizacao();
      return t ? `Último contato ${tempoRelativo(t.toISOString(), agora)}` : 'Sem contato com o servidor';
    }
    if (!d?.ultima_leitura_em) return this.safehome.status() ? 'Aguardando a primeira leitura' : 'Buscando dados…';
    return this.estadoGeral() === 'SEM_CONEXAO'
      ? `Última leitura ${tempoRelativo(d.ultima_leitura_em, agora)}`
      : `Atualizado ${tempoRelativo(d.ultima_leitura_em, agora)}`;
  });

  /** Cartões em ordem de gravidade (o mais perto do limite primeiro). */
  readonly cartoes = computed<Cartao[]>(() => {
    const d = this.atual();
    const offline = this.semDados();
    const limiares = this.safehome.status()?.limiares;
    const lista = this.nomes.map((nome) => {
      const s = d?.sensores?.[nome];
      const limiar = s?.limiar ?? limiares?.[nome] ?? 1500;
      if (!s || offline) {
        return { nome, titulo: SENSORES[nome].nome, icone: SENSORES[nome].icone, estado: 'SEM_CONEXAO' as Estado, valor: '--', limiar, pct: 0 };
      }
      return {
        nome, titulo: SENSORES[nome].nome, icone: SENSORES[nome].icone, estado: s.estado,
        valor: String(s.adc_raw), limiar, pct: Math.min(100, Math.round((s.adc_raw / limiar) * 100)),
      };
    });
    return offline ? lista : [...lista].sort((a, b) => pesoEstado(b.estado) - pesoEstado(a.estado) || b.pct - a.pct);
  });

  readonly sensorGrafico = computed<NomeSensor>(() => this.escolha() ?? this.cartoes()[0]?.nome ?? 'fumaca');

  readonly janela = computed(() => {
    const l = this.safehome.leituras();
    if (l.length < 2) return '';
    const seg = (Date.parse(l[0].recebido_em) - Date.parse(l[l.length - 1].recebido_em)) / 1000;
    if (seg >= 7200) return `Últimas ${Math.round(seg / 3600)} horas`;
    return seg >= 90 ? `Últimos ${Math.round(seg / 60)} minutos` : `Últimos ${Math.round(seg)} segundos`;
  });

  readonly grafico = computed<Grafico | null>(() => {
    if (this.semDados()) return null;
    const leituras = [...this.safehome.leituras()].reverse(); // mais antiga primeiro
    if (leituras.length < 2) return null;
    const nome = this.sensorGrafico();
    const limiar = this.atual()?.sensores?.[nome]?.limiar ?? this.safehome.status()?.limiares?.[nome] ?? 1500;
    const max = Math.max(limiar, ...leituras.map((l) => l[nome]));
    // O limite fica no topo (Y_TOPO); se algum valor passar dele, a escala cresce e o limite desce.
    const escala = (v: number) => Y_BASE - (v / max) * (Y_BASE - Y_TOPO);
    const yLimite = +escala(limiar).toFixed(1);
    const passo = LARG / (leituras.length - 1);
    const pts = leituras.map((l, i) => ({ x: +(i * passo).toFixed(1), y: +escala(l[nome]).toFixed(1) }));
    const linha = pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
    const area = `${linha} L ${LARG} ${Y_BASE} L 0 ${Y_BASE} Z`;
    const seg = (Date.parse(leituras[leituras.length - 1].recebido_em) - Date.parse(leituras[0].recebido_em)) / 1000;
    const rotulos = [3, 2, 1].map((k) => {
      const s = (seg * k) / 3;
      if (s >= 7200) return `-${(s / 3600).toFixed(1).replace('.', ',').replace(',0', '')} h`;
      return s >= 90 ? `-${Math.round(s / 60)} min` : `-${Math.round(s)} s`;
    });
    return { linha, area, ultimo: pts[pts.length - 1], rotulos: [...rotulos, 'Agora'], limiar, yLimite };
  });

  info(estado: Estado) { return infoEstado(estado); }

  async reconectar(): Promise<void> {
    this.tentando.set(true);
    try { await this.safehome.atualizar(); } finally { setTimeout(() => this.tentando.set(false), 400); }
  }

  async atualizar(evento: RefresherCustomEvent): Promise<void> {
    await this.safehome.atualizar();
    evento.target.complete();
  }
}
