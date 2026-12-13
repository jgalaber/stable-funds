import { Component, computed, inject } from '@angular/core';
import { DayPipe, MoneyPipe, QuantityPipe, RatioPipe } from './format';
import { GlobalStore } from './global-store';

@Component({
  selector: 'app-global-performance', standalone: true,
  imports: [DayPipe, MoneyPipe, QuantityPipe, RatioPipe],
  template: `
    @if (store.dashboard().data; as dashboard) {
      <section class="panel" aria-labelledby="global-return-title"><div class="section-heading"><div><p class="eyebrow">RESULTADO Y RIESGO</p><h2 id="global-return-title">Rendimiento disponible</h2></div><span class="badge">Sin datos, sin estimación</span></div>
        <p>Las métricas dependen de valoraciones y fechas suficientes. «No disponible» no significa cero.</p>
        <dl class="facts-grid performance-facts"><div><dt>Beneficio / pérdida</dt><dd [class.negative]="dashboard.performance.profitCents !== null && dashboard.performance.profitCents < 0">{{ dashboard.performance.profitCents | money }}</dd></div><div><dt>Rentabilidad sobre aportado</dt><dd>{{ dashboard.performance.returnRatio | ratio }}</dd></div><div><dt>TWR acumulado</dt><dd>{{ dashboard.performance.metrics?.twr | ratio }}</dd></div><div><dt>XIRR anualizada</dt><dd>{{ dashboard.performance.metrics?.xirr | ratio }}</dd></div><div><dt>CAGR / TWR anualizado</dt><dd>{{ dashboard.performance.metrics?.annualizedTwr | ratio }}</dd></div><div><dt>Volatilidad anualizada</dt><dd>{{ dashboard.performance.metrics?.volatility | ratio }}</dd></div><div><dt>Máximo drawdown</dt><dd>{{ dashboard.performance.metrics?.maxDrawdown | ratio }}</dd></div><div><dt>Sharpe</dt><dd>{{ dashboard.performance.metrics?.sharpe | quantity }}</dd></div><div><dt>Sortino</dt><dd>{{ dashboard.performance.metrics?.sortino | quantity }}</dd></div><div><dt>Calmar</dt><dd>{{ dashboard.performance.metrics?.calmar | quantity }}</dd></div><div><dt>Alpha frente a S&amp;P 500</dt><dd>{{ dashboard.performance.alphaSp500 | ratio }}</dd></div><div><dt>Sharpe frente a monetario</dt><dd>{{ dashboard.performance.sharpeVsCash | quantity }}</dd></div></dl>
        @for (warning of dashboard.performance.warnings; track $index) { <p class="notice warning" role="note">{{ warning }}</p> }
      </section>
      <section class="panel" aria-labelledby="global-benchmarks-title"><div class="section-heading"><div><p class="eyebrow">MISMAS FECHAS Y APORTACIONES</p><h2 id="global-benchmarks-title">Evolución de los comparadores</h2></div></div>
        <p class="hint">La referencia histórica V3_N15, World buy &amp; hold y S&amp;P 500 buy &amp; hold se calculan localmente con el mercado disponible y los mismos flujos cuando sea posible. La cartera global no tiene una curva propia hasta disponer de valoraciones completas; no se sustituye por un comparador.</p>
        @if (dashboard.performance.benchmarks.length === 0) { <p class="notice warning">No hay comparadores disponibles. No se fabrican curvas ni rentabilidades.</p> }
        @if (chart(); as chart) {
          <figure class="chart" tabindex="0" aria-label="Comparadores globales normalizados, desplazable horizontalmente"><svg viewBox="0 0 900 300" role="img" aria-labelledby="global-chart-title global-chart-description"><title id="global-chart-title">Comparadores con NAV base 100</title><desc id="global-chart-description">Sólo sesiones comunes. Los valores exactos recientes figuran en la tabla desplegable.</desc>
            @for (tick of chart.ticks; track tick.y) { <line x1="65" [attr.y1]="tick.y" x2="880" [attr.y2]="tick.y" class="chart-grid"/><text x="52" [attr.y]="tick.y + 4" text-anchor="end" class="chart-label">{{ tick.value | quantity }}</text> }
            @for (line of chart.lines; track line.id) { <path [attr.d]="line.path" class="chart-series" [attr.data-series]="line.id"/>@if (chart.sessions.length === 1) { <circle [attr.cx]="line.point.x" [attr.cy]="line.point.y" r="4" class="chart-point" [attr.data-series]="line.id"/> } }
            <text x="65" y="289" class="chart-label">{{ chart.first | day }}</text><text x="880" y="289" text-anchor="end" class="chart-label">{{ chart.last | day }}</text>
          </svg><figcaption>@for (line of chart.lines; track line.id) { <span><span class="series-swatch" [attr.data-series]="line.id" aria-hidden="true"></span>{{ names[line.id] }}</span> }<span>{{ chart.sessions.length }} sesiones comunes · Base 100</span></figcaption></figure>
          <details><summary>Consultar las últimas sesiones comunes</summary><div class="table-scroll" tabindex="0" role="region" aria-label="Valores NAV normalizados de comparadores"><table><thead><tr><th scope="col">Sesión</th>@for (line of chart.lines; track line.id) { <th scope="col" class="numeric">{{ names[line.id] }}</th> }</tr></thead><tbody>@for (row of recentRows(); track row.session) { <tr><th scope="row">{{ row.session | day }}</th>@for (value of row.values; track $index) { <td class="numeric">{{ value | quantity }}</td> }</tr> }</tbody></table></div></details>
        } @else if (dashboard.performance.benchmarks.length) { <p class="notice info">Los comparadores no comparten suficientes sesiones para dibujar una evolución conjunta.</p> }
        <div class="table-scroll" tabindex="0" role="region" aria-label="Métricas de los comparadores globales"><table><caption class="sr-only">Comparadores con sus datos efectivamente disponibles</caption><thead><tr><th scope="col">Comparador</th><th scope="col" class="numeric">Aportado</th><th scope="col" class="numeric">Valor final</th><th scope="col" class="numeric">TWR</th><th scope="col" class="numeric">CAGR</th><th scope="col" class="numeric">XIRR</th><th scope="col" class="numeric">Volatilidad</th><th scope="col" class="numeric">Máx. DD</th><th scope="col" class="numeric">Sharpe</th></tr></thead><tbody>@for (benchmark of dashboard.performance.benchmarks; track benchmark.strategy) { <tr><th scope="row">{{ names[benchmark.strategy] }}</th><td class="numeric">{{ benchmark.metrics?.contributedCents | money }}</td><td class="numeric">{{ benchmark.metrics?.finalEquityCents | money }}</td><td class="numeric">{{ benchmark.metrics?.twr | ratio }}</td><td class="numeric">{{ benchmark.metrics?.annualizedTwr | ratio }}</td><td class="numeric">{{ benchmark.metrics?.xirr | ratio }}</td><td class="numeric">{{ benchmark.metrics?.volatility | ratio }}</td><td class="numeric">{{ benchmark.metrics?.maxDrawdown | ratio }}</td><td class="numeric">{{ benchmark.metrics?.sharpe | quantity }}</td></tr> }</tbody></table></div>
      </section>
    }
  `,
})
export class GlobalPerformanceComponent {
  readonly store = inject(GlobalStore);
  readonly names = { V3_N15: 'Referencia histórica V3 + Nasdaq 15 %', WORLD_BH: 'World · Buy & hold', SP500_BH: 'S&P 500 · Buy & hold' };
  readonly chart = computed(() => {
    const source = this.store.dashboard().data?.performance.benchmarks.filter(item => item.nav.length > 0) ?? [];
    if (!source.length) return null;
    const dateSets = source.map(item => new Set(item.nav.map(point => point.session)));
    const sessions = source[0].nav.map(point => point.session).filter(session => dateSets.every(set => set.has(session)));
    if (!sessions.length) return null;
    const common = new Set(sessions);
    const normalized = source.map(item => {
      const points = item.nav.filter(point => common.has(point.session) && Number.isFinite(point.nav) && point.nav > 0);
      if (points.length !== sessions.length) return null;
      return { id: item.strategy, values: points.map(point => point.nav / points[0].nav * 100) };
    });
    if (normalized.some(item => item === null)) return null;
    const lines = normalized.filter(item => item !== null);
    let min = Infinity, max = -Infinity;
    for (const line of lines) for (const value of line.values) { min = Math.min(min, value); max = Math.max(max, value); }
    const spread = max - min || 10, low = min - spread * 0.08, high = max + spread * 0.08;
    const firstTime = Date.parse(sessions[0]), lastTime = Date.parse(sessions[sessions.length - 1]);
    const x = (index: number) => sessions.length === 1 ? 472.5 : 65 + (Date.parse(sessions[index]) - firstTime) / (lastTime - firstTime) * 815;
    const y = (value: number) => 250 - (value - low) / (high - low) * 225;
    return {
      sessions, first: sessions[0], last: sessions[sessions.length - 1],
      lines: lines.map(line => ({ ...line, point: { x: x(0), y: y(line.values[0]) }, path: line.values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)},${y(value).toFixed(2)}`).join(' ') })),
      ticks: [0, 1, 2, 3].map(index => ({ y: 25 + index * 75, value: high - (high - low) * index / 3 })),
    };
  });
  readonly recentRows = computed(() => {
    const chart = this.chart();
    if (!chart) return [];
    return chart.sessions.slice(-20).reverse().map(session => {
      const index = chart.sessions.indexOf(session);
      return { session, values: chart.lines.map(line => line.values[index]) };
    });
  });
}
