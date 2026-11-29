import { Component, computed, inject } from '@angular/core';
import { SafeHomeService } from '../services/safehome.service';
import { LogoComponent } from './logo.component';

/** Cabeçalho das abas: logo + pílula de conexão (Online / Offline / Simulação). */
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
      <span class="sh-pilula" [class]="'sh-pilula ' + pilula().classe" role="status">
        <span class="sh-ponto" [class.vivo]="pilula().vivo"></span>
        <span class="t-label-sm">{{ pilula().rotulo }}</span>
      </span>
    </header>
  `,
})
export class TopoComponent {
  private readonly safehome = inject(SafeHomeService);
  readonly pilula = computed(() => {
    if (this.safehome.modoDemo()) return { rotulo: 'Simulação', classe: 'est-ATENCAO', vivo: true };
    if (this.safehome.erro()) return { rotulo: 'Offline', classe: 'est-CRITICO', vivo: false };
    const s = this.safehome.status();
    if (!s) return { rotulo: 'Conectando…', classe: 'est-SEM_CONEXAO', vivo: false };
    return s.conectado ? { rotulo: 'Online', classe: 'est-NORMAL', vivo: true } : { rotulo: 'Sem sinal', classe: 'est-SEM_CONEXAO', vivo: false };
  });
}
