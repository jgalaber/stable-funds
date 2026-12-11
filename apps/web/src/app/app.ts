import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { PortfolioStore, type Problem } from './store';
import { GlobalStore } from './global-store';
import { DayPipe } from './format';
import { ResourceStateComponent } from './resource-state';
import { PortfolioCreateComponent } from './portfolio-create';
import { ConfirmDialogComponent } from './confirm-dialog';

@Component({
  selector: 'app-root', standalone: true,
  imports: [FormsModule, RouterLink, RouterLinkActive, RouterOutlet, DayPipe, ResourceStateComponent, PortfolioCreateComponent, ConfirmDialogComponent],
  template: `
    <a class="skip-link" href="#contenido">Saltar al contenido</a>
    @if (global.startup() !== 'ready') {
      <main id="contenido" class="startup-page" [attr.aria-busy]="global.startup() === 'opening'">
        <section class="startup-card">
          <div class="brand"><span class="brand-mark" aria-hidden="true">sf</span><span>Stable Funds</span></div>
          @if (global.startup() === 'opening') { <p class="loading" role="status"><span class="loading-dot" aria-hidden="true"></span>Abriendo los datos de este navegador…</p> }
          @else {
            <h1>No se puede abrir el almacenamiento local</h1>
            <p class="notice danger" role="alert">{{ global.startupError() }}</p>
            <p>La aplicación necesita IndexedDB. Compruebe los permisos de almacenamiento del navegador. En modo privado puede no estar disponible. No se usará una copia temporal que pueda perder sus registros.</p>
            <button type="button" class="primary" (click)="initialize()">Reintentar apertura</button>
          }
        </section>
      </main>
    } @else {
      <div class="app-layout">
        <aside class="sidebar">
          <a class="brand" routerLink="/resumen"><span class="brand-mark" aria-hidden="true">sf</span><span>Stable Funds<small>CUADERNO DE INVERSIÓN LOCAL</small></span></a>
          <nav aria-label="Navegación principal" class="desktop-nav">
            @for (item of navigation(); track item.path) { <a [routerLink]="item.path" routerLinkActive="active" ariaCurrentWhenActive="page"><span class="nav-symbol" aria-hidden="true">{{ item.icon }}</span>{{ item.label }}</a> }
          </nav>
          <div class="sidebar-note"><span class="status-dot" aria-hidden="true"></span>Sus datos, en su navegador.<p>No se cursan órdenes reales. <a [routerLink]="isLegacy() ? '/carteras/datos' : '/global/datos'">Guarde una copia JSON.</a></p></div>
        </aside>
        <div class="workspace">
          <header class="topbar">
            <a class="mobile-brand" routerLink="/resumen">Stable Funds</a>
            @if (isLegacy()) {
              <div class="portfolio-picker"><label for="portfolio">Cartera V3 activa</label><select id="portfolio" [ngModel]="store.selectedId()" (ngModelChange)="store.select($event)" [disabled]="store.busy() || !store.portfolios().data?.length">
                @if (!store.portfolios().data?.length) { <option value="">Sin carteras · cree una o restaure JSON</option> }
                @for (p of store.portfolios().data; track p.id) { <option [value]="p.id">{{ p.name }} · {{ p.mode }}{{ p.synthetic ? ' · SYNTHETIC' : '' }}</option> }
              </select></div>
              <div class="topbar-actions"><a class="button-link" routerLink="/resumen">Cartera global</a><button type="button" class="secondary" (click)="toggleCreate()" [attr.aria-expanded]="showCreate()" aria-controls="new-personal-portfolio" [disabled]="store.busy()">{{ showCreate() ? 'Cerrar alta' : 'Nueva cartera personal' }}</button><button type="button" class="secondary" (click)="store.updateMarket()" [disabled]="store.busy()">{{ store.busy() ? 'Guardando / actualizando…' : 'Actualizar datos' }}</button></div>
            } @else {
              <div class="portfolio-picker"><span class="topbar-label">Espacio activo</span><strong class="global-workspace-label">GLOBAL_PORTFOLIO_V1</strong></div>
              <div class="topbar-actions"><a class="button-link" routerLink="/carteras/resumen">Carteras V3</a><a class="button-link" routerLink="/instrumentos">Configurar global</a></div>
            }
          </header>
          <main id="contenido" class="main-content" tabindex="-1" [attr.aria-busy]="store.busy() || global.busy()">
            @if (!isLegacy()) {
              @if (global.notice()) { <p class="notice success" role="status">{{ global.notice() }}</p> }
              @if (global.mutationError()) { <div class="notice danger" role="alert"><p>{{ global.mutationError() }}</p><button type="button" class="secondary" (click)="global.reload()" [disabled]="global.busy()">Recargar datos globales</button></div> }
              <router-outlet />
            } @else {
            @if (store.startup() === 'error') { <p class="notice danger" role="alert">No se pudo abrir el almacenamiento V3: {{ store.startupError() }} <button type="button" class="secondary" (click)="store.initialize()">Reintentar V3</button></p> }
            <app-resource-state [loading]="store.portfolios().loading" [error]="store.portfolios().error" />
            @if (store.notice()) { <p class="notice success" role="status">{{ store.notice() }}</p> }
            @if (store.marketReview()) {
              <div class="notice warning" role="alert">
                <strong>La actualización requiere revisar una nueva revisión del histórico.</strong>
                <p>{{ store.mutationError() }}</p>
                <button type="button" class="secondary" (click)="openMarketReview()" [disabled]="store.busy()">Revisar nueva revisión de mercado</button>
              </div>
            } @else if (store.mutationError()) {
              <div class="notice danger" role="alert"><p>{{ store.mutationError() }}</p><button type="button" class="secondary" (click)="store.reload()" [disabled]="store.busy()">Recargar datos locales</button><p class="hint">Si otra pestaña ha cambiado el libro, recargue antes de reintentar. No cambie la clave de un movimiento al reintentar el mismo hecho.</p></div>
            }
            @if (showCreate() || (!isData() && store.portfolios().data?.length === 0)) { <app-portfolio-create (created)="showCreate.set(false)" /> }
            @if (!isData()) {
              @if (store.portfolio(); as portfolio) {
                <div class="context-row"><span class="badge">{{ portfolio.mode === 'PAPER' ? 'PAPER · Cartera virtual' : 'MANUAL · Libro registrado' }}</span><span class="context-text">{{ portfolio.config.strategyId === 'V3_N15_FROZEN_20261210' ? 'V3 + Nasdaq 15 % · Investigación congelada' : (portfolio.config.corePolicy && portfolio.config.corePolicy !== 'AUTO' ? 'Variante de núcleo fijo · ' + (portfolio.config.corePolicy === 'WORLD' ? 'MSCI World' : 'S&P 500') : 'V3 Equilibrado · Núcleo automático') }} / DCA_SIMPLE_75 · v{{ portfolio.config.strategyVersion }}</span></div>
                @if (portfolio.synthetic) { <div class="notice synthetic" role="note"><strong>SYNTHETIC · Datos sintéticos importados</strong><span> No representan cotizaciones ni resultados reales.</span></div> }
                <app-resource-state [loading]="store.status().loading" [error]="store.status().error" />
                @if (store.summary().data?.dataStatus || store.status().data; as status) {
                  <div class="data-strip" [class.warning-strip]="status.status === 'STALE' || status.status === 'UNAVAILABLE'" role="status"><span class="status-dot" aria-hidden="true"></span><strong>{{ statusLabels[status.status] }}</strong><span>Último cierre: {{ status.lastSession | day }}</span><span>Consulta local: {{ store.lastRefresh() | day }}</span></div>
                  @if (status.status === 'STALE') { <p class="notice warning">Datos retrasados. Compruebe la fecha de valoración antes de interpretar una señal o registrar un movimiento.</p> }
                  @if (status.status === 'UNAVAILABLE') { <p class="notice warning">No hay datos completos disponibles. No se estiman cotizaciones ni métricas ausentes. <a routerLink="/carteras/datos">Importar mercado o restaurar una copia JSON</a>.</p> }
                  @for (error of status.errors; track $index) { <p class="notice danger">{{ error }}</p> }
                  @if (status.warnings?.length) { <details class="notice warning"><summary>Advertencias de procedencia histórica ({{ status.warnings?.length }})</summary><p class="hint">Limitaciones conservadas en los datos originales.</p>@for (warning of status.warnings; track $index) { <p>{{ warning }}</p> }</details> }
                }
              }
            }
            @if (store.portfolio() || isData()) { <router-outlet /> }
            @else { <p class="notice info">Empiece con un libro MANUAL vacío o <a routerLink="/carteras/datos">restaure una copia JSON en Datos</a>. No se cargan carteras ni precios de demostración.</p> }
            }
            <footer class="page-footer">Análisis al abrir y actualizar; con la ventana cerrada no hay análisis, avisos ni Telegram. Sin órdenes a bróker.<a href="#contenido">Volver arriba ↑</a></footer>
          </main>
        </div>
        <nav class="bottom-nav" aria-label="Navegación móvil" [style.grid-template-columns]="'repeat(' + navigation().length + ',minmax(0,1fr))'">
          @for (item of navigation(); track item.path) { <a [routerLink]="item.path" routerLinkActive="active" ariaCurrentWhenActive="page"><span aria-hidden="true">{{ item.icon }}</span>{{ item.label }}</a> }
        </nav>
      </div>
      <app-confirm-dialog #marketReviewDialog title="¿Aceptar la nueva revisión de mercado?" body="Esta acción sustituirá todo el mercado actual y su procedencia por la nueva revisión. Las señales y los backtests se recalcularán con ese histórico. Sus carteras, configuraciones y movimientos del libro se conservarán exactamente." confirmLabel="Reemplazar mercado y recalcular" cancelLabel="Mantener mercado actual" [danger]="true" [busy]="store.busy()" [error]="marketReviewError()" (confirmed)="confirmMarketReview()" (closed)="clearMarketReview()">
        <p>Última sesión de la nueva revisión: <strong>{{ store.marketReview()?.lastSession | day }}</strong></p>
      </app-confirm-dialog>
    }
  `,
})
export class AppComponent {
  readonly store = inject(PortfolioStore);
  readonly global = inject(GlobalStore);
  private readonly router = inject(Router);
  readonly showCreate = signal(false);
  readonly marketReviewError = signal<Problem | null>(null);
  private readonly marketReviewDialog = viewChild.required<ConfirmDialogComponent>('marketReviewDialog');
  private readonly navigationEvents = this.router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd));
  readonly isLegacy = toSignal(this.navigationEvents.pipe(map(event => /^\/(?:carteras|movimientos|senales|rendimiento|ajustes|datos)(?:[/?#]|$)/.test(event.urlAfterRedirects))), { initialValue: /^\/(?:carteras|movimientos|senales|rendimiento|ajustes|datos)(?:[/?#]|$)/.test(this.router.url) });
  readonly isData = toSignal(this.navigationEvents.pipe(map(event => /^\/(?:carteras\/)?datos([?#]|$)/.test(event.urlAfterRedirects))), { initialValue: /^\/(?:carteras\/)?datos([?#]|$)/.test(this.router.url) });
  private readonly globalNavigation = [
    { path: '/resumen', label: 'Resumen', icon: '◫' }, { path: '/instrumentos', label: 'Instrumentos', icon: '◇' },
    { path: '/proyecciones', label: 'Proyección', icon: '↗' }, { path: '/global/datos', label: 'Copias', icon: '⇅' },
    { path: '/carteras/resumen', label: 'Carteras V3', icon: '▤' },
  ];
  private readonly legacyNavigation = [
    { path: '/carteras/resumen', label: 'Resumen', icon: '◫' }, { path: '/carteras/movimientos', label: 'Movimientos', icon: '↔' },
    { path: '/carteras/senales', label: 'Señales', icon: '⚑' }, { path: '/carteras/rendimiento', label: 'Rendimiento', icon: '↗' },
    { path: '/carteras/ajustes', label: 'Ajustes', icon: '☷' }, { path: '/carteras/datos', label: 'Datos', icon: '⇅' },
  ];
  readonly navigation = computed(() => this.isLegacy() ? this.legacyNavigation : this.globalNavigation);
  readonly statusLabels = { CURRENT: 'Datos actualizados', STALE: 'Datos retrasados', UNAVAILABLE: 'Datos no disponibles', SYNTHETIC: 'SYNTHETIC · Datos de demostración' };
  constructor() {
    void this.initialize();
    effect(() => {
      if (this.store.status().data?.lastSession) untracked(() => { void this.global.refreshCurrentPlan(); });
    });
  }
  async initialize(): Promise<void> {
    await this.global.initialize();
    if (this.global.startup() === 'ready') await this.store.initialize();
  }
  toggleCreate(): void { this.showCreate.set(!this.showCreate()); }
  openMarketReview(): void {
    if (!this.store.marketReview() || this.store.busy()) return;
    this.marketReviewError.set(null);
    this.marketReviewDialog().open();
  }
  async confirmMarketReview(): Promise<void> {
    this.marketReviewError.set(null);
    if (await this.store.acceptMarketReview()) this.marketReviewDialog().close();
    else this.marketReviewError.set({ title: 'No se ha reemplazado el mercado', message: this.store.mutationError() || 'Espere a que termine la operación actual y vuelva a intentarlo.' });
  }
  clearMarketReview(): void {
    this.marketReviewError.set(null);
    this.store.dismissMarketReview();
  }
}
