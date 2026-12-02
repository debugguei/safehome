import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { ModoCadastro } from '../models/safehome.models';
import { SafeHomeService, validarUrl } from '../services/safehome.service';
import { SessaoService } from '../core/sessao.service';

type Aba = 'entrar' | 'criar';

@Component({
  selector: 'app-entrar',
  standalone: true,
  imports: [IonContent],
  template: `
    <ion-content>
      <div class="sh-pagina tela">
        <header class="marca">
          <div class="logo-grande" aria-hidden="true">
            <svg viewBox="0 0 64 64" fill="none">
        <path d="M14 30L32 15L50 30V48A3 3 0 0 1 47 51H17A3 3 0 0 1 14 48Z" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round"/>
        <path d="M24.22 35.22A11 11 0 0 1 39.78 35.22" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M27.76 38.76A6 6 0 0 1 36.24 38.76" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
        <circle cx="32" cy="43" r="2.7" fill="currentColor"/>
      </svg>
          </div>
          <div class="sh-coluna-sm">
            <h1 class="t-hl">SafeHome</h1>
            <p class="t-body var">Monitoramento residencial de gás e fumaça</p>
          </div>
        </header>

        <main class="sh-card cartao">
          <div class="sh-seg" role="tablist" aria-label="Modo de acesso">
            <button type="button" role="tab" [class.ativo]="aba() === 'entrar'" [attr.aria-selected]="aba() === 'entrar'" (click)="trocar('entrar')">Entrar</button>
            <button type="button" role="tab" [class.ativo]="aba() === 'criar'" [attr.aria-selected]="aba() === 'criar'" (click)="trocar('criar')">Criar conta</button>
          </div>

          <!-- Servidor: só aparece se o app não souber o endereço (ou se pedirem para trocar) -->
          @if (editarServidor()) {
            <label class="sh-campo">
              <span>Endereço do servidor</span>
              <input class="sh-input mono" inputmode="url" autocapitalize="off" autocomplete="url" spellcheck="false"
                     placeholder="https://safehome.discloud.dev" [value]="servidor()" (input)="servidor.set(valor($event))"
                     (change)="carregarConfig()">
            </label>
          }

          <form class="sh-coluna" (submit)="enviar($event)" novalidate>
            @if (aba() === 'criar') {
              @if (modo() === 'fechado') {
                <div class="sh-erro aviso"><span class="ms">lock</span>
                  O cadastro está fechado neste servidor. Peça um código de convite para quem administra o SafeHome.</div>
              }
              <label class="sh-campo">
                <span>Nome completo</span>
                <input class="sh-input" autocomplete="name" placeholder="Mariana Silva" maxlength="60" [value]="nome()" (input)="nome.set(valor($event))">
              </label>
            }
            <label class="sh-campo">
              <span>E-mail</span>
              <input class="sh-input" type="email" inputmode="email" autocomplete="email" autocapitalize="off" placeholder="voce@casa.com.br"
                     [value]="email()" (input)="email.set(valor($event))">
            </label>
            <label class="sh-campo">
              <span>Senha</span>
              <div class="sh-input-wrap">
                <input class="sh-input" [type]="verSenha() ? 'text' : 'password'" maxlength="128"
                       [attr.autocomplete]="aba() === 'entrar' ? 'current-password' : 'new-password'"
                       [placeholder]="aba() === 'criar' ? 'Mínimo de 8 caracteres' : ''" [value]="senha()" (input)="senha.set(valor($event))">
                <button type="button" class="olho" (click)="verSenha.set(!verSenha())" aria-label="Mostrar ou ocultar senha">
                  <span class="ms">{{ verSenha() ? 'visibility_off' : 'visibility' }}</span>
                </button>
              </div>
            </label>
            @if (aba() === 'criar' && modo() !== 'aberto') {
              <label class="sh-campo">
                <span>Código de convite</span>
                <input class="sh-input mono" autocapitalize="off" autocomplete="off" [value]="convite()" (input)="convite.set(valor($event))">
              </label>
            }
            @if (aba() === 'criar' && modo() === 'aberto') {
              <p class="t-label-sm var">Esta é a primeira conta deste servidor. Depois dela, novos cadastros precisam de convite.</p>
            }

            @if (erro(); as m) { <div class="sh-erro" role="alert"><span class="ms">error</span>{{ m }}</div> }

            <button type="submit" class="sh-btn grande" [disabled]="enviando()">
              {{ enviando() ? 'Aguarde…' : aba() === 'entrar' ? 'Entrar' : 'Criar conta' }}
            </button>
          </form>
        </main>

        <footer class="rodape">
          <button type="button" class="sh-btn texto" (click)="demo()"><span class="ms">science</span>Explorar no modo demonstração</button>
          @if (!editarServidor()) {
            <button type="button" class="outro-servidor t-label-sm" (click)="editarServidor.set(true)">Usar outro servidor</button>
          }
        </footer>
      </div>
    </ion-content>
  `,
  styles: [`
    .tela { min-height: 100%; justify-content: space-between; padding-top: calc(env(safe-area-inset-top, 0px) + 32px); gap: 24px; }
    .marca { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; padding-top: 16px; }
    .logo-grande { width: 64px; height: 64px; border-radius: var(--sh-r-xl); background: var(--sh-brand); color: #fff;
      display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(47, 107, 255, 0.25); }
    .logo-grande svg { width: 64px; height: 64px; }
    .cartao { gap: 16px; }
    .outro-servidor { background: none; border: 0; color: var(--sh-on-surface-var); text-decoration: underline; cursor: pointer; padding: 4px; }
    .aviso { background: var(--sh-warning-c); color: var(--sh-on-warning-c); }
    .rodape { display: flex; flex-direction: column; align-items: center; gap: 4px; }
  `],
})
export class EntrarPage implements OnInit {
  private readonly safehome = inject(SafeHomeService);
  private readonly sessao = inject(SessaoService);
  private readonly router = inject(Router);

  readonly aba = signal<Aba>('entrar');
  readonly servidor = signal(this.safehome.url());
  readonly editarServidor = signal(!this.safehome.url());
  readonly modo = signal<ModoCadastro>('fechado');
  readonly nome = signal('');
  readonly email = signal('');
  readonly senha = signal('');
  readonly convite = signal('');
  readonly verSenha = signal(false);
  readonly enviando = signal(false);
  readonly erro = signal<string | null>(null);

  ngOnInit(): void {
    if (this.sessao.logado()) { void this.router.navigateByUrl('/tabs/inicio', { replaceUrl: true }); return; }
    void this.carregarConfig();
  }

  valor(e: Event): string { return (e.target as HTMLInputElement).value; }

  trocar(aba: Aba): void { this.aba.set(aba); this.erro.set(null); }

  /** Descobre se o servidor aceita cadastro livre, com convite ou fechado. */
  async carregarConfig(): Promise<void> {
    if (validarUrl(this.servidor())) return;
    try {
      const c = await this.safehome.configConta(this.servidor());
      this.modo.set(c.cadastro);
      if (c.cadastro === 'aberto') this.aba.set('criar');
    } catch { /* o erro aparece ao tentar entrar */ }
  }

  async enviar(e: Event): Promise<void> {
    e.preventDefault();
    this.erro.set(null);
    const erroUrl = validarUrl(this.servidor());
    if (erroUrl) { this.editarServidor.set(true); this.erro.set(erroUrl); return; }
    const email = this.email().trim();
    if (!email || !this.senha()) { this.erro.set('Informe e-mail e senha.'); return; }
    if (this.aba() === 'criar') {
      if (!this.nome().trim()) { this.erro.set('Informe seu nome.'); return; }
      if (this.senha().length < 8) { this.erro.set('A senha precisa ter pelo menos 8 caracteres.'); return; }
    }
    this.enviando.set(true);
    try {
      if (this.aba() === 'entrar') await this.safehome.entrar(this.servidor(), email, this.senha());
      else await this.safehome.registrar(this.servidor(), { nome: this.nome().trim(), email, senha: this.senha(), convite: this.convite().trim() || undefined });
      this.senha.set('');
      await this.router.navigateByUrl('/tabs/inicio', { replaceUrl: true });
    } catch (err) {
      this.erro.set(err instanceof Error ? err.message : 'Não foi possível entrar.');
    } finally {
      this.enviando.set(false);
    }
  }

  demo(): void {
    this.safehome.definirDemo(true);
    void this.router.navigateByUrl('/tabs/inicio', { replaceUrl: true });
  }
}
