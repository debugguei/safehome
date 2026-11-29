import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { qualidadeSinal, tempoRelativo } from '../models/safehome.models';
import { SafeHomeService } from '../services/safehome.service';

/**
 * "Buscar no Wi-Fi": o navegador não consegue varrer a rede, então mostramos os ESP32
 * que estão mandando leituras para o servidor, com a rede e o sinal que cada um informa.
 */
@Component({
  selector: 'app-buscar',
  standalone: true,
  imports: [IonContent],
  template: `
    <ion-content>
      <div class="sh-pagina">
        <header class="sh-topo">
          <button type="button" class="sh-btn-icone voltar" (click)="voltar()" aria-label="Voltar">
            <span class="ms">arrow_back</span><span class="t-label">Dispositivo</span>
          </button>
        </header>

        <section class="radar-area">
          <div class="radar" [class.parado]="!procurando()">
            <span class="onda"></span><span class="onda d2"></span><span class="onda d3"></span>
            <div class="centro"><span class="ms">wifi_find</span></div>
          </div>
          <h1 class="t-hl">{{ procurando() ? 'Procurando na rede' : 'Busca concluída' }}</h1>
          <p class="t-body var">
            Buscando dispositivos SafeHome conectados{{ redePrincipal() ? ' ao Wi-Fi ' + redePrincipal() : '' }}.
          </p>
        </section>

        <section class="sh-coluna" aria-label="Dispositivos encontrados">
          <h2 class="t-label var">{{ encontrados().length ? 'Encontrados agora' : 'Nenhum encontrado ainda' }}</h2>
          <div class="sh-grade g2">
          @for (d of encontrados(); track d.id) {
            <article class="sh-card sm item" [class]="'sh-card sm item est-' + (d.online ? 'TESTE' : 'SEM_CONEXAO')">
              <div class="sh-linha-flex g12 min0">
                <div class="sh-icone-caixa"><span class="ms">sensors</span></div>
                <div class="sh-coluna-sm min0">
                  <span class="t-title elip">{{ d.nome }}</span>
                  <span class="t-label-sm var">{{ d.detalhe }}</span>
                </div>
              </div>
              <button type="button" class="sh-btn conectar" [class.contorno]="!d.online" (click)="conectar(d.id)">
                {{ d.atual ? 'Selecionado' : 'Conectar' }}
              </button>
            </article>
          }
          </div>
          @if (!encontrados().length || !procurando()) {
            <div class="sh-card sm dica">
              <span class="ms var">tips_and_updates</span>
              <p class="t-body var">
                Sensor novo? Ligue o ESP32 e, no celular, entre na rede <b>SafeHome-XXXX</b> para escolher o Wi-Fi e o servidor.
                Se ele já estava configurado, segure o botão de teste por 5 segundos para reabrir essa rede.
              </p>
            </div>
          }
        </section>
      </div>
    </ion-content>
  `,
  styles: [`
    .voltar { margin-left: -10px; }
    .radar-area { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; padding: 8px 0; }
    .radar { position: relative; width: 168px; height: 168px; display: flex; align-items: center; justify-content: center; margin-bottom: 8px; }
    .onda { position: absolute; inset: 0; border-radius: 50%; border: 2px solid var(--sh-brand); opacity: 0; animation: onda 2.4s ease-out infinite; }
    .onda.d2 { animation-delay: 0.8s; } .onda.d3 { animation-delay: 1.6s; }
    .radar.parado .onda { animation: none; opacity: 0.12; }
    @keyframes onda { 0% { transform: scale(0.45); opacity: 0.6; } 100% { transform: scale(1); opacity: 0; } }
    .centro { width: 88px; height: 88px; border-radius: 50%; background: var(--sh-secondary-c); color: var(--sh-primary);
      display: flex; align-items: center; justify-content: center; box-shadow: var(--sh-shadow-ring); }
    .centro .ms { font-size: 40px; }
    .item { flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; }
    .conectar { width: auto; padding: 10px 16px; flex-shrink: 0; }
    .g12 { gap: 12px; } .min0 { min-width: 0; }
    .elip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .dica { flex-direction: row; align-items: flex-start; gap: 12px; }
  `],
})
export class BuscarPage implements OnInit, OnDestroy {
  private readonly safehome = inject(SafeHomeService);
  private readonly router = inject(Router);
  readonly procurando = signal(true);
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly encontrados = computed(() => {
    const agora = this.safehome.agora();
    const atual = this.safehome.dispositivoAtual()?.device_id;
    return this.safehome.dispositivos().map((d) => {
      const temSinal = d.rssi !== null && d.rssi !== undefined;
      let detalhe: string;
      if (!d.conectado) detalhe = `Offline · visto ${tempoRelativo(d.ultima_leitura_em, agora) || 'nunca'}`;
      else if (temSinal && d.rssi! <= -72) detalhe = 'Sinal fraco';
      else detalhe = temSinal ? `Pronto para conectar · ${qualidadeSinal(d.rssi).rotulo}` : 'Pronto para conectar';
      return { id: d.device_id, nome: d.nome, online: d.conectado, atual: d.device_id === atual, detalhe };
    }).sort((a, b) => Number(b.online) - Number(a.online));
  });

  readonly redePrincipal = computed(() => {
    const contagem = new Map<string, number>();
    for (const d of this.safehome.dispositivos()) if (d.rede && d.conectado) contagem.set(d.rede, (contagem.get(d.rede) ?? 0) + 1);
    return [...contagem.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  });

  ngOnInit(): void {
    void this.safehome.atualizar();
    this.timer = setTimeout(() => this.procurando.set(false), 8000);
  }

  ngOnDestroy(): void { if (this.timer) clearTimeout(this.timer); }

  conectar(id: string): void {
    this.safehome.selecionar(id);
    void this.router.navigateByUrl('/tabs/inicio');
  }

  voltar(): void { void this.router.navigateByUrl('/tabs/dispositivo'); }
}
