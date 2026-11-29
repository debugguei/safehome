import { Component } from '@angular/core';
import { IonLabel, IonTabBar, IonTabButton, IonTabs } from '@ionic/angular/standalone';

@Component({
  selector: 'app-tabs',
  standalone: true,
  imports: [IonTabs, IonTabBar, IonTabButton, IonLabel],
  template: `
    <ion-tabs>
      <ion-tab-bar slot="bottom" aria-label="Navegação principal">
        <ion-tab-button tab="inicio">
          <span class="ms" aria-hidden="true">home</span>
          <ion-label>Início</ion-label>
        </ion-tab-button>
        <ion-tab-button tab="historico">
          <span class="ms" aria-hidden="true">history</span>
          <ion-label>Histórico</ion-label>
        </ion-tab-button>
        <ion-tab-button tab="alertas">
          <span class="ms" aria-hidden="true">notifications</span>
          <ion-label>Alertas</ion-label>
        </ion-tab-button>
        <ion-tab-button tab="dispositivo">
          <span class="ms" aria-hidden="true">memory</span>
          <ion-label>Dispositivo</ion-label>
        </ion-tab-button>
      </ion-tab-bar>
    </ion-tabs>
  `,
})
export class TabsPage {}
