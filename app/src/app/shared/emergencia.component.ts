import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Dispositivo, SENSORES, piorSensor, tempoRelativo } from '../models/safehome.models';
import { SafeHomeService } from '../services/safehome.service';

/**
 * Tela de emergência (vermelha, por cima de tudo) quando algum sensor fica CRÍTICO.
 * "Ocultar" esconde até o sensor sair do crítico; se voltar, a tela aparece de novo.
 */
@Component({
  selector: 'app-emergencia',
  standalone: true,
  template: `
    @if (alvo(); as d) {
      <div class="emergencia" [class.teste]="d.teste" role="alertdialog" aria-modal="true" aria-labelledby="emerg-titulo">
        <header class="topo">
          <span class="chip"><span class="ponto"></span><span class="t-label-sm">{{ local() }}</span></span>
          @if (leitura(); as l) { <span class="t-mono num">{{ l }}</span> }
        </header>

        <main class="meio">
          <div class="circulo"><span class="ms fill">{{ d.teste ? 'notifications_active' : 'warning' }}</span></div>
          <div class="textos">
            <h1 id="emerg-titulo" class="t-display">{{ d.teste ? 'Teste de alarme' : 'Gás detectado!' }}</h1>
            <p class="t-title">{{ d.teste ? 'Este é um teste do alarme. Nenhum gás foi detectado.' : 'Nível de gás acima do limite de segurança' }}</p>
            <p class="t-body num">Atualizado {{ atualizado() }}</p>
          </div>

          @if (!d.teste) {
            <section class="instrucoes" aria-label="Instruções de segurança">
              <ul>
                @for (i of instrucoes; track i.texto) {
                  <li><span class="caixa"><span class="ms">{{ i.icone }}</span></span><span class="t-title">{{ i.texto }}</span></li>
                }
              </ul>
            </section>
          }
        </main>

        <footer class="base">
          @if (!d.teste) {
            <a href="tel:193" class="ligar"><span class="ms">call</span><span class="t-hm">Ligar 193 (Bombeiros)</span></a>
          }
          <div class="acoes">
            <button type="button" (click)="verAlertas()">Ver alertas</button>
            <button type="button" (click)="ocultar(d)">{{ d.teste ? 'Fechar' : 'Ocultar por agora' }}</button>
          </div>
        </footer>
      </div>
    }
  `,
  styles: [`
    .emergencia {
      position: fixed; inset: 0; z-index: 9600; overflow-y: auto;
      background: var(--sh-critical); color: var(--sh-on-critical);
      display: flex; flex-direction: column; justify-content: space-between; gap: 20px;
      padding: calc(env(safe-area-inset-top, 0px) + 20px) 20px calc(env(safe-area-inset-bottom, 0px) + 20px);
      animation: entrar 250ms var(--sh-ease);
    }
    .ion-palette-dark .emergencia { background: #8c0510; color: #fff; }
    .emergencia.teste { background: var(--sh-primary); color: var(--sh-on-primary); }
    @keyframes entrar { from { opacity: 0; transform: scale(1.02); } to { opacity: 1; transform: none; } }
    .emergencia > * { width: 100%; max-width: 480px; margin-inline: auto; }
    .topo { display: flex; align-items: center; justify-content: space-between; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px;
      background: var(--sh-critical-c); color: var(--sh-on-critical-c); }
    .teste .chip { background: var(--sh-secondary-c); color: var(--sh-on-secondary-c); }
    .ponto { width: 8px; height: 8px; border-radius: 50%; background: var(--sh-dot-critical); animation: sh-pulsar 1s infinite; }
    .meio { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 20px; margin-block: auto; }
    .circulo { width: 144px; height: 144px; border-radius: 50%; background: var(--sh-critical-c); color: var(--sh-critical);
      display: flex; align-items: center; justify-content: center; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.2);
      animation: pulso 1.4s ease-in-out infinite; }
    .teste .circulo { background: var(--sh-secondary-c); color: var(--sh-primary); }
    .circulo .ms { font-size: 64px; }
    @keyframes pulso { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.06); } }
    .textos { display: flex; flex-direction: column; gap: 8px; }
    .textos .t-display { color: inherit; }
    .instrucoes { width: 100%; border-radius: var(--sh-r-xl); background: var(--sh-critical-c); color: var(--sh-on-critical-c);
      padding: 20px; text-align: left; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15); }
    .instrucoes ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
    .instrucoes li { display: flex; align-items: center; gap: 12px; }
    .caixa { width: 36px; height: 36px; border-radius: var(--sh-r-md); background: var(--sh-critical); color: var(--sh-on-critical);
      display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .ion-palette-dark .caixa { color: #fff; background: #bf0715; }
    .caixa .ms { font-size: 20px; }
    .base { display: flex; flex-direction: column; gap: 12px; }
    .ligar { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 16px 20px; border-radius: var(--sh-r-xl);
      background: #fff; color: #bf0715; text-decoration: none; box-shadow: 0 10px 24px rgba(0, 0, 0, 0.25); transition: transform 150ms ease-out; }
    .ligar:active { transform: scale(0.98); }
    .acoes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .acoes button { background: rgba(255, 255, 255, 0.16); color: inherit; border: 1px solid rgba(255, 255, 255, 0.35);
      border-radius: var(--sh-r-md); padding: 12px; font: 600 14px var(--sh-f-body); cursor: pointer; }
  `],
})
export class EmergenciaComponent {
  private readonly safehome = inject(SafeHomeService);
  private readonly router = inject(Router);
  private readonly ocultos = signal<Set<string>>(new Set());

  readonly instrucoes = [
    { icone: 'flash_off', texto: 'Não acenda luzes nem fogo' },
    { icone: 'window', texto: 'Abra as janelas' },
    { icone: 'valve', texto: 'Feche o registro do gás' },
    { icone: 'directions_run', texto: 'Saia do local' },
  ];

  /** Primeiro dispositivo crítico (gás de verdade antes de teste) que não foi ocultado. */
  readonly alvo = computed<Dispositivo | null>(() => {
    if (!this.safehome.podeEntrar()) return null;
    const criticos = this.safehome.dispositivos().filter((d) => d.overall_state === 'CRITICO' && !this.ocultos().has(this.chave(d)));
    return criticos.find((d) => !d.teste) ?? criticos[0] ?? null;
  });

  readonly local = computed(() => {
    const d = this.alvo();
    if (!d) return '';
    const p = d.teste ? null : piorSensor(d.sensores);
    return p ? `${d.nome} • ${SENSORES[p.nome].nome}` : d.nome;
  });

  readonly leitura = computed(() => {
    const d = this.alvo();
    const p = d && !d.teste ? piorSensor(d.sensores) : null;
    return p ? `${p.s.adc_raw} / ${p.s.limiar}` : '';
  });

  readonly atualizado = computed(() => tempoRelativo(this.alvo()?.ultima_leitura_em, this.safehome.agora()));

  constructor() {
    // Quando um sensor sai do crítico, ele volta a poder abrir a tela de emergência.
    effect(() => {
      const criticosAgora = new Set(this.safehome.dispositivos().filter((d) => d.overall_state === 'CRITICO').map((d) => this.chave(d)));
      const atuais = this.ocultos();
      // Na demonstração o "gás" volta a cada minuto: depois de ocultar uma vez, não reaparece.
      const filtrado = new Set([...atuais].filter((k) => criticosAgora.has(k) || k.startsWith('demo:')));
      if (filtrado.size !== atuais.size) this.ocultos.set(filtrado);
    }, { allowSignalWrites: true });
  }

  private chave(d: Dispositivo): string { return `${d.device_id}:${d.teste ? 't' : 'g'}`; }

  ocultar(d: Dispositivo): void {
    this.ocultos.update((s) => new Set(s).add(this.chave(d)));
  }

  verAlertas(): void {
    const d = this.alvo();
    if (d) this.ocultar(d);
    void this.router.navigateByUrl('/tabs/alertas');
  }
}
