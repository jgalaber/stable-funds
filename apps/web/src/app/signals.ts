import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PortfolioStore } from './store';
import { MoneyPipe, RatioPipe, DayPipe, assets, assetNames } from './format';
import { ResourceStateComponent } from './resource-state';
@Component({
  selector: 'app-signals', standalone: true,
  imports: [RouterLink, MoneyPipe, RatioPipe, DayPipe, ResourceStateComponent],
  template: `
    <header class="page-heading"><div><p class="eyebrow">DECISIONES AUDITABLES</p><h1>Señales y planes</h1><p>Un cambio de objetivo no es una orden ejecutada.</p></div></header>
    <section class="panel"><div class="section-heading"><h2>Planes de traspaso</h2><a routerLink="/carteras/movimientos" class="text-link">Ir al libro de movimientos →</a></div>
      <app-resource-state [loading]="store.plans().loading" [error]="store.plans().error" />
      @if (store.plans().data; as plans) {
        @for (plan of plans; track plan.id) {
          <article class="plan" [class.superseded]="plan.superseded"><div class="section-heading"><div><h3>Valoración · {{ plan.valuationAsOf | day }}</h3><p class="hint break-anywhere">Plan {{ plan.id }} · Señal {{ plan.signalId }}</p></div><span class="badge" [class.warning-badge]="plan.status !== 'ESTIMATED'">{{ plan.superseded ? 'Sustituido' : planStatus[plan.status] }}</span></div>
            @if (plan.status === 'ESTIMATED') { <p class="notice warning">Plan estimado, no confirmado. Los importes deben reconciliarse con saldos y valores liquidativos reales antes de registrar una ejecución.</p> }
            @if (plan.status === 'BLOCKED_PENDING') { <p class="notice warning">Movimiento pendiente. No se supone cancelado ni se duplica su importe. {{ plan.blockedReason }}</p> }
            @if (plan.status === 'DATA_UNAVAILABLE') { <p class="notice warning">No hay datos suficientes para proponer importes. {{ plan.blockedReason }}</p> }
            @if (plan.transfers.length) { <div class="table-scroll" tabindex="0" role="region" aria-label="Transferencias estimadas"><table><caption class="sr-only">Origen, destino e importe de cada traspaso</caption><thead><tr><th scope="col">Origen</th><th scope="col">Destino</th><th scope="col" class="numeric">Importe</th><th scope="col">Estado</th></tr></thead><tbody>@for (transfer of plan.transfers; track $index) { <tr><td>{{ names[transfer.from] }}</td><td>{{ names[transfer.to] }}</td><td class="numeric">{{ transfer.amountCents | money }}</td><td>{{ plan.superseded ? 'Sustituido' : planStatus[plan.status] }}</td></tr> }</tbody></table></div> }
            @else { <p class="empty-inline">Este plan no contiene transferencias ejecutables.</p> }
          </article>
        } @empty { <div class="empty"><h3>No hay planes de traspaso</h3><p>Los planes aparecen cuando el motor local registra un cambio de objetivo y dispone de una valoración consistente.</p></div> }
      }
    </section>
    <section class="panel"><div class="section-heading"><div><p class="eyebrow">HISTORIAL</p><h2>Señales del motor local</h2></div></div>
      <app-resource-state [loading]="store.signals().loading" [error]="store.signals().error" />
      @if (store.signals().data; as page) {
        <div class="table-scroll" tabindex="0" role="region" aria-label="Historial paginado de señales"><table><caption class="sr-only">Señales con fecha, pesos, motivos y configuración</caption><thead><tr><th scope="col">Sesión</th>@for (asset of assets; track asset) { <th scope="col" class="numeric">{{ names[asset] }}</th> }<th scope="col">Motivos</th><th scope="col">Auditoría</th></tr></thead><tbody>
          @for (signal of page.items; track signal.id) { <tr><th scope="row">{{ signal.session | day }}</th>@for (asset of assets; track asset) { <td class="numeric">{{ signal.target[asset] | ratio:true }}</td> }<td><ul class="reason-list">@for (reason of signal.reasonCodes; track $index) { <li>{{ reason }}</li> }</ul></td><td class="audit-cell"><details><summary>Identificadores</summary><p class="break-anywhere">Señal: {{ signal.id }}</p><p class="break-anywhere">Config: {{ signal.configHash }}</p></details></td></tr> }
        </tbody></table></div>
        @if (page.total === 0) { <div class="empty"><h3>Sin señales</h3><p>No se ha registrado todavía ningún objetivo. No se genera una señal a partir de datos incompletos.</p></div> }
        <div class="pagination"><p>{{ page.total }} señales · Mostrando {{ page.total ? page.offset + 1 : 0 }}–{{ page.offset + page.items.length }}</p><div><button type="button" class="secondary" (click)="store.loadSignals(previous(page.offset, page.limit))" [disabled]="page.offset === 0">Anterior</button><button type="button" class="secondary" (click)="store.loadSignals(page.offset + page.limit)" [disabled]="page.offset + page.limit >= page.total">Siguiente</button></div></div>
      }
    </section>
  `,
})
export class SignalsComponent {
  readonly store = inject(PortfolioStore); readonly assets = assets; readonly names = assetNames;
  readonly planStatus = { ESTIMATED: 'Estimado · No confirmado', BLOCKED_PENDING: 'Bloqueado · Pendiente', DATA_UNAVAILABLE: 'Datos no disponibles' };
  previous(offset: number, limit: number): number { return Math.max(0, offset - limit); }
}
