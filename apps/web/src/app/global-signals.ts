import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GlobalStore } from './global-store';
import { DayPipe, QuantityPipe, RatioPipe } from './format';

@Component({
  selector: 'app-global-signals', standalone: true,
  imports: [RouterLink, DayPipe, QuantityPipe, RatioPipe],
  template: `
    <header class="page-heading"><div><p class="eyebrow">MOTOR V9 · DCA100</p><h1>Señales</h1><p>El objetivo calculado por el motor y las condiciones que lo explican. No son órdenes ejecutadas.</p></div><a routerLink="/resumen" class="button-link">Ver pasos</a></header>
    @if (store.dashboard().data; as dashboard) {
      <div class="data-strip" [class.warning-strip]="dashboard.dataStatus !== 'CURRENT'" role="status"><span class="status-dot" aria-hidden="true"></span><strong>{{ statusLabels[dashboard.dataStatus] }}</strong><span>Último cierre disponible: {{ dashboard.evaluation?.asOf | day }}</span></div>
      @if (dashboard.evaluation?.signalDetail; as signal) {
        <section class="panel" aria-labelledby="signal-target-title"><p class="eyebrow">ÚLTIMO CAMBIO DE SEÑAL: {{ signal.session | day }}</p><h2 id="signal-target-title">Objetivo de la estrategia</h2><p>Referencia del último cambio de objetivo. Solo se usa para nuevas operaciones cuando los datos están al día; un rebalanceo del patrimonio existente es distinto de una aportación nueva.</p>
          <div class="metrics-grid"><article class="metric"><p>World</p><strong>{{ signal.target.WORLD | ratio:true }}</strong></article><article class="metric"><p>S&amp;P 500</p><strong>{{ signal.target.SP500 | ratio:true }}</strong></article><article class="metric"><p>Nasdaq</p><strong>{{ signal.target.NASDAQ | ratio:true }}</strong></article><article class="metric"><p>Monetario</p><strong>{{ signal.target.CASH | ratio:true }}</strong></article></div>
          <p class="hint">Estrategia {{ signal.strategyId }} · Configuración {{ signal.configHash.slice(0, 12) }}</p>
        </section>
        <section class="panel" aria-labelledby="signal-conditions-title"><p class="eyebrow">CONDICIONES DEL MOTOR</p><h2 id="signal-conditions-title">Por qué tiene este objetivo</h2>
          <dl class="facts-grid"><div><dt>Núcleo seleccionado</dt><dd>{{ signal.selectedCore === 'WORLD' ? 'MSCI World' : 'S&P 500' }}</dd></div><div><dt>Volatilidad antes del ajuste</dt><dd>{{ signal.volatility | ratio }}</dd></div><div><dt>Escalón de corrección</dt><dd>{{ stageLabels[signal.correctionStage] }}</dd></div><div><dt>Bloqueo estructural</dt><dd>{{ signal.structuralLock ? 'Activo' : 'No activo' }}</dd></div><div><dt>Debilidad relativa del Nasdaq</dt><dd>{{ signal.nasdaqWeak ? 'Sí' : 'No' }}</dd></div><div><dt>Nasdaq · cierre</dt><dd>{{ signal.ndxCloseUsd | quantity }}</dd></div><div><dt>Nasdaq · MM200</dt><dd>{{ signal.ndxSma200Usd | quantity }}</dd></div><div><dt>Caída desde máximo de 756 sesiones</dt><dd>{{ signal.ndxDrawdown | ratio }}</dd></div><div><dt>Primera sesión para cursar la orden</dt><dd>{{ dashboard.evaluation?.executionNotBefore | day }}</dd></div><div><dt>Próxima aportación</dt><dd>{{ dashboard.nextContributionSession | day }}</dd></div></dl>
          <h3>Motivos del último cambio de objetivo</h3><ul class="reason-list">@for (reason of signal.reasonCodes; track $index) { <li>{{ reasonLabels[reason] ?? reason }}</li> } @empty { <li>Sin motivos adicionales registrados.</li> }</ul>
        </section>
      } @else { <p class="notice warning" role="status">No hay una señal calculable con los datos disponibles. Actualice el mercado antes de preparar operaciones.</p> }
      <p class="hint">V9 intenta alcanzar un 50 % en Nasdaq usando solo el núcleo disponible. Puede superar ese peso en correcciones. Si la volatilidad supera el 20 %, reduce la bolsa en un 25 %. El bloqueo estructural lleva todo el núcleo al monetario.</p>
    }
  `,
})
export class GlobalSignalsComponent {
  readonly store = inject(GlobalStore);
  readonly statusLabels = { CURRENT: 'Datos de mercado al día', STALE: 'Datos de mercado retrasados', UNAVAILABLE: 'Sin datos de mercado' };
  readonly stageLabels = ['Sin escalón', 'Corrección del 15 %', 'Corrección del 20 %', 'Corrección del 25 %'];
  readonly reasonLabels: Record<string, string> = {
    VOLATILITY_RISK_REDUCTION: 'La volatilidad supera el 20 % y se reduce un 25 % la exposición a bolsa.',
    CORRECTION_STAGE_INCREASED: 'Ha aumentado el escalón persistente de corrección Nasdaq.',
    NASDAQ_50_FROM_AVAILABLE_CORE: 'Se acerca el peso del Nasdaq al 50 % con la parte disponible del núcleo.',
    NASDAQ_RELATIVE_GUARD: 'El Nasdaq queda más de dos puntos por detrás del núcleo a 126 sesiones. Su peso provisional se limita al 50 %.',
    CORE_MOMENTUM_SWITCH: 'Cambio de núcleo por momentum relativo.',
    CORE_TREND_GATE_CHANGED: 'Ha cambiado el filtro de tendencia del núcleo.',
    SELECTED_CORE_BLOCKED: 'El núcleo seleccionado está por debajo de su MM200.',
    STRUCTURAL_LOCK: 'Bloqueo estructural activo.',
    STRUCTURAL_LOCK_ACTIVATED: 'Se ha activado el bloqueo estructural.',
    STRUCTURAL_LOCK_RELEASED: 'Se ha desbloqueado al recuperar Nasdaq su MM200 al cierre mensual.',
    ROLLING_HIGH_STAGE_RESET: 'Nasdaq alcanza su máximo de 756 sesiones y reinicia los escalones.',
    INITIAL_TARGET: 'Primer objetivo calculado.',
  };
}
