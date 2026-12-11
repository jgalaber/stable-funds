import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PortfolioStore } from './store';
import { MoneyPipe, DayPipe, assets, assetNames, corePolicyNames } from './format';
import { ResourceStateComponent } from './resource-state';

@Component({
  selector: 'app-guidance', standalone: true,
  imports: [RouterLink, MoneyPipe, DayPipe, ResourceStateComponent],
  template: `
    <section class="panel guidance-panel" aria-labelledby="guidance-title">
      <div class="section-heading"><div><p class="eyebrow">SU SIGUIENTE PASO</p><h2 id="guidance-title">Qué tengo que hacer</h2></div><span class="badge">Análisis, no órdenes</span></div>
      <app-resource-state [loading]="store.guidance().loading" [error]="store.guidance().error" />
      @if (store.guidance().data; as g) {
        <p class="guidance-title">{{ g.title }}</p><p>{{ g.explanation }}</p>
        <dl class="facts-grid guidance-dates"><div><dt>Señal / cierre analizado</dt><dd>{{ g.asOf | day }}</dd></div><div><dt>No ejecutar antes de</dt><dd>{{ g.executionNotBefore | day }}</dd></div><div><dt>Sesión prevista del próximo paso</dt><dd>{{ g.dueSession | day }}</dd></div><div><dt>Importe indicado por el motor</dt><dd>{{ g.amountCents | money }}</dd></div></dl>
        @if (g.instructions.length) { <ol class="guidance-instructions">@for (instruction of g.instructions; track $index) { <li>{{ instruction }}</li> }</ol> }
        @if (g.kind === 'PENDING') { <p class="notice warning">Hay movimientos pendientes. No duplique aportes o traspasos: registre su confirmación cuando disponga de ella.</p> }
        @if (g.kind === 'DATA_UNAVAILABLE') { <p class="notice warning">Sin datos completos no hay importes ejecutables. El capital planificado no se convierte en una orden.</p> }
        @if (g.allocation; as allocation) {
          <h3>{{ g.kind === 'INITIAL_INVESTMENT' ? 'Estructura de la inversión inicial' : 'Destino del dinero indicado' }}</h3>
          <dl class="amount-list guidance-allocation">@for (asset of assets; track asset) { <div><dt><span class="asset-dot" [attr.data-asset]="asset" aria-hidden="true"></span>{{ names[asset] }}</dt><dd>{{ allocation[asset] | money }}</dd></div> }</dl>
        }
        @if (g.transfers.length) {
          <div class="table-scroll" tabindex="0" role="region" aria-label="Plan informativo de traspasos"><table><caption>Plan informativo · no enviado al bróker</caption><thead><tr><th scope="col">Origen</th><th scope="col">Destino</th><th scope="col" class="numeric">Importe</th></tr></thead><tbody>@for (transfer of g.transfers; track $index) { <tr><th scope="row">{{ names[transfer.from] }}</th><td>{{ names[transfer.to] }}</td><td class="numeric">{{ transfer.amountCents | money }}</td></tr> }</tbody></table></div>
        }
        <p class="hint">Política de núcleo: <strong>{{ policies[g.corePolicy] }}</strong>. Núcleo seleccionado por el motor local: <strong>{{ g.selectedCore ? names[g.selectedCore] : 'No disponible' }}</strong>. La exposición al Nasdaq y las defensas siguen la señal V3; elegir un núcleo no las sustituye.</p>
        @if (g.reasons.length) { <details><summary>Por qué este paso</summary><ul class="source-list">@for (reason of g.reasons; track $index) { <li>{{ reason }}</li> }</ul>@if (g.signalId) { <p class="hint break-anywhere">Señal: {{ g.signalId }}</p> }</details> }
        <div class="guidance-actions">
          @if (g.mode === 'MANUAL') {
            <a routerLink="/movimientos" class="primary button-link">Ir al libro manual</a>
            <a routerLink="/movimientos" [queryParams]="{ action: 'CONTRIBUTION' }" class="text-link">Registrar aporte</a>
            <a routerLink="/movimientos" [queryParams]="{ action: 'TRANSFER_REQUESTED' }" class="text-link">Registrar solicitud de traspaso</a>
            <a routerLink="/movimientos" [queryParams]="{ action: 'TRANSFER_CONFIRMED' }" class="text-link">Registrar confirmación</a>
          } @else { <a routerLink="/movimientos" class="text-link">Consultar movimientos simulados →</a><p class="hint">Esta es una cartera PAPER: sus compras y aportaciones son virtuales, no operaciones personales.</p> }
        </div>
        <details class="day-zero" open><summary>Día cero: plan y hechos registrados</summary>
          <dl class="facts-grid"><div><dt>Fecha planificada</dt><dd>{{ g.dayZero.plannedSession | day }}</dd></div><div><dt>Capital inicial planificado</dt><dd>{{ g.dayZero.plannedCapitalCents | money }}</dd></div><div><dt>{{ g.mode === 'PAPER' ? 'Primer ingreso simulado' : 'Primer ingreso / saldo registrado' }}</dt><dd>{{ g.dayZero.recordedSession | day }}</dd></div><div><dt>Capital de ese registro</dt><dd>{{ g.dayZero.recordedCapitalCents | money }}</dd></div><div><dt>{{ g.mode === 'PAPER' ? 'Primera inversión simulada' : 'Primera inversión confirmada / valorada' }}</dt><dd>{{ g.dayZero.investmentSession | day }}</dd></div><div><dt>Importe de primera inversión</dt><dd>{{ g.dayZero.investedAmountCents | money }}</dd></div><div><dt>Inversión inicial</dt><dd>{{ g.dayZero.initialInvestmentConfirmed ? (g.mode === 'PAPER' ? 'Registrada en simulación' : 'Consta en el libro') : 'Sin inversión confirmada' }}</dd></div></dl>
          <p class="hint">El plan no prueba que se haya ingresado o invertido dinero. Un aporte a Monetario EUR no confirma por sí solo una compra en fondos de riesgo. El patrimonio de cartera procede del libro {{ g.mode === 'PAPER' ? 'virtual' : 'manual' }}, no del capital planificado.</p>
        </details>
      }
      <p class="hint guidance-disclaimer">El navegador analiza los cierres disponibles al abrir y actualizar los datos. Con la ventana cerrada no hay análisis, avisos ni Telegram. No automatiza su dinero, no envía órdenes reales ni confirma operaciones bancarias. Las fechas respetan el calendario y la ejecución no anterior a la sesión siguiente; registre solo hechos que usted haya realizado.</p>
    </section>
  `,
})
export class GuidanceComponent {
  readonly store = inject(PortfolioStore); readonly assets = assets; readonly names = assetNames; readonly policies = corePolicyNames;
}
