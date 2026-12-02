import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ActionSheetController, AlertController, IonContent, IonToggle, ToastController, ToggleCustomEvent } from '@ionic/angular/standalone';
import { UsuarioAdmin, qualidadeSinal } from '../models/safehome.models';
import { SafeHomeService, ehApp } from '../services/safehome.service';
import { SessaoService } from '../core/sessao.service';
import { Tema, ThemeService } from '../core/theme.service';
import { AuthService } from '../core/auth.service';
import { TopoComponent } from '../shared/topo.component';

@Component({
  selector: 'app-dispositivo',
  standalone: true,
  imports: [IonContent, IonToggle, TopoComponent],
  template: `
    <ion-content>
      <div class="sh-pagina">
        <app-topo></app-topo>
        <h1 class="t-hl">Dispositivo</h1>

        <div class="sh-mural">
        <!-- Conexão -->
        <section class="sh-card" aria-label="Conexão">
          <div class="sh-entre">
            <h2 class="t-title">Conexão</h2>
            <span [class]="'sh-badge t-label-sm est-' + (conectado() ? 'NORMAL' : 'SEM_CONEXAO')">
              <span class="sh-ponto sm"></span>{{ textoConexao() }}
            </span>
          </div>

          @if (rede(); as r) {
            <div class="sh-linha-flex g12">
              <div class="sh-icone-caixa est-TESTE"><span class="ms">{{ r.icone }}</span></div>
              <div class="sh-coluna-sm">
                <span class="t-title">Rede: {{ r.nome }}</span>
                <span class="t-label-sm var">{{ r.sinal }} · informado pelo ESP32</span>
              </div>
            </div>
          }

          <label class="sh-campo">
            <span>Endereço do servidor</span>
            <input class="sh-input mono" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false"
                   placeholder="https://safehome.squareweb.app" [value]="rascunho()" (input)="mudarRascunho($event)">
          </label>
          @if (erroForm(); as m) { <div class="sh-erro"><span class="ms">error</span>{{ m }}</div> }
          <div class="sh-par">
            <button type="button" class="sh-btn contorno" [disabled]="testando()" (click)="testar()">
              {{ testando() ? 'Testando…' : 'Testar conexão' }}
            </button>
            <button type="button" class="sh-btn" (click)="salvar()">Salvar</button>
          </div>
          <button type="button" class="sh-btn tonal" (click)="router.navigateByUrl('/buscar')">
            <span class="ms">bluetooth_searching</span>Conectar dispositivo ao Wi-Fi
          </button>
        </section>

        <!-- Sensores -->
        <section class="sh-card" aria-label="Sensores">
          <h2 class="t-title">Sensores</h2>
          @for (d of safehome.dispositivos(); track d.device_id; let ultimo = $last) {
            <div class="sh-item">
              <div class="sh-coluna-sm min0">
                <div class="sh-linha-flex">
                  <span class="t-title elip">{{ d.nome }}</span>
                  <span [class]="'sh-badge sm t-label-sm est-' + (d.conectado ? 'NORMAL' : 'SEM_CONEXAO')">{{ d.conectado ? 'Online' : 'Offline' }}</span>
                </div>
                <span class="t-mono var">{{ d.device_id }}{{ d.rede ? ' · ' + d.rede : '' }}</span>
              </div>
              <button type="button" class="sh-btn-icone" (click)="renomear(d.device_id, d.nome)" [disabled]="safehome.modoDemo()">
                <span class="ms">edit</span><span class="t-label">Renomear</span>
              </button>
            </div>
            @if (!ultimo) { <div class="sh-divisor"></div> }
          } @empty {
            <p class="t-body var">Nenhum sensor enviou leituras ainda. Configure o Wi-Fi do ESP32 segurando o botão de teste por 5 segundos.</p>
          }
        </section>

        <!-- Aparência -->
        <section class="sh-card" aria-label="Aparência">
          <h2 class="t-title">Aparência</h2>
          <div class="sh-seg" role="group" aria-label="Tema do aplicativo">
            @for (t of temas; track t.id) {
              <button type="button" [class.ativo]="tema.tema() === t.id" [attr.aria-pressed]="tema.tema() === t.id" (click)="tema.definir(t.id)">{{ t.rotulo }}</button>
            }
          </div>
        </section>

        <!-- Conta, segurança, notificações, demonstração -->
        <section class="sh-card" aria-label="Preferências">
          <h2 class="t-title">Conta</h2>
          @if (sessao.usuario(); as u) {
            <div class="sh-item">
              <div class="sh-linha-flex g12 min0">
                <div class="avatar">{{ iniciais() }}</div>
                <div class="sh-coluna-sm min0">
                  <span class="t-title elip">{{ u.nome }}</span>
                  <span class="t-label-sm var elip">{{ u.email }}</span>
                </div>
              </div>
            </div>
            <button type="button" class="sh-item clicavel" (click)="trocarSenha()">
              <span class="t-body">Trocar senha</span><span class="ms var">chevron_right</span>
            </button>
            <button type="button" class="sh-item clicavel sair" (click)="sair()">
              <span class="t-body">Sair da conta</span><span class="ms">logout</span>
            </button>
          } @else {
            <button type="button" class="sh-item clicavel" (click)="router.navigateByUrl('/entrar')">
              <span class="t-body">Entrar ou criar conta</span><span class="ms var">chevron_right</span>
            </button>
          }

          <div class="sh-divisor"></div>
          <h2 class="t-title">Segurança</h2>
          <div class="sh-item">
            <div class="sh-coluna-sm">
              <span class="t-body">Exigir PIN ao abrir</span>
              <span class="t-label-sm var">O PIN fica guardado só neste aparelho.</span>
            </div>
            <ion-toggle mode="ios" [checked]="auth.temPin()" (ionChange)="alternarPin($event)" aria-label="Exigir PIN ao abrir"></ion-toggle>
          </div>
          @if (auth.temPin()) {
            <button type="button" class="sh-item clicavel" (click)="auth.iniciarCriacao()">
              <span class="t-body">Trocar PIN</span><span class="ms var">chevron_right</span>
            </button>
          }

          <div class="sh-divisor"></div>
          <h2 class="t-title">Notificações</h2>
          <div class="sh-item">
            <span class="t-body">Avisar quando um sensor ficar crítico</span>
            <ion-toggle mode="ios" [checked]="safehome.notificar()" (ionChange)="alternarNotif($event)" aria-label="Notificações"></ion-toggle>
          </div>

          <div class="sh-divisor"></div>
          <div class="sh-item">
            <div class="sh-coluna-sm">
              <span class="t-title">Modo demonstração</span>
              <span class="t-label-sm var">Simula dados no app, nada é enviado ao servidor.</span>
            </div>
            <ion-toggle mode="ios" [checked]="safehome.modoDemo()" (ionChange)="alternarDemo($event)" aria-label="Modo demonstração"></ion-toggle>
          </div>
        </section>

        <!-- Administração: só aparece para contas de administrador -->
        @if (ehAdmin()) {
          <section class="sh-card" aria-label="Administração">
            <div class="sh-entre">
              <h2 class="t-title">Administração</h2>
              <span class="sh-badge t-label-sm est-TESTE"><span class="ms icone-pequeno">shield_person</span>Admin</span>
            </div>
            <p class="t-label-sm var">Contas com acesso a este SafeHome. Toque numa conta para redefinir a senha, mudar a permissão ou remover.</p>
            @if (erroAdmin(); as m) { <div class="sh-erro"><span class="ms">error</span>{{ m }}</div> }
            @for (u of usuarios(); track u.id; let ultimo = $last) {
              <button type="button" class="sh-item clicavel" (click)="acoesUsuario(u)">
                <div class="sh-linha-flex g12 min0">
                  <div class="avatar pequeno">{{ iniciaisDe(u.nome) }}</div>
                  <div class="sh-coluna-sm min0">
                    <span class="t-body elip">{{ u.nome }}@if (u.id === sessao.usuario()?.id) { <span class="var"> (você)</span> }</span>
                    <span class="t-label-sm var elip">{{ u.email }}</span>
                  </div>
                </div>
                @if (u.admin) { <span class="sh-badge sm t-label-sm est-TESTE">Admin</span> } @else { <span class="ms var">more_vert</span> }
              </button>
              @if (!ultimo) { <div class="sh-divisor"></div> }
            } @empty {
              <p class="t-body var">{{ carregandoAdmin() ? 'Carregando contas…' : 'Nenhuma conta.' }}</p>
            }
            <button type="button" class="sh-btn contorno" (click)="carregarUsuarios()"><span class="ms">refresh</span>Atualizar lista</button>
          </section>
        }
        </div>

        <p class="t-label-sm var rodape num">
          SafeHome {{ safehome.saude()?.versao ?? '' }}{{ safehome.saude()?.armazenamento?.tipo === 'postgres' ? ' · banco PostgreSQL' : '' }}
        </p>
      </div>
    </ion-content>
  `,
  styles: [`
    .g12 { gap: 12px; }
    .min0 { min-width: 0; }
    .elip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .avatar { width: 40px; height: 40px; border-radius: 50%; background: var(--sh-secondary-c); color: var(--sh-on-secondary-c);
      display: flex; align-items: center; justify-content: center; font: 600 15px var(--sh-f-display); flex-shrink: 0; }
    .sair { color: var(--sh-critical); }
    .avatar.pequeno { width: 34px; height: 34px; font-size: 13px; }
    .icone-pequeno { font-size: 14px; }
    .rodape { text-align: center; }
    .sh-card > h2.t-title { margin-top: 4px; }
  `],
})
export class DispositivoPage {
  readonly safehome = inject(SafeHomeService);
  readonly sessao = inject(SessaoService);
  readonly tema = inject(ThemeService);
  readonly auth = inject(AuthService);
  readonly router = inject(Router);
  private readonly toast = inject(ToastController);
  private readonly alerta = inject(AlertController);
  private readonly acoes = inject(ActionSheetController);

  readonly ehAdmin = computed(() => Boolean(this.sessao.usuario()?.admin) && !this.safehome.modoDemo());
  readonly usuarios = signal<UsuarioAdmin[]>([]);
  readonly carregandoAdmin = signal(false);
  readonly erroAdmin = signal<string | null>(null);

  readonly temas: { id: Tema; rotulo: string }[] = [
    { id: 'system', rotulo: 'Sistema' }, { id: 'light', rotulo: 'Claro' }, { id: 'dark', rotulo: 'Escuro' },
  ];
  readonly rascunho = signal<string>(this.safehome.url());
  readonly erroForm = signal<string | null>(null);
  readonly testando = signal(false);

  readonly conectado = computed(() => !this.safehome.erro() && this.safehome.saude() !== null);
  readonly textoConexao = computed(() => {
    if (this.safehome.modoDemo()) return 'Demonstração';
    const v = this.safehome.saude()?.versao;
    return this.conectado() ? `Conectado${v ? ', versão ' + v : ''}` : 'Sem conexão';
  });
  readonly rede = computed(() => {
    const d = this.safehome.dispositivoAtual();
    if (!d?.rede) return null;
    const q = qualidadeSinal(d.rssi);
    return { nome: d.rede, sinal: q.rotulo, icone: q.icone };
  });
  readonly iniciais = computed(() => {
    const n = this.sessao.usuario()?.nome ?? '';
    return n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
  });

  constructor() {
    effect(() => { if (this.ehAdmin()) void this.carregarUsuarios(); }, { allowSignalWrites: true });
  }

  iniciaisDe(nome: string): string {
    return nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
  }

  async carregarUsuarios(): Promise<void> {
    this.carregandoAdmin.set(true); this.erroAdmin.set(null);
    try { this.usuarios.set(await this.safehome.listarUsuarios()); }
    catch (err) { this.erroAdmin.set(err instanceof Error ? err.message : 'Não foi possível carregar as contas.'); }
    finally { this.carregandoAdmin.set(false); }
  }

  async acoesUsuario(u: UsuarioAdmin): Promise<void> {
    const eu = u.id === this.sessao.usuario()?.id;
    if (eu) { await this.mostrar('Esta é a sua conta. Para trocar a sua senha, use "Trocar senha" em Conta.', 'success'); return; }
    const folha = await this.acoes.create({
      header: u.nome,
      subHeader: u.email,
      buttons: [
        { text: 'Redefinir senha', icon: undefined, handler: () => { void this.redefinirSenhaDe(u); } },
        { text: u.admin ? 'Tirar acesso de administrador' : 'Tornar administrador', handler: () => { void this.alternarAdmin(u); } },
        { text: 'Remover conta', role: 'destructive', handler: () => { void this.removerConta(u); } },
        { text: 'Cancelar', role: 'cancel' },
      ],
    });
    await folha.present();
  }

  private async redefinirSenhaDe(u: UsuarioAdmin): Promise<void> {
    const conf = await this.alerta.create({
      header: 'Redefinir senha?',
      message: `${u.nome} vai sair de todos os aparelhos e precisará entrar com uma senha temporária.`,
      buttons: [{ text: 'Cancelar', role: 'cancel' }, { text: 'Redefinir', role: 'confirm' }],
    });
    await conf.present();
    if ((await conf.onDidDismiss()).role !== 'confirm') return;
    try {
      const senha = await this.safehome.redefinirSenhaDe(u.id);
      const al = await this.alerta.create({
        header: 'Senha temporária',
        subHeader: u.email,
        message: `Passe esta senha para ${u.nome} e peça para trocar depois de entrar: ${senha}`,
        inputs: [{ name: 'senha', type: 'text', value: senha, attributes: { readonly: true } }],
        buttons: [{ text: 'Copiar', handler: () => { void navigator.clipboard?.writeText(senha); return false; } }, { text: 'Fechar', role: 'cancel' }],
      });
      await al.present();
    } catch (err) { await this.mostrar(err instanceof Error ? err.message : 'Falha ao redefinir', 'danger'); }
  }

  private async alternarAdmin(u: UsuarioAdmin): Promise<void> {
    try {
      await this.safehome.definirAdminDe(u.id, !u.admin);
      await this.mostrar(u.admin ? `${u.nome} não é mais administrador.` : `${u.nome} agora é administrador.`, 'success');
      await this.carregarUsuarios();
    } catch (err) { await this.mostrar(err instanceof Error ? err.message : 'Falha ao alterar', 'danger'); }
  }

  private async removerConta(u: UsuarioAdmin): Promise<void> {
    const conf = await this.alerta.create({
      header: 'Remover conta?',
      message: `A conta de ${u.nome} (${u.email}) será apagada e não poderá ser recuperada. Os sensores e o histórico continuam.`,
      buttons: [{ text: 'Cancelar', role: 'cancel' }, { text: 'Remover', role: 'destructive' }],
    });
    await conf.present();
    if ((await conf.onDidDismiss()).role !== 'destructive') return;
    try { await this.safehome.removerUsuario(u.id); await this.mostrar('Conta removida.', 'success'); await this.carregarUsuarios(); }
    catch (err) { await this.mostrar(err instanceof Error ? err.message : 'Falha ao remover', 'danger'); }
  }

  mudarRascunho(e: Event): void { this.rascunho.set((e.target as HTMLInputElement).value); this.erroForm.set(null); }

  salvar(): void {
    const erro = this.safehome.salvarUrl(this.rascunho());
    this.erroForm.set(erro);
    if (!erro) void this.mostrar('Endereço salvo.', 'success');
  }

  async testar(): Promise<void> {
    this.erroForm.set(null); this.testando.set(true);
    try {
      const versao = await this.safehome.testarConexao(this.rascunho());
      await this.mostrar(`Servidor respondeu. Versão ${versao}.`, 'success');
    } catch (err) {
      this.erroForm.set(err instanceof Error ? err.message : 'Falha desconhecida');
    } finally { this.testando.set(false); }
  }

  alternarPin(e: ToggleCustomEvent): void {
    if (e.detail.checked) this.auth.iniciarCriacao();
    else this.auth.remover();
  }

  alternarDemo(e: ToggleCustomEvent): void {
    this.safehome.definirDemo(e.detail.checked);
    if (!e.detail.checked && !this.sessao.logado()) void this.router.navigateByUrl('/entrar', { replaceUrl: true });
  }

  async alternarNotif(e: ToggleCustomEvent): Promise<void> {
    if (!e.detail.checked) { this.safehome.desativarNotificacoes(); return; }
    const ok = await this.safehome.ativarNotificacoes();
    if (!ok) {
      const motivo = ehApp()
        ? 'Permissão negada. Ative em Configurações do Android > Apps > SafeHome > Notificações.'
        : !window.isSecureContext || !('Notification' in window)
          ? 'Notificações só funcionam com HTTPS (ou em localhost). Pelo IP da rede o navegador bloqueia.'
          : 'Permissão de notificação negada no navegador.';
      await this.mostrar(motivo, 'danger');
      e.target.checked = false;
    }
  }

  async renomear(id: string, atual: string): Promise<void> {
    const al = await this.alerta.create({
      header: 'Renomear sensor',
      inputs: [{ name: 'nome', type: 'text', value: atual, attributes: { maxlength: 40 } }],
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Salvar', handler: async (d) => {
            const nome = (d.nome ?? '').trim();
            if (!nome) return;
            try { await this.safehome.renomear(id, nome); await this.mostrar('Nome salvo.', 'success'); }
            catch (err) { await this.mostrar(err instanceof Error ? err.message : 'Falha ao renomear', 'danger'); }
          } },
      ],
    });
    await al.present();
  }

  async trocarSenha(): Promise<void> {
    const al = await this.alerta.create({
      header: 'Trocar senha',
      inputs: [
        { name: 'atual', type: 'password', placeholder: 'Senha atual' },
        { name: 'nova', type: 'password', placeholder: 'Nova senha (mín. 8)', attributes: { minlength: 8 } },
      ],
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Trocar', handler: async (d) => {
            try { await this.safehome.trocarSenha(d.atual ?? '', d.nova ?? ''); await this.mostrar('Senha trocada. Outros aparelhos foram desconectados.', 'success'); }
            catch (err) { await this.mostrar(err instanceof Error ? err.message : 'Falha ao trocar a senha', 'danger'); }
          } },
      ],
    });
    await al.present();
  }

  async sair(): Promise<void> {
    const al = await this.alerta.create({
      header: 'Sair da conta?',
      message: 'O alarme do ESP32 continua funcionando. Você só deixa de ver os dados neste aparelho.',
      buttons: [{ text: 'Cancelar', role: 'cancel' }, { text: 'Sair', role: 'destructive', handler: () => { void this.safehome.sair(); } }],
    });
    await al.present();
  }

  private async mostrar(message: string, color: 'success' | 'danger'): Promise<void> {
    const t = await this.toast.create({ message, duration: 2600, color, position: 'top' });
    await t.present();
  }
}
