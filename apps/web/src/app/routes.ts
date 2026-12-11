import type { Routes } from '@angular/router';
import { GlobalAnalysisComponent } from './global-analysis';
import { GlobalOverviewComponent } from './global-overview';
import { GlobalInstrumentsComponent } from './global-instruments';
import { GlobalProjectionsComponent } from './global-projections';
import { GlobalDataComponent } from './global-data';
import { OverviewComponent } from './overview';
import { MovementsComponent } from './movements';
import { SignalsComponent } from './signals';
import { SettingsComponent } from './settings';
import { DataComponent } from './data';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'resumen' },
  { path: 'resumen', component: GlobalOverviewComponent, title: 'Plan global · Stable Funds' },
  { path: 'instrumentos', component: GlobalInstrumentsComponent, title: 'Instrumentos globales · Stable Funds' },
  { path: 'analisis', component: GlobalAnalysisComponent, title: 'Análisis global · Stable Funds' },
  { path: 'proyecciones', component: GlobalProjectionsComponent, title: 'Proyecciones globales · Stable Funds' },
  { path: 'global/datos', component: GlobalDataComponent, title: 'Copia global · Stable Funds' },
  { path: 'carteras', pathMatch: 'full', redirectTo: 'carteras/resumen' },
  { path: 'carteras/resumen', component: OverviewComponent, title: 'Resumen V3 · Stable Funds' },
  { path: 'carteras/movimientos', component: MovementsComponent, title: 'Movimientos V3 · Stable Funds' },
  { path: 'carteras/senales', component: SignalsComponent, title: 'Señales V3 · Stable Funds' },
  { path: 'carteras/rendimiento', loadComponent: () => import('./performance').then(module => module.PerformanceComponent), title: 'Rendimiento V3 · Stable Funds' },
  { path: 'carteras/ajustes', component: SettingsComponent, title: 'Ajustes V3 · Stable Funds' },
  { path: 'carteras/datos', component: DataComponent, title: 'Datos V3 · Stable Funds' },
  { path: 'movimientos', component: MovementsComponent, title: 'Movimientos V3 · Stable Funds' },
  { path: 'senales', component: SignalsComponent, title: 'Señales V3 · Stable Funds' },
  { path: 'rendimiento', loadComponent: () => import('./performance').then(module => module.PerformanceComponent), title: 'Rendimiento V3 · Stable Funds' },
  { path: 'ajustes', component: SettingsComponent, title: 'Ajustes V3 · Stable Funds' },
  { path: 'datos', component: DataComponent, title: 'Datos V3 · Stable Funds' },
  { path: '**', redirectTo: 'resumen' },
];
