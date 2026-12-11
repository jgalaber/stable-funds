import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { BacktestStrategy, NavPoint } from '@stable-funds/contracts';
import { PortfolioStore } from './store';
import { MoneyPipe, RatioPipe, QuantityPipe, DayPipe, strategyNames } from './format';
import { ResourceStateComponent } from './resource-state';
type SeriesId = 'PORTFOLIO' | BacktestStrategy;
interface ChartSeries { id: SeriesId; label: string; nav: readonly NavPoint[] }
@Component({
  selector: 'app-performance', standalone: true,
  imports: [FormsModule, MoneyPipe, RatioPipe, QuantityPipe, DayPipe, ResourceStateComponent],
  template: `
    <header class="page-heading"><div><p class="eyebrow">PERSPECTIVA A LARGO PLAZO</p><h1>Rendimiento</h1><p>Rentabilidad, riesgo y comparadores, sin confundir aportaciones con ganancias.</p></div></header>
    <section class="panel">
      <form class="period-form" (ngSubmit)="filter()" #periodForm="ngForm">
        <div class="field"><label for="performance-scope">Qué historial quiere consultar</label><select id="performance-scope" name="scope" [(ngModel)]="scope"><option value="PORTFOLIO">Cartera · Desde su apertura</option><option value="RESEARCH">Investigación · Backtest histórico</option></select></div>
        <div class="field"><label for="period-start">Desde</label><input id="period-start" name="start" type="date" [(ngModel)]="start"></div><div class="field"><label for="period-end">Hasta</label><input id="period-end" name="end" type="date" [(ngModel)]="end"></div><button type="submit" class="primary" [disabled]="store.performance().loading">Aplicar vista y período</button><button type="button" class="secondary" (click)="reset()" [disabled]="store.performance().loading">Todo el historial de esta vista</button>
      </form><p class="hint">La vista de cartera conserva su día cero. Investigación usa el histórico descargado y la configuración actual; no es una inversión personal anterior a la apertura.</p>
      @if (filterError()) { <p class="notice danger" role="alert">{{ filterError() }}</p> }
    </section>
    <app-resource-state [loading]="store.performance().loading" [error]="store.performance().error" />
    @if (store.performance().data; as p) {
      <div class="notice" [class.info]="p.scope !== 'RESEARCH'" [class.warning]="p.scope === 'RESEARCH'" role="note"><strong>{{ p.scope === 'RESEARCH' ? 'INVESTIGACIÓN · Backtest, no patrimonio personal' : 'CARTERA · Historial desde la apertura' }}</strong><p>{{ p.scope === 'RESEARCH' ? 'Simulación sobre datos históricos con el capital, aporte y núcleo de la configuración actual. No demuestra que usted tuviera o invirtiera ese dinero en el pasado.' : (store.portfolio()?.mode === 'PAPER' ? 'La cartera seleccionada es virtual. Estos resultados no son inversiones realizadas por usted.' : 'Saldos e inversiones del libro manual. No se inventan compras ni historia anterior al día cero.') }}</p></div>
      @if (p.scope !== 'RESEARCH' && p.nav.length < 2) { <p class="notice info">Este historial contiene {{ p.nav.length }} {{ p.nav.length === 1 ? 'sesión' : 'sesiones' }}. Un punto es un dato válido, pero no una curva ni una rentabilidad histórica. Para comparar a largo plazo, <button type="button" class="quiet inline-action" (click)="research()">abrir Investigación explícitamente</button>. Los registros disponibles permanecen en la tabla inferior.</p> }
      @for (warning of p.warnings; track $index) { <p class="notice warning" role="note">{{ warning }}</p> }
      <section class="panel"><div class="section-heading"><div><p class="eyebrow">MISMAS FECHAS · SIN EFECTO DE APORTACIONES</p><h2>Estrategia frente a World, S&amp;P 500 y Nasdaq</h2></div></div>
        <fieldset class="series-toggles"><legend>Series del gráfico</legend>
          @for (item of series(); track item.id) { <label [for]="'series-' + item.id"><input [id]="'series-' + item.id" type="checkbox" [checked]="selected().includes(item.id)" (change)="toggle(item.id)" [attr.aria-describedby]="'series-note-' + item.id"><span class="series-swatch" [attr.data-series]="item.id" aria-hidden="true"></span><span>{{ item.label }}<small [id]="'series-note-' + item.id">{{ item.nav.length }} sesiones disponibles</small></span></label> }
        </fieldset>
        <p class="hint">NAV normalizado a 100 en la primera sesión común de las series activadas. Se dibujan solo fechas comunes, sin interpolar precios ni confundir aportes con rentabilidad. Los importes y métricas se calculan localmente; normalizar solo cambia la escala del gráfico.</p>
        @if (missingSeries().length) { <p class="notice warning">Comparadores seleccionados no disponibles en la respuesta: {{ missingSeries().join(', ') }}. No se fabrican curvas.</p> }
        <div class="chart-summary"><span>NAV de estrategia, sin normalizar <strong>{{ p.nav.at(-1)?.nav | quantity }}</strong></span><span>TWR del período completo <strong>{{ p.metrics?.twr | ratio }}</strong></span><span>TWR anualizado <strong>{{ p.metrics?.annualizedTwr | ratio }}</strong></span></div>
        @if (chart(); as c) {
          <figure class="chart" tabindex="0" aria-label="Gráfico NAV normalizado, desplazable horizontalmente con las flechas"><svg viewBox="0 0 900 300" role="img" aria-labelledby="nav-title nav-description"><title id="nav-title">Comparación conjunta, NAV base 100</title><desc id="nav-description">Series identificadas por color y trazo en la leyenda. Todas empiezan en 100 en la misma fecha. Los valores exactos se pueden consultar en la tabla comparada.</desc>
            @for (tick of c.ticks; track tick.y) { <line x1="65" [attr.y1]="tick.y" x2="880" [attr.y2]="tick.y" class="chart-grid" /><text x="52" [attr.y]="tick.y + 4" text-anchor="end" class="chart-label">{{ tick.value | quantity }}</text> }
            @for (line of c.lines; track line.id) { <path [attr.d]="line.path" class="chart-series" [attr.data-series]="line.id" />@if (c.sessions.length === 1) { <circle [attr.cx]="line.point.x" [attr.cy]="line.point.y" r="4" class="chart-point" [attr.data-series]="line.id" /> } }
            <text x="65" y="289" class="chart-label">{{ c.first | day }}</text><text x="880" y="289" text-anchor="end" class="chart-label">{{ c.last | day }}</text>
          </svg><figcaption>@for (line of c.lines; track line.id) { <span><span class="series-swatch" [attr.data-series]="line.id" aria-hidden="true"></span>{{ line.label }}</span> }<span>{{ c.sessions.length }} sesiones comunes · Base 100</span></figcaption></figure>
          @if (c.sessions.length === 1) { <p class="hint">Todas las series coinciden en su base de un solo día. No se añaden puntos ficticios para prolongar el gráfico.</p> }
          <details><summary>Consultar valores normalizados y fechas</summary><div class="table-scroll" tabindex="0" role="region" aria-label="NAV normalizado por sesión común"><table><caption>Base 100 · mismo período del gráfico</caption><thead><tr><th scope="col">Sesión</th>@for (line of c.lines; track line.id) { <th scope="col" class="numeric">{{ line.label }}</th> }</tr></thead><tbody>@for (index of visibleChartIndexes(); track index) { <tr><th scope="row">{{ c.sessions[index] | day }}</th>@for (line of c.lines; track line.id) { <td class="numeric">{{ line.values[index] | quantity }}</td> }</tr> }</tbody></table></div><div class="pagination"><p>{{ c.sessions.length }} sesiones comunes · Página {{ chartPage() + 1 }}</p><div><button type="button" class="secondary" (click)="chartPage.set(chartPage() - 1)" [disabled]="chartPage() === 0">Anterior</button><button type="button" class="secondary" (click)="chartPage.set(chartPage() + 1)" [disabled]="(chartPage() + 1) * 20 >= c.sessions.length">Siguiente</button></div></div></details>
        } @else { <div class="empty"><h3>No hay un período común que dibujar</h3><p>Active al menos una serie con NAV disponible. Si una serie activa carece de datos o no comparte sesiones con las demás, no se inventa una comparación.</p></div> }
      </section>
      <section class="panel"><p class="eyebrow">RIESGO Y RESULTADO</p><h2>Métricas del período</h2><dl class="facts-grid"><div><dt>Patrimonio final</dt><dd>{{ p.metrics?.finalEquityCents | money }}</dd></div><div><dt>Aportado</dt><dd>{{ p.metrics?.contributedCents | money }}</dd></div><div><dt>Beneficio</dt><dd>{{ p.metrics?.profitCents | money }}</dd></div><div><dt>XIRR</dt><dd>{{ p.metrics?.xirr | ratio }}</dd></div><div><dt>Volatilidad anualizada</dt><dd>{{ p.metrics?.volatility | ratio }}</dd></div><div><dt>Máximo drawdown</dt><dd>{{ p.metrics?.maxDrawdown | ratio }}</dd></div><div><dt>Sharpe</dt><dd>{{ p.metrics?.sharpe | quantity }}</dd></div><div><dt>Sortino</dt><dd>{{ p.metrics?.sortino | quantity }}</dd></div><div><dt>Calmar</dt><dd>{{ p.metrics?.calmar | quantity }}</dd></div><div><dt>Pico previo a caída máxima</dt><dd>{{ p.metrics?.peakDate | day }}</dd></div><div><dt>Valle de caída máxima</dt><dd>{{ p.metrics?.troughDate | day }}</dd></div><div><dt>Recuperación</dt><dd>{{ p.metrics?.recoveryDate | day }}</dd></div></dl></section>
      <section class="panel"><h2>Comparativa de estrategias</h2><p class="hint">Los comparadores y sus flujos son calculados por el motor local. «Sin aportaciones» no es una comparación de capital final equivalente.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Métricas comparadas"><table><caption class="sr-only">Comparación de capital, rentabilidad y riesgo</caption><thead><tr><th scope="col">Estrategia</th><th scope="col" class="numeric">Patrimonio</th><th scope="col" class="numeric">Aportado</th><th scope="col" class="numeric">TWR</th><th scope="col" class="numeric">TWR anual</th><th scope="col" class="numeric">XIRR</th><th scope="col" class="numeric">Volatilidad</th><th scope="col" class="numeric">Max DD</th></tr></thead><tbody><tr class="emphasis-row"><th scope="row">{{ (p.scope === 'RESEARCH' ? 'Estrategia' : 'Cartera') + ' · ' + primaryVariant() }}</th><td class="numeric">{{ p.metrics?.finalEquityCents | money }}</td><td class="numeric">{{ p.metrics?.contributedCents | money }}</td><td class="numeric">{{ p.metrics?.twr | ratio }}</td><td class="numeric">{{ p.metrics?.annualizedTwr | ratio }}</td><td class="numeric">{{ p.metrics?.xirr | ratio }}</td><td class="numeric">{{ p.metrics?.volatility | ratio }}</td><td class="numeric">{{ p.metrics?.maxDrawdown | ratio }}</td></tr>@for (item of p.comparators; track item.strategy) { <tr><th scope="row">{{ names[item.strategy] }}</th><td class="numeric">{{ item.metrics.finalEquityCents | money }}</td><td class="numeric">{{ item.metrics.contributedCents | money }}</td><td class="numeric">{{ item.metrics.twr | ratio }}</td><td class="numeric">{{ item.metrics.annualizedTwr | ratio }}</td><td class="numeric">{{ item.metrics.xirr | ratio }}</td><td class="numeric">{{ item.metrics.volatility | ratio }}</td><td class="numeric">{{ item.metrics.maxDrawdown | ratio }}</td></tr> }</tbody></table></div>@if (!p.comparators.length) { <p class="empty-inline">No hay comparadores disponibles para esta cartera y período.</p> }</section>
      <section class="panel"><h2>Resultados anuales</h2><div class="table-scroll" tabindex="0" role="region" aria-label="Rentabilidades por año"><table><thead><tr><th scope="col">Año</th><th scope="col" class="numeric">Rentabilidad</th><th scope="col" class="numeric">Volatilidad</th><th scope="col" class="numeric">Máximo drawdown</th></tr></thead><tbody>@for (year of p.metrics?.annual; track year.year) { <tr><th scope="row">{{ year.year }}</th><td class="numeric">{{ year.return | ratio }}</td><td class="numeric">{{ year.volatility | ratio }}</td><td class="numeric">{{ year.maxDrawdown | ratio }}</td></tr> }</tbody></table></div>@if (!p.metrics?.annual?.length) { <p class="empty-inline">No hay resultados anuales disponibles.</p> }</section>
      <section class="panel"><h2>Historial de patrimonio y flujos</h2><p class="hint">Los flujos externos son aportaciones de esa sesión, no rendimiento.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Serie de patrimonio y NAV"><table><thead><tr><th scope="col">Sesión</th><th scope="col" class="numeric">NAV</th><th scope="col" class="numeric">Patrimonio</th><th scope="col" class="numeric">Flujo externo</th><th scope="col" class="numeric">Tránsito</th></tr></thead><tbody>@for (point of visibleNav(); track point.session) { <tr><th scope="row">{{ point.session | day }}</th><td class="numeric">{{ point.nav | quantity }}</td><td class="numeric">{{ point.equityCents | money }}</td><td class="numeric">{{ point.externalFlowCents | money }}</td><td class="numeric">{{ point.transitCents | money }}</td></tr> }</tbody></table></div><div class="pagination"><p>{{ p.nav.length }} sesiones · Página {{ page() + 1 }}</p><div><button type="button" class="secondary" (click)="page.set(page() - 1)" [disabled]="page() === 0">Anterior</button><button type="button" class="secondary" (click)="page.set(page() + 1)" [disabled]="(page() + 1) * 20 >= p.nav.length">Siguiente</button></div></div></section>
    }
  `,
})
export class PerformanceComponent {
  readonly store = inject(PortfolioStore); private readonly router = inject(Router); private readonly route = inject(ActivatedRoute);
  readonly names = strategyNames; readonly page = signal(0); readonly chartPage = signal(0); readonly filterError = signal('');
  readonly selected = signal<readonly SeriesId[]>(['PORTFOLIO', 'WORLD_BH', 'SP500_BH', 'NASDAQ_BH']);
  start = this.store.start(); end = this.store.end(); scope = this.store.performanceScope();
  readonly primaryVariant = computed(() => {
    const config = this.store.portfolio()?.config;
    const policy = config?.corePolicy ?? 'AUTO';
    if (config?.strategyId === 'V3_N15_FROZEN_20261210') return 'V3 + Nasdaq 15 % · Investigación';
    return policy === 'AUTO' ? 'V3 automático' : `V3 núcleo fijo ${policy === 'WORLD' ? 'World' : 'S&P 500'}`;
  });
  readonly series = computed<ChartSeries[]>(() => {
    const p = this.store.performance().data;
    if (!p) return [];
    return [{ id: 'PORTFOLIO', label: `${p.scope === 'RESEARCH' ? 'Estrategia simulada' : 'Cartera'} · ${this.primaryVariant()}`, nav: p.nav }, ...p.comparators.map(item => ({ id: item.strategy, label: this.names[item.strategy], nav: item.nav }))];
  });
  readonly missingSeries = computed(() => this.selected().filter(id => id !== 'PORTFOLIO' && !this.series().some(item => item.id === id)).map(id => this.names[id as BacktestStrategy]));
  readonly visibleNav = computed(() => [...(this.store.performance().data?.nav ?? [])].reverse().slice(this.page() * 20, (this.page() + 1) * 20));
  readonly chart = computed(() => {
    const chosen = this.series().filter(item => this.selected().includes(item.id));
    if (!chosen.length) return null;
    const valid = chosen.map(item => ({ ...item, nav: item.nav.filter(point => Number.isFinite(point.nav) && point.nav > 0) }));
    if (valid.some(item => !item.nav.length)) return null;
    const dates = valid.map(item => new Set(item.nav.map(point => point.session)));
    const sessions = valid[0].nav.map(point => point.session).filter(session => dates.every(set => set.has(session)));
    if (!sessions.length) return null;
    const common = new Set(sessions);
    // Display normalization only; the shared engine owns holdings, flows and returns.
    const normalized = valid.map(item => {
      const points = item.nav.filter(point => common.has(point.session));
      const base = points[0].nav;
      return { id: item.id, label: item.label, values: points.map(point => point.nav / base * 100) };
    });
    let min = Infinity, max = -Infinity;
    for (const item of normalized) for (const value of item.values) { min = Math.min(min, value); max = Math.max(max, value); }
    const first = sessions[0], last = sessions[sessions.length - 1], firstTime = Date.parse(first), lastTime = Date.parse(last);
    const spread = max - min || 10, low = min - spread * 0.08, high = max + spread * 0.08;
    const x = (index: number) => sessions.length === 1 ? 472.5 : 65 + (Date.parse(sessions[index]) - firstTime) / (lastTime - firstTime) * 815;
    const y = (value: number) => 250 - (value - low) / (high - low) * 225;
    const lines = normalized.map(item => ({ ...item, path: item.values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)},${y(value).toFixed(2)}`).join(' '), point: { x: x(0), y: y(item.values[0]) } }));
    return { lines, sessions, first, last, ticks: [0, 1, 2, 3].map(i => ({ y: 25 + i * 75, value: high - (high - low) * i / 3 })) };
  });
  readonly visibleChartIndexes = computed(() => {
    const count = this.chart()?.sessions.length ?? 0, end = count - this.chartPage() * 20;
    return Array.from({ length: Math.max(0, Math.min(20, end)) }, (_, index) => end - 1 - index);
  });
  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const start = params.get('start') ?? '', end = params.get('end') ?? '';
      const scope = params.get('scope') === 'RESEARCH' ? 'RESEARCH' : 'PORTFOLIO';
      this.start = start; this.end = end; this.scope = scope;
      if (start !== this.store.start() || end !== this.store.end() || scope !== this.store.performanceScope()) {
        this.store.start.set(start); this.store.end.set(end); this.store.performanceScope.set(scope); this.page.set(0); this.chartPage.set(0);
      }
    });
    effect(() => {
      this.store.revision(); this.store.start(); this.store.end(); this.store.performanceScope();
      untracked(() => this.store.loadPerformance());
    });
  }
  toggle(id: SeriesId): void { this.selected.update(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]); this.chartPage.set(0); }
  filter(): void {
    this.filterError.set('');
    if (this.start && this.end && this.start > this.end) { this.filterError.set('La fecha inicial debe ser anterior o igual a la fecha final.'); return; }
    this.page.set(0); this.chartPage.set(0);
    if (this.start === this.store.start() && this.end === this.store.end() && this.scope === this.store.performanceScope()) { void this.store.loadPerformance(); return; }
    void this.router.navigate([], { relativeTo: this.route, queryParams: { start: this.start || null, end: this.end || null, scope: this.scope } });
  }
  reset(): void { this.start = ''; this.end = ''; this.filter(); }
  research(): void { this.scope = 'RESEARCH'; this.start = ''; this.end = ''; this.filter(); }
}
