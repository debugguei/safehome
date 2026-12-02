import { Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '../core/auth.service';

type Fase = 'verificar' | 'novo' | 'confirmar';

@Component({
  selector: 'app-bloqueio',
  standalone: true,
  template: `
    <div class="tela" role="dialog" aria-modal="true" aria-label="Desbloquear SafeHome">
      <div class="topo">
        <div class="logo" aria-hidden="true">
          <svg viewBox="0 0 64 64" fill="none">
        <path d="M14 30L32 15L50 30V48A3 3 0 0 1 47 51H17A3 3 0 0 1 14 48Z" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round"/>
        <path d="M24.22 35.22A11 11 0 0 1 39.78 35.22" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M27.76 38.76A6 6 0 0 1 36.24 38.76" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
        <circle cx="32" cy="43" r="2.7" fill="currentColor"/>
      </svg>
        </div>
        <h1 class="t-hl">SafeHome</h1>
        <p class="t-body var">{{ titulo() }}</p>
      </div>

      <div class="pontos" [class.erro]="erro()" aria-live="polite" [attr.aria-label]="digitos().length + ' de ' + posicoes.length + ' dígitos'">
        @for (i of posicoes; track i) { <span [class.cheio]="digitos().length > i"></span> }
      </div>
      <p class="aviso t-label">{{ erro() }}</p>

      <div class="teclado">
        @for (t of teclas; track t) {
          @if (t === '') {
            <span></span>
          } @else if (t === 'del') {
            <button type="button" class="tecla-acao" (click)="apagar()" aria-label="Apagar"><span class="ms">backspace</span></button>
          } @else {
            <button type="button" class="num" (click)="digitar(t)">{{ t }}</button>
          }
        }
      </div>

      @if (auth.criando()) {
        <button type="button" class="sh-btn texto cancelar" (click)="cancelar()">Cancelar</button>
      }
    </div>
  `,
  styles: [`
    .tela {
      position: fixed; inset: 0; z-index: 9500; background: var(--sh-bg); color: var(--sh-on-surface);
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
      padding: calc(env(safe-area-inset-top, 0px) + 32px) 24px calc(32px + env(safe-area-inset-bottom, 0px));
    }
    .topo { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; margin-bottom: 8px; }
    .logo { width: 64px; height: 64px; border-radius: var(--sh-r-xl); background: var(--sh-brand); color: #fff;
      display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(47, 107, 255, 0.25); margin-bottom: 4px; }
    .logo svg { width: 64px; height: 64px; }
    .pontos { display: flex; gap: 18px; margin-top: 16px; }
    .pontos span { width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--sh-outline); transition: all 150ms ease-out; }
    .pontos span.cheio { background: var(--sh-primary); border-color: var(--sh-primary); }
    .pontos.erro span { border-color: var(--sh-critical); animation: tremer 0.3s; }
    @keyframes tremer { 25% { transform: translateX(-5px); } 75% { transform: translateX(5px); } }
    .aviso { color: var(--sh-critical); min-height: 18px; margin: 4px 0 12px; }
    .teclado { display: grid; grid-template-columns: repeat(3, 76px); gap: 16px 24px; justify-content: center; }
    .teclado button {
      width: 76px; height: 76px; border-radius: 50%; border: 1px solid var(--sh-card-border); cursor: pointer;
      background: var(--sh-card); color: var(--sh-on-surface); box-shadow: var(--sh-shadow);
      font: 600 28px/1 var(--sh-f-display); transition: background 150ms ease-out, transform 150ms ease-out;
    }
    .teclado button:active { background: var(--sh-primary); color: var(--sh-on-primary); transform: scale(0.96); }
    .teclado .tecla-acao { background: transparent; box-shadow: none; border-color: transparent; color: var(--sh-on-surface-var); }
    .teclado .tecla-acao .ms { font-size: 26px; }
    .cancelar { margin-top: 16px; }
  `],
})
export class BloqueioComponent {
  readonly auth = inject(AuthService);
  readonly posicoes = Array.from({ length: this.auth.tamanho }, (_, i) => i);
  readonly teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];

  private readonly fase = signal<Fase>(this.auth.criando() ? 'novo' : 'verificar');
  private primeiro = '';
  readonly digitos = signal<string>('');
  readonly erro = signal<string>('');

  readonly titulo = computed(() => {
    switch (this.fase()) {
      case 'novo': return 'Crie um PIN de 4 dígitos';
      case 'confirmar': return 'Repita o PIN';
      default: return 'Digite seu PIN';
    }
  });

  digitar(d: string): void {
    if (this.digitos().length >= this.auth.tamanho) return;
    this.erro.set('');
    this.digitos.update((v) => v + d);
    if (this.digitos().length === this.auth.tamanho) setTimeout(() => this.concluir(), 120);
  }

  apagar(): void {
    this.erro.set('');
    this.digitos.update((v) => v.slice(0, -1));
  }

  cancelar(): void {
    this.auth.cancelarCriacao();
  }

  private async concluir(): Promise<void> {
    const pin = this.digitos();
    if (this.fase() === 'verificar') {
      const ok = await this.auth.verificar(pin);
      if (!ok) this.falhar('PIN incorreto');
      return;
    }
    if (this.fase() === 'novo') {
      this.primeiro = pin;
      this.digitos.set('');
      this.fase.set('confirmar');
      return;
    }
    // confirmar
    if (pin !== this.primeiro) {
      this.fase.set('novo');
      this.primeiro = '';
      this.falhar('Os PINs não coincidem');
      return;
    }
    await this.auth.definirPin(pin);
  }

  private falhar(msg: string): void {
    this.erro.set(msg);
    this.digitos.set('');
  }
}
