import { Component } from '@angular/core';

/** Logo do SafeHome: casa com ondas de detecção, num quadrado azul da marca. */
@Component({
  selector: 'app-logo',
  standalone: true,
  template: `
    <div class="sh-logo" aria-hidden="true">
      <svg viewBox="0 0 64 64" fill="none">
        <path d="M14 30L32 15L50 30V48A3 3 0 0 1 47 51H17A3 3 0 0 1 14 48Z" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round"/>
        <path d="M24.22 35.22A11 11 0 0 1 39.78 35.22" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M27.76 38.76A6 6 0 0 1 36.24 38.76" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
        <circle cx="32" cy="43" r="2.7" fill="currentColor"/>
      </svg>
    </div>
  `,
})
export class LogoComponent {}
