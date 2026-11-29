import { Injectable, computed, signal } from '@angular/core';
import { Sessao, Usuario } from '../models/safehome.models';

const CHAVE = 'safehome.sessao';

function lerSessao(): Sessao | null {
  try {
    const s = JSON.parse(localStorage.getItem(CHAVE) ?? 'null') as Sessao | null;
    if (!s?.token || (s.expira_em && Date.parse(s.expira_em) < Date.now())) return null;
    return s;
  } catch { return null; }
}

/** Sessão de login da conta SafeHome (token guardado só neste aparelho). */
@Injectable({ providedIn: 'root' })
export class SessaoService {
  private readonly sessao = signal<Sessao | null>(lerSessao());
  readonly logado = computed(() => this.sessao() !== null);
  readonly usuario = computed<Usuario | null>(() => this.sessao()?.usuario ?? null);
  readonly token = computed(() => this.sessao()?.token ?? null);

  salvar(s: Sessao): void {
    this.sessao.set(s);
    try { localStorage.setItem(CHAVE, JSON.stringify(s)); } catch { /* sem armazenamento: só nesta aba */ }
  }

  limpar(): void {
    this.sessao.set(null);
    try { localStorage.removeItem(CHAVE); } catch { /* ignora */ }
  }
}
