import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { TabsPage } from './tabs/tabs.page';
import { SafeHomeService } from './services/safehome.service';

/** As abas só abrem com login (ou no modo demonstração). */
const exigeEntrada: CanActivateFn = () => {
  const safehome = inject(SafeHomeService);
  return safehome.podeEntrar() ? true : inject(Router).parseUrl('/entrar');
};

export const routes: Routes = [
  { path: 'entrar', loadComponent: () => import('./pages/entrar.page').then((m) => m.EntrarPage) },
  { path: 'buscar', canActivate: [exigeEntrada], loadComponent: () => import('./pages/buscar.page').then((m) => m.BuscarPage) },
  {
    path: 'tabs',
    component: TabsPage,
    canActivate: [exigeEntrada],
    children: [
      { path: 'inicio', loadComponent: () => import('./pages/inicio.page').then((m) => m.InicioPage) },
      { path: 'historico', loadComponent: () => import('./pages/historico.page').then((m) => m.HistoricoPage) },
      { path: 'alertas', loadComponent: () => import('./pages/alertas.page').then((m) => m.AlertasPage) },
      { path: 'dispositivo', loadComponent: () => import('./pages/dispositivo.page').then((m) => m.DispositivoPage) },
      { path: '', redirectTo: 'inicio', pathMatch: 'full' },
    ],
  },
  { path: '', redirectTo: 'tabs/inicio', pathMatch: 'full' },
  { path: '**', redirectTo: 'tabs/inicio' },
];
