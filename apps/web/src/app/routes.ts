import type { Routes } from '@angular/router';
import { GlobalAnalysisComponent } from './global-analysis';
import { GlobalOverviewComponent } from './global-overview';
import { GlobalInstrumentsComponent } from './global-instruments';
import { GlobalProjectionsComponent } from './global-projections';
import { GlobalDataComponent } from './global-data';
import { GlobalHoldingsComponent } from './global-holdings';
import { GlobalSignalsComponent } from './global-signals';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'resumen' },
  { path: 'resumen', component: GlobalOverviewComponent, title: 'Mis pasos · Stable Funds' },
  { path: 'cartera', component: GlobalHoldingsComponent, title: 'Mi cartera · Stable Funds' },
  { path: 'senales', component: GlobalSignalsComponent, title: 'Señales · Stable Funds' },
  { path: 'instrumentos', component: GlobalInstrumentsComponent, title: 'Instrumentos · Stable Funds' },
  { path: 'analisis', component: GlobalAnalysisComponent, title: 'Análisis · Stable Funds' },
  { path: 'proyecciones', component: GlobalProjectionsComponent, title: 'Proyecciones · Stable Funds' },
  { path: 'global/datos', component: GlobalDataComponent, title: 'Datos y copias · Stable Funds' },
  { path: '**', redirectTo: 'resumen' },
];
