import { Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { CorePolicy, StrategyEngine } from '@stable-funds/contracts';
import { PortfolioStore } from './store';
import { MoneyPipe, RatioPipe, DayPipe, cents, corePolicyNames } from './format';
@Component({
  selector: 'app-settings', standalone: true,
  imports: [FormsModule, RouterLink, MoneyPipe, RatioPipe, DayPipe],
  template: `
    <header class="page-heading"><div><p class="eyebrow">CONFIGURACIÓN</p><h1>Ajustes de cartera</h1><p>Aportación y política de núcleo prospectivas. Los umbrales, filtros y defensas permanecen congelados.</p></div></header>
    @if (store.portfolio(); as p) {
      <section class="panel settings-panel"><p class="eyebrow">PLANIFICACIÓN VERSIONADA</p><h2>Su ritmo y su núcleo</h2>
        <p>Aportación actual: <strong>{{ p.config.monthlyContributionCents | money }} / mes</strong></p><p>Núcleo configurado: <strong>{{ policies[p.config.corePolicy ?? 'AUTO'] }}</strong></p>
        <span class="badge">{{ p.config.strategyId === 'V3_N15_FROZEN_20261210' ? 'V3 + Nasdaq 15 % · Investigación' : ((p.config.corePolicy ?? 'AUTO') === 'AUTO' ? 'Referencia V3 · Automática' : 'Variante explícita · Núcleo fijo') }} · v{{ p.config.strategyVersion }}</span>
        <form (ngSubmit)="save()" #contributionForm="ngForm">
          <div class="field"><label for="monthly-contribution">Aportación mensual (EUR)</label><input id="monthly-contribution" name="monthlyContribution" type="text" inputmode="decimal" [(ngModel)]="amount" required [disabled]="store.busy()" aria-describedby="contribution-help"><p id="contribution-help" class="hint">Puede ser 0 para no planificar nuevos aportes. No modifica dinero ya registrado.</p></div>
          <div class="preset-row" aria-label="Importes habituales"><button type="button" class="secondary" (click)="amount = '150,00'" [disabled]="store.busy()">150 EUR</button><button type="button" class="secondary" (click)="amount = '1000,00'" [disabled]="store.busy()">1.000 EUR</button></div>
          <div class="field"><label for="settings-strategy">Motor de estrategia</label><select id="settings-strategy" name="strategy" [(ngModel)]="strategy" (ngModelChange)="changeStrategy($event)" [disabled]="store.busy()" aria-describedby="strategy-help"><option value="V3_BALANCED">V3 Equilibrado · Referencia actual</option><option value="V3_N15">V3 + Nasdaq 15 % · Investigación congelada</option></select><p class="hint" id="strategy-help">N15 es otra variante, no un objetivo de drawdown del 15 %. Los cambios son prospectivos y no envían órdenes reales.</p></div>
          <div class="field"><label for="settings-core-policy">Política de núcleo</label><select id="settings-core-policy" name="corePolicy" [(ngModel)]="corePolicy" [disabled]="store.busy() || strategy === 'V3_N15'" aria-describedby="core-policy-help"><option value="AUTO">{{ policies.AUTO }}</option><option value="WORLD">{{ policies.WORLD }}</option><option value="SP500">{{ policies.SP500 }}</option></select><p class="hint" id="core-policy-help">Automático conserva la selección mensual de referencia. World o S&amp;P 500 fijo son variantes versionadas: no fuerzan el núcleo en lugar del Nasdaq ni desactivan las defensas. La selección efectiva y los importes se calculan localmente.</p></div>
          <p class="notice info">El navegador guarda una nueva configuración aplicable hacia delante. No reescribe señales, aportaciones ni resultados personales históricos. Cambiar este plan no ejecuta un traspaso.</p>
          @if (error()) { <p class="notice danger" role="alert">{{ error() }}</p> }
          <button type="submit" class="primary" [disabled]="contributionForm.invalid || store.busy()">{{ store.busy() ? 'Guardando…' : 'Guardar configuración prospectiva' }}</button>
        </form><a routerLink="/carteras/resumen" class="text-link settings-link">Consultar próximo paso y reparto del motor →</a>
      </section>
      <section class="panel"><p class="eyebrow">IDENTIDAD Y OPERATIVA</p><h2>Cartera {{ p.name }}</h2><dl class="facts-grid"><div><dt>Modo</dt><dd>{{ p.mode === 'PAPER' ? 'PAPER · Cartera virtual' : 'MANUAL · Libro registrado' }}</dd></div><div><dt>Datos</dt><dd>{{ p.synthetic ? 'SYNTHETIC · Demo explícita' : 'No sintéticos' }}</dd></div><div><dt>Fecha de apertura</dt><dd>{{ p.startSession | day }}</dd></div><div><dt>Divisa</dt><dd>{{ p.config.baseCurrency }}</dd></div><div><dt>Estrategia / versión</dt><dd>{{ p.config.strategyId }} / {{ p.config.strategyVersion }}</dd></div><div><dt>Política de aportación</dt><dd>DCA_SIMPLE_75 / {{ p.config.contributionPolicyVersion }}</dd></div></dl><details><summary>Identificadores de auditoría</summary><p class="break-anywhere">Cartera: {{ p.id }}</p><p class="break-anywhere">Configuración: {{ p.configHash }}</p></details>@if (p.mode === 'MANUAL') { <p>Los instrumentos (ISIN y unidades) se registran con sus valoraciones fechadas en el libro.</p><a routerLink="/carteras/movimientos" class="text-link">Registrar instrumentos y movimientos →</a> } @else { <p class="hint">Las operaciones PAPER son simuladas por el motor local al abrir y actualizar. Cambiar de cartera no convierte una posición virtual en una posición real.</p> }</section>
      <section class="panel"><div class="section-heading"><div><p class="eyebrow">SOLO LECTURA</p><h2>Reglas V3 Equilibrado</h2></div><span class="badge">Versión {{ p.config.strategyVersion }}</span></div><dl class="facts-grid"><div><dt>Escalones de drawdown Nasdaq</dt><dd>{{ p.config.drawdownThresholds[0] | ratio }} / {{ p.config.drawdownThresholds[1] | ratio }} / {{ p.config.drawdownThresholds[2] | ratio }}</dd></div><div><dt>Activación de protección estructural</dt><dd>{{ p.config.structuralDrawdown | ratio }} + filtro MM200</dd></div><div><dt>Límite de riesgo de aportación</dt><dd>{{ p.config.contributionRiskCapBps | ratio:true }}</dd></div><div><dt>Ventana de tendencia</dt><dd>{{ p.config.trendWindowSessions }} sesiones</dd></div><div><dt>Momentum</dt><dd>{{ p.config.momentumWindowSessions }} sesiones</dd></div><div><dt>Margen de cambio de núcleo</dt><dd>{{ p.config.momentumSwitchMargin | ratio }}</dd></div><div><dt>Ventana de covarianza</dt><dd>{{ p.config.covarianceWindowSessions }} sesiones</dd></div><div><dt>Disparador de volatilidad</dt><dd>{{ p.config.balancedVolatilityTrigger | ratio }}</dd></div><div><dt>Factor de exposición al activarse</dt><dd>{{ p.config.balancedRiskMultiplier | ratio }}</dd></div><div><dt>Desfase mínimo de ejecución PAPER</dt><dd>{{ p.config.executionLagSessions }} sesión</dd></div><div><dt>Hora de corte de sesión (sin ejecución programada)</dt><dd>{{ p.config.dailyCheckLocalTime }} · {{ p.config.timeZone }}</dd></div><div><dt>Órdenes reales</dt><dd>No permitidas</dd></div></dl></section>
      <section class="panel"><h2>Fuentes y conservación</h2><p>El mercado se importa desde un archivo local o desde el feed opcional market.json del alojamiento. Las carteras no se suben ni se sincronizan. El navegador analiza al abrir y actualizar; con la ventana cerrada no hay análisis, avisos ni Telegram.</p><ul class="source-list">@for (source of store.status().data?.sources; track source) { <li class="break-anywhere">{{ source }}</li> } @empty { <li>Fuentes no disponibles.</li> }</ul><a routerLink="/carteras/datos" class="text-link">Importar mercado y descargar una copia JSON →</a></section>
    }
  `,
})
export class SettingsComponent {
  readonly store = inject(PortfolioStore); readonly error = signal(''); readonly policies = corePolicyNames;
  amount = ''; corePolicy: CorePolicy = 'AUTO'; strategy: StrategyEngine = 'V3_BALANCED';
  constructor() { effect(() => { const portfolio = this.store.portfolio(); if (portfolio) { this.amount = (portfolio.config.monthlyContributionCents / 100).toFixed(2).replace('.', ','); this.corePolicy = portfolio.config.corePolicy ?? 'AUTO'; this.strategy = portfolio.config.strategyId === 'V3_N15_FROZEN_20261210' ? 'V3_N15' : 'V3_BALANCED'; } }); }
  changeStrategy(engine: StrategyEngine): void { this.strategy = engine; this.corePolicy = 'AUTO'; }
  async save(): Promise<void> {
    this.error.set('');
    const value = cents(this.amount);
    if (value === null) { this.error.set('Introduzca un importe no negativo en EUR con hasta dos decimales, por ejemplo 150,00 o 1000,00.'); return; }
    await this.store.updateConfig(value, this.corePolicy, this.strategy);
  }
}
