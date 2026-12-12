import { Component, effect, inject, untracked, viewChild } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MarketStore } from './store';
import { GlobalStore } from './global-store';
import { ConfirmDialogComponent } from './confirm-dialog';

@Component({
  selector: 'app-root', standalone: true,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, ConfirmDialogComponent],
  template: `
    <a class="skip-link" href="#contenido">Saltar al contenido</a>
    @if (global.startup() !== 'ready') {
      <main id="contenido" class="startup-page"><section class="startup-card"><h1>Stable Funds</h1>
        @if (global.startup() === 'opening') { <p role="status">Abriendo su cartera…</p> }
        @else { <p class="notice danger" role="alert">{{ global.startupError() }}</p><button class="primary" (click)="initialize()">Reintentar</button> }
      </section></main>
    } @else {
      <div class="app-layout"><aside class="sidebar">
        <a class="brand" routerLink="/resumen"><span class="brand-mark" aria-hidden="true">sf</span><span>Stable Funds<small>SU CARTERA Y SUS PASOS</small></span></a>
        <nav class="desktop-nav" aria-label="Navegación principal">@for (item of navigation; track item.path) { <a [routerLink]="item.path" routerLinkActive="active" ariaCurrentWhenActive="page">{{ item.label }}</a> }</nav>
        <div class="sidebar-note">Sus datos, en su navegador.<p>No se envían órdenes. <a routerLink="/global/datos">Guarde una copia JSON.</a></p></div>
      </aside><div class="workspace">
        <header class="topbar"><a class="mobile-brand" routerLink="/resumen">Stable Funds</a><div class="portfolio-picker"><strong>Mi cartera</strong></div><a class="button-link" routerLink="/cartera">Ver saldos por fondo</a></header>
        <main id="contenido" class="main-content" tabindex="-1" [attr.aria-busy]="global.busy()">
          @if (global.notice()) { <p class="notice success" role="status">{{ global.notice() }}</p> }
          @if (global.mutationError()) { <div class="notice danger" role="alert"><p>{{ global.mutationError() }}</p><button class="secondary" (click)="global.reload()" [disabled]="global.busy()">Recargar cartera</button></div> }
          @if (market.review()) { <div class="notice warning" role="alert"><p>El proveedor ha revisado precios históricos. Su cartera se conserva; revise antes de reemplazar el mercado.</p><button class="secondary" (click)="reviewDialog().open()" [disabled]="market.busy() || global.busy()">Revisar actualización de mercado</button></div> }
          <router-outlet />
          <footer class="page-footer">Sólo registra lo que usted realiza. No conecta con su bróker.<a href="#contenido">Volver arriba ↑</a></footer>
        </main>
      </div></div>
      <nav class="bottom-nav" aria-label="Navegación móvil" [style.grid-template-columns]="'repeat(' + navigation.length + ',minmax(0,1fr))'">@for (item of navigation; track item.path) { <a [routerLink]="item.path" routerLinkActive="active" ariaCurrentWhenActive="page">{{ item.label }}</a> }</nav>
      <app-confirm-dialog #marketDialog title="¿Aceptar los precios revisados?" body="Sustituye el histórico de mercado y recalcula las señales. No borra sus fondos, aportaciones ni ejecuciones." confirmLabel="Aceptar revisión" [danger]="true" [busy]="market.busy()" (confirmed)="acceptMarketReview()" />
    }
  `,
})
export class AppComponent {
  readonly global = inject(GlobalStore);
  readonly market = inject(MarketStore);
  readonly reviewDialog = viewChild.required<ConfirmDialogComponent>('marketDialog');
  readonly navigation = [
    { path: '/resumen', label: 'Pasos' }, { path: '/cartera', label: 'Mi cartera' }, { path: '/senales', label: 'Señales' },
    { path: '/analisis', label: 'Análisis' }, { path: '/instrumentos', label: 'Instrumentos' },
    { path: '/proyecciones', label: 'Proyección' }, { path: '/global/datos', label: 'Datos' },
  ];
  private marketRevision = 0;
  constructor() {
    void this.initialize();
    effect(() => {
      const revision = this.market.revision();
      if (revision > this.marketRevision && !this.market.busy() && !this.global.busy() && this.global.startup() === 'ready') {
        this.marketRevision = revision;
        untracked(() => { void this.refreshMarket(); });
      }
    });
  }
  async initialize(): Promise<void> {
    await this.global.initialize();
    if (this.global.startup() === 'ready') await this.market.initialize();
  }
  private async refreshMarket(): Promise<void> { if (await this.global.reload()) await this.global.refreshCurrentPlan(); }
  async acceptMarketReview(): Promise<void> { if (await this.market.acceptReview()) this.reviewDialog().close(); }
}
