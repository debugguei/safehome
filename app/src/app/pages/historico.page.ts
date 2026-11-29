import { Component, computed, inject, signal } from '@angular/core';
import { IonContent, IonRefresher, IonRefresherContent, RefresherCustomEvent } from '@ionic/angular/standalone';
import { Estado, Evento, SENSORES, infoEstado, piorSensor } from '../models/safehome.models';
import { SafeHomeService } from '../services/safehome.service';
import { TopoComponent } from '../shared/topo.component';

type Filtro = 'todos' | 'critico' | 'atencao';
interface Item {
  e: Evento; hora: string; local: string; etiqueta: string | null; teste: boolean; descricao: string;
}
interface Grupo { dia: string; itens: Item[]; }

const VAZIO: Record<Filtro, { titulo: string; texto: string }> = {
  todos: { titulo: 'Nenhum evento ainda', texto: 'As mudanças de estado dos sensores aparecem aqui.' },
  critico: { titulo: 'Nenhum evento crítico', texto: 'Não houve mudanças para o nível crítico. Tudo permaneceu seguro até aqui.' },
  atencao: { titulo: 'Nenhum evento de atenção', texto: 'Nenhum sensor chegou perto do limite até aqui.' },
};

@Component({
  selector: 'app-historico',
  standalone: true,
  imports: [IonContent, IonRefresher, IonRefresherContent, TopoComponent],
  template: `
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="atualizar($event)"><ion-refresher-content></ion-refresher-content></ion-refresher>
      <div class="sh-pagina">
        <app-topo></app-topo>

        <div class="sh-coluna">
          <h1 class="t-hl">Histórico</h1>
          <div class="sh-chips" role="group" aria-label="Filtrar eventos">
            @for (f of filtros; track f.id) {
              <button type="button" class="sh-chip" [class.ativo]="filtro() === f.id" [attr.aria-pressed]="filtro() === f.id"
                      (click)="filtro.set(f.id)"><span class="t-label">{{ f.rotulo }}</span></button>
            }
          </div>
        </div>

        @for (g of grupos(); track g.dia) {
          <section class="sh-coluna">
            <h2 class="t-label var">{{ g.dia }}</h2>
            <div class="sh-grade g2">
            @for (i of g.itens; track i.e.sequencia) {
              <article class="sh-card sm evento">
                <div class="sh-entre">
                  <div class="sh-linha-flex">
                    <span class="t-mono var num">{{ i.hora }}</span>
                    <span class="t-title">{{ i.local }}</span>
                  </div>
                  @if (i.etiqueta) {
                    <span class="sh-badge sm t-label-sm" [class.est-TESTE]="i.teste" [class.neutro]="!i.teste">{{ i.etiqueta }}</span>
                  }
                </div>
                <div class="transicao">
                  @if (i.e.de) {
                    <span [class]="'sh-badge sm t-label-sm est-' + i.e.de">{{ info(i.e.de).curto }}</span>
                    <span class="ms seta var">arrow_forward</span>
                  }
                  <span [class]="'sh-badge sm t-label-sm est-' + i.e.para">{{ info(i.e.para).curto }}</span>
                </div>
                <p class="t-body var">{{ i.descricao }}</p>
              </article>
            }
            </div>
          </section>
        } @empty {
          <section class="sh-card vazio" aria-label="Nenhum evento">
            <div class="circulo"><span class="ms">event_available</span></div>
            <h2 class="t-title">{{ vazio().titulo }}</h2>
            <p class="t-body var">{{ vazio().texto }}</p>
            @if (filtro() !== 'todos') {
              <button type="button" class="sh-btn contorno" (click)="filtro.set('todos')">Ver todos os eventos</button>
            }
          </section>
        }
      </div>
    </ion-content>
  `,
  styles: [`
    .evento { gap: 8px; }
    .transicao { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
    .seta { font-size: 16px; }
    .neutro { background: var(--sh-surface-mid); color: var(--sh-on-surface-var); }
    .vazio { align-items: center; text-align: center; padding: 32px 24px; gap: 8px; }
    .vazio .circulo { width: 64px; height: 64px; border-radius: 50%; background: var(--sh-normal-c); color: var(--sh-normal);
      display: flex; align-items: center; justify-content: center; margin-bottom: 8px; }
    .vazio .circulo .ms { font-size: 32px; }
    .vazio .sh-btn { margin-top: 8px; }
  `],
})
export class HistoricoPage {
  private readonly safehome = inject(SafeHomeService);
  readonly filtro = signal<Filtro>('todos');
  readonly filtros: { id: Filtro; rotulo: string }[] = [
    { id: 'todos', rotulo: 'Todos' }, { id: 'critico', rotulo: 'Críticos' }, { id: 'atencao', rotulo: 'Atenção' },
  ];
  readonly vazio = computed(() => VAZIO[this.filtro()]);

  readonly grupos = computed<Grupo[]>(() => {
    const f = this.filtro();
    const nomes = new Map(this.safehome.dispositivos().map((d) => [d.device_id, d.nome]));
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const mapa = new Map<string, Item[]>();
    for (const e of this.safehome.eventos()) {
      if (f === 'critico' && e.para !== 'CRITICO') continue;
      if (f === 'atencao' && e.para !== 'ATENCAO') continue;
      const data = new Date(e.em);
      const d0 = new Date(data); d0.setHours(0, 0, 0, 0);
      const dias = Math.round((hoje.getTime() - d0.getTime()) / 86400000);
      let dia = dias === 0 ? 'Hoje' : dias === 1 ? 'Ontem'
        : data.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
      dia = dia.charAt(0).toUpperCase() + dia.slice(1);
      const lista = mapa.get(dia) ?? [];
      lista.push(this.item(e, nomes));
      mapa.set(dia, lista);
    }
    return [...mapa.entries()].map(([dia, itens]) => ({ dia, itens }));
  });

  private item(e: Evento, nomes: Map<string, string>): Item {
    const hora = new Date(e.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const local = (e.device_id && nomes.get(e.device_id)) || e.nome || 'Sensor';
    if (e.teste) return { e, hora, local, etiqueta: 'Teste', teste: true, descricao: 'Sirene do alarme (teste manual)' };
    if (e.para === 'SEM_CONEXAO') return { e, hora, local, etiqueta: null, teste: false, descricao: 'O sensor parou de enviar leituras.' };
    const p = piorSensor(e.sensores);
    if (!p) return { e, hora, local, etiqueta: null, teste: false, descricao: e.de ? 'Mudança de estado' : 'Primeira leitura recebida' };
    const sensor = SENSORES[p.nome].nome;
    return { e, hora, local, etiqueta: sensor, teste: false, descricao: `Sensor de ${sensor} • ${p.s.adc_raw} / ${p.s.limiar}` };
  }

  info(estado: Estado) { return infoEstado(estado); }
  async atualizar(evento: RefresherCustomEvent): Promise<void> { await this.safehome.atualizar(); evento.target.complete(); }
}
