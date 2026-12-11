import { Component, inject } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { Asset, AllocationDto, ContributionPreviewDto, SummaryDto } from '@stable-funds/contracts';
import { PortfolioStore } from './store';
import { MoneyPipe, RatioPipe, QuantityPipe, DayPipe, assets, assetNames } from './format';
import { ResourceStateComponent } from './resource-state';
import { GuidanceComponent } from './guidance';
@Component({
  selector: 'app-overview', standalone: true,
  imports: [MoneyPipe, RatioPipe, QuantityPipe, DayPipe, ResourceStateComponent, RouterLink, JsonPipe, GuidanceComponent],
  template: `
    <header class="page-heading"><div><p class="eyebrow">VISIÓN GENERAL</p><h1>Resumen de cartera</h1><p>Lo importante, con sus fechas y sin ruido.</p></div><a routerLink="/carteras/rendimiento" class="text-link">Ver rendimiento <span aria-hidden="true">↗</span></a></header>
    <app-guidance />
    <app-resource-state [loading]="store.summary().loading" [error]="store.summary().error" />
    @if (store.summary().data; as s) {
      <section class="metrics-grid" aria-label="Métricas de cartera">
        <article class="metric metric-hero"><p>Patrimonio {{ s.portfolio.mode === 'PAPER' ? 'virtual' : 'registrado' }}</p><strong>{{ s.equityCents | money }}</strong><small>Valoración · {{ s.valuationAsOf | day }}</small></article>
        <article class="metric"><p>Capital aportado</p><strong>{{ s.contributedCents | money }}</strong><small>Flujos externos registrados</small></article>
        <article class="metric"><p>Beneficio / pérdida</p><strong [class.negative]="s.profitCents !== null && s.profitCents < 0">{{ s.profitCents | money }}</strong><small>Después de aportaciones</small></article>
        <article class="metric"><p>TWR acumulado</p><strong>{{ s.metrics?.twr | ratio }}</strong><small>Historial de cartera · Sin efecto de flujos</small></article>
        <article class="metric"><p>XIRR anualizado</p><strong>{{ s.metrics?.xirr | ratio }}</strong><small>Considera fechas de aportaciones</small></article>
        <article class="metric"><p>Máximo drawdown de cartera</p><strong>{{ s.metrics?.maxDrawdown | ratio }}</strong><small>Caída máxima observada</small></article>
      </section>
    }
    <div class="overview-columns">
      <section class="panel allocation-panel" aria-labelledby="allocation-title">
        <div class="section-heading"><div><p class="eyebrow">DISTRIBUCIÓN</p><h2 id="allocation-title">Asignación actual y objetivo</h2></div></div>
        <app-resource-state [loading]="store.allocations().loading" [error]="store.allocations().error" />
        @if (store.allocations().data; as a) {
          <p class="hint">Valoración: {{ a.valuationAsOf | day }}. La deriva no genera una señal por sí sola.</p>
          <div class="table-scroll" tabindex="0" role="region" aria-label="Asignación por activo, deslice para ver todas las columnas"><table><caption class="sr-only">Posiciones, pesos y deriva por activo</caption><thead><tr><th scope="col">Activo</th><th scope="col" class="numeric">Saldo</th><th scope="col" class="numeric">Real</th><th scope="col" class="numeric">Objetivo</th><th scope="col" class="numeric">Deriva p.p.</th><th scope="col" class="numeric">Deriva EUR</th></tr></thead><tbody>
            @for (asset of assets; track asset) { <tr><th scope="row"><span class="asset-dot" [attr.data-asset]="asset" aria-hidden="true"></span>{{ names[asset] }}</th><td class="numeric">{{ a.positions?.[asset] | money }}</td><td class="numeric">{{ a.currentWeights?.[asset] | ratio:true }}</td><td class="numeric">{{ a.target?.[asset] | ratio:true }}</td><td class="numeric">{{ a.driftBps?.[asset] | ratio:true }}</td><td class="numeric">{{ driftCents(a, asset) | money }}</td></tr> }
          </tbody></table></div>
          <div class="panel-foot"><span>En tránsito</span><strong>{{ a.transitCents | money }}</strong></div>
          @if (!a.positions) { <p class="notice warning">No hay una valoración consistente. No se estiman saldos reales ni importes de traspaso.</p> }
        }
      </section>
      <section class="panel contribution-panel" aria-labelledby="contribution-title"><p class="eyebrow">DINERO NUEVO</p><h2 id="contribution-title">Próxima aportación</h2>
        <app-resource-state [loading]="store.contribution().loading" [error]="store.contribution().error" />
        @if (store.contribution().data; as c) {
          <p class="contribution-total">{{ c.amountCents | money }}</p><p class="hint">Fecha prevista: {{ nextSession(c) | day }}</p>
          @if (c.available && c.allocation) { <dl class="amount-list">@for (asset of assets; track asset) { <div><dt>{{ names[asset] }}</dt><dd>{{ c.allocation[asset] | money }}</dd></div> }</dl> }
          @if (!c.available) { <p class="notice warning">Reparto no disponible. {{ c.reason || 'Se necesita una señal y datos de mercado completos.' }}</p> }
          @if (c.available && c.reason) { <p class="hint">{{ c.reason }}</p> }
          <p class="hint">DCA_SIMPLE_75: el límite 75/25 corresponde al dinero nuevo, no a una reserva fija del patrimonio. Las defensas del motor prevalecen.</p><a routerLink="/carteras/ajustes" class="text-link">Cambiar aportación →</a>
        }
      </section>
    </div>
    <section class="panel" aria-labelledby="strategy-title"><div class="section-heading"><div><p class="eyebrow">ESTADO DEL MOTOR</p><h2 id="strategy-title">V3 Equilibrado</h2></div><a routerLink="/carteras/senales" class="text-link">Ver señales →</a></div>
      @if (store.summary().data; as s) {
        <dl class="facts-grid"><div><dt>Nasdaq · cierre USD</dt><dd>{{ s.snapshot?.ndxCloseUsd | quantity }}</dd></div><div><dt>Máximo histórico de cierre USD</dt><dd>{{ s.state?.athUsd | quantity }}</dd></div><div><dt>Drawdown actual del Nasdaq</dt><dd>{{ ndxDrawdown(s) | ratio }}</dd></div><div><dt>Escalón persistente</dt><dd>{{ s.state?.correctionStage ?? 'No disponible' }}</dd></div><div><dt>Núcleo seleccionado</dt><dd>{{ s.state ? names[s.state.selectedCore] : 'No disponible' }}</dd></div><div><dt>MM200 Nasdaq USD</dt><dd>{{ s.snapshot?.ndxSma200Usd | quantity }}</dd></div><div><dt>Protección estructural</dt><dd>{{ s.state ? (s.state.structuralLock ? 'Activa · Bloqueo' : 'Sin bloqueo') : 'No disponible' }}</dd></div><div><dt>Volatilidad estimada (sigma)</dt><dd>{{ s.estimatedVolatility | ratio }}</dd></div><div><dt>Filtro MM200 World</dt><dd>{{ s.state ? (s.state.coreGates.WORLD ? 'Exposición permitida' : 'Exposición bloqueada') : 'No disponible' }}</dd></div><div><dt>Filtro MM200 S&P 500</dt><dd>{{ s.state ? (s.state.coreGates.SP500 ? 'Exposición permitida' : 'Exposición bloqueada') : 'No disponible' }}</dd></div><div><dt>MM200 núcleo World EUR</dt><dd>{{ s.snapshot?.coreSma200Eur?.WORLD | quantity }}</dd></div><div><dt>MM200 núcleo S&P 500 EUR</dt><dd>{{ s.snapshot?.coreSma200Eur?.SP500 | quantity }}</dd></div><div><dt>Última señal</dt><dd>{{ s.lastSignalSession | day }}</dd></div><div><dt>Último cierre procesado</dt><dd>{{ s.state?.lastProcessedSession | day }}</dd></div><div><dt>Covarianza actualizada</dt><dd>{{ s.state?.covarianceAsOf | day }}</dd></div><div><dt>Revisión de la fuente</dt><dd class="break-anywhere">{{ s.snapshot?.sourceRevision || 'No disponible' }}</dd></div></dl>
        @if (!s.lastSignalSession) { <p class="empty-inline">Sin señal disponible. No se presume ninguna ejecución.</p> }
        <p class="hint">El drawdown del Nasdaq no es el drawdown de su cartera. Se muestran por separado.</p>
      }
    </section>
    <section class="panel"><p class="eyebrow">TRAZABILIDAD</p><h2>Fuentes y última ejecución</h2>
      @if (store.status().data; as status) { <ul class="source-list">@for (source of status.sources; track source) { <li class="break-anywhere">{{ source }}</li> } @empty { <li>Fuentes no disponibles.</li> }</ul><details><summary>Detalle del último análisis local</summary>@if (status.lastJob) { <pre>{{ status.lastJob | json }}</pre> } @else { <p>No hay análisis registrado.</p> }</details> }
    </section>
  `,
})
export class OverviewComponent {
  readonly store = inject(PortfolioStore); readonly assets = assets; readonly names = assetNames;
  ndxDrawdown(summary: SummaryDto): number | null { return summary.ndxDrawdown ?? null; }
  driftCents(allocation: AllocationDto, asset: Asset): number | null { return allocation.driftCents?.[asset] ?? null; }
  nextSession(contribution: ContributionPreviewDto): string | null { return contribution.nextSession ?? null; }
}
