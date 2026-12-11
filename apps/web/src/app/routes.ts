import type { Routes } from '@angular/router';
import { OverviewComponent } from './overview';
import { MovementsComponent } from './movements';
import { SignalsComponent } from './signals';
import { SettingsComponent } from './settings';
import { DataComponent } from './data';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'resumen' },
  { path: 'resumen', component: OverviewComponent, title: 'Resumen · Stable Funds' },
  { path: 'movimientos', component: MovementsComponent, title: 'Movimientos · Stable Funds' },
  { path: 'senales', component: SignalsComponent, title: 'Señales · Stable Funds' },
  { path: 'rendimiento', loadComponent: () => import('./performance').then(module => module.PerformanceComponent), title: 'Rendimiento · Stable Funds' },
  { path: 'ajustes', component: SettingsComponent, title: 'Ajustes · Stable Funds' },
  { path: 'datos', component: DataComponent, title: 'Datos y copias · Stable Funds' },
  { path: '**', redirectTo: 'resumen' },
];
