import { Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { SafeHomeService } from '../services/safehome.service';
import { SessaoService } from '../core/sessao.service';
import { LogoComponent } from './logo.component';

/** Cabeçalho das abas: logo + pílula de conexão, e a faixa do modo demonstração (com saída). */
@Component({
  selector: 'app-topo',
  standalone: true,
  imports: [LogoComponent],
  template: `
    <header class="sh-topo">
      <div class="sh-marca">
        <app-logo></app-logo>
        <span class="t-hm">SafeHome</span>
      </div>
      <span [class]="'sh-pilula ' + pilula().classe" role="status">
        <span class="sh-ponto" [class.vivo]="pilula().vivo"></span>
        <span class="t-label-sm">{{ pilula().rotulo }}</span>
      </span>
    </header>
    @if (safehome.modoDemo()) {
      <div class="faixa-demo est-ATENCAO" role="note">
        <span class="ms">science</span>
        <span class="t-label texto">Modo demonstração: os dados são simulados.</span>
        <button type="button" class="sair t-label" (click)="sairDemo()">{{ sessao.logado() ? 'Ver dados reais' : 'Sair' }}</button>
      </div>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; }
    .faixa-demo { display: flex; align-items: center; gap: 8px; padding: 10px 12px 10px 14px; border-radius: var(--sh-r-md);
      background: var(--e-c); color: var(--e-on-c); }
    .faixa-demo .ms { font-size: 20px; }
    .texto { flex: 1; min-width: 0; }
    .sair { border: 0; border-radius: 999px; padding: 8px 14px; cursor: pointer; flex-shrink: 0;
      background: var(--e); color: var(--e-on); }
  `],
})
export class TopoComponent {
  readonly safehome = inject(SafeHomeService);
  readonly sessao = inject(SessaoService);
  private readonly router = inject(Router);

  readonly pilula = computed(() => {
    if (this.safehome.modoDemo()) return { rotulo: 'Simulação', classe: 'est-ATENCAO', vivo: true };
    if (this.safehome.erro()) return { rotulo: 'Offline', classe: 'est-CRITICO', vivo: false };
    const s = this.safehome.status();
    if (!s) return { rotulo: 'Conectando…', classe: 'est-SEM_CONEXAO', vivo: false };
    return s.conectado ? { rotulo: 'Online', classe: 'est-NORMAL', vivo: true } : { rotulo: 'Sem sinal', classe: 'est-SEM_CONEXAO', vivo: false };
  });

  /** Sai da demonstração: logada volta aos dados reais; sem conta volta para o login. */
  sairDemo(): void {
    this.safehome.definirDemo(false);
    if (!this.sessao.logado()) void this.router.navigateByUrl('/entrar', { replaceUrl: true });
  }
}
