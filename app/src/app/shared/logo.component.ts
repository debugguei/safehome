import { Component } from '@angular/core';

/** Logo do SafeHome: casinha com fechadura, num quadrado azul da marca. */
@Component({
  selector: 'app-logo',
  standalone: true,
  template: `
    <div class="sh-logo" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path d="M3 10.5L12 3L21 10.5V20C21 20.5523 20.5523 21 20 21H4C3.44772 21 3 20.5523 3 20V10.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
        <rect x="9" y="13" width="6" height="5" rx="1" fill="currentColor"/>
        <path d="M10.5 13V11.5C10.5 10.6716 11.1716 10 12 10C12.8284 10 13.5 10.6716 13.5 11.5V13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      </svg>
    </div>
  `,
})
export class LogoComponent {}
