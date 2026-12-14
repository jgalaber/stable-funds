import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { GLOBAL_BLOCK_NAMES, GLOBAL_BLOCKS, type GlobalBlock, type GlobalOperation } from '@stable-funds/global';
import { ConfirmDialogComponent } from './confirm-dialog';
import { DayPipe, MoneyPipe, RatioPipe, cents, euroInput } from './format';
import { FocusOnChangeDirective } from './focus';
import { GlobalExecutionDialogComponent } from './global-execution-dialog';
import { GlobalPerformanceComponent } from './global-performance';
import { GlobalStore } from './global-store';
import { ResourceStateComponent } from './resource-state';
import type { Problem } from './store';

@Component({
  selector: 'app-global-analysis', standalone: true,
  imports: [FormsModule, RouterLink, DayPipe, MoneyPipe, RatioPipe, ResourceStateComponent, GlobalExecutionDialogComponent, GlobalPerformanceComponent, ConfirmDialogComponent, FocusOnChangeDirective],
  template: `
    <header class="page-heading"><div><p class="eyebrow">ANÁLISIS</p><h1>Patrimonio, pesos y rendimiento</h1><p>Lo que tiene frente a su objetivo. Los pasos a hacer están en <a routerLink="/resumen" class="text-link">Resumen</a>.</p></div><a routerLink="/resumen" class="button-link">Volver a los pasos</a></header>
    <app-resource-state [loading]="store.dashboard().loading" [error]="store.dashboard().error" />
    @if (store.dashboard().data; as dashboard) {
      <section class="metrics-grid" aria-label="Patrimonio y progreso global">
        <article class="metric metric-hero"><p>Patrimonio global</p><strong>{{ dashboard.performance.currentValueCents | money }}</strong><small>Requiere valoraciones de los bloques activos; stock picking sin acción seleccionada cuenta como 0 €. La reserva se suma aparte.</small></article>
        <article class="metric"><p>Total aportado</p><strong>{{ dashboard.performance.contributedCents | money }}</strong><small>Planes de meses empezados y lo ya ejecutado de los futuros.</small></article>
        <article class="metric"><p>Beneficio / pérdida</p><strong [class.negative]="dashboard.performance.profitCents !== null && dashboard.performance.profitCents < 0">{{ dashboard.performance.profitCents | money }}</strong><small>Sólo con patrimonio disponible.</small></article>
        <article class="metric"><p>Reserva stock picking</p><strong>{{ dashboard.performance.reservedStockCents | money }}</strong><small>Acumulada mientras no haya una acción seleccionada.</small></article>
      </section>

      <section class="panel" aria-labelledby="global-allocation-title"><div class="section-heading"><div><p class="eyebrow">PATRIMONIO Y PESOS · {{ dashboard.config.allocationVersion }}</p><h2 id="global-allocation-title">Su cartera frente al objetivo</h2></div></div><p>Registre el valor real de cada bloque activo. Sin valoraciones completas, pesos y desviaciones quedan sin calcular. Stock picking sin acción seleccionada equivale a 0 €.</p>
        <div class="table-scroll" tabindex="0" role="region" aria-label="Valoración y pesos por bloque"><table><thead><tr><th scope="col">Bloque</th><th scope="col" class="numeric">Valor</th><th scope="col">Fecha</th><th scope="col" class="numeric">Peso real</th><th scope="col" class="numeric">Objetivo</th><th scope="col" class="numeric">Objetivo EUR</th><th scope="col" class="numeric">Desviación</th><th scope="col">Acción</th></tr></thead><tbody>@for (valuation of dashboard.valuations; track valuation.block) { <tr><th scope="row">{{ blockNames[valuation.block] }}</th><td class="numeric">{{ valuation.valueCents | money }}</td><td>{{ valuation.asOf ? (valuation.asOf | day) : valuation.block === 'STOCK' && valuation.valueCents === 0 ? 'Sin acción seleccionada' : 'No disponible' }}</td><td class="numeric">{{ valuation.actualBps | ratio:true }}</td><td class="numeric">{{ valuation.targetBps | ratio:true }}</td><td class="numeric">{{ valuation.targetCents | money }}</td><td class="numeric">{{ valuation.deviationCents | money }}</td><td><button type="button" class="secondary" (click)="openValuation(valuation.block, valuation.valueCents)" [disabled]="store.busy()">Registrar valoración</button></td></tr> }</tbody></table></div>
      </section>

      <section class="panel" aria-labelledby="v3-rebalance-title"><div class="section-heading"><div><p class="eyebrow">BALANCEO DEL NÚCLEO V9</p><h2 id="v3-rebalance-title">Comprobación de desviaciones</h2></div><span class="badge">{{ dashboard.v3Rebalance.needed ? 'Revisar' : 'Informativo' }}</span></div>
        <p>La aportación mensual DCA100 es independiente. Esta revisión compara el patrimonio V9 existente, incluido monetario, con el objetivo actual del motor.</p>
        @if (!dashboard.v3Rebalance.available) { <p class="notice info">{{ dashboard.v3Rebalance.reason }}</p> }
        @else if (!dashboard.v3Rebalance.needed) { <p class="notice success">{{ dashboard.v3Rebalance.reason }}</p> }
        @else {
          <p class="notice warning" role="alert">Falta balancear el núcleo V9. Revise los traspasos estimados antes de hacer cualquier operación.</p>
          <p class="hint">Umbral: 2 puntos porcentuales o 100 €, el mayor. Valoraciones desde {{ dashboard.v3Rebalance.valuationAsOf | day }}. No se ha enviado ni registrado ningún traspaso.</p>
          <details><summary>Revisar rebalanceo propuesto</summary>
            <div class="table-scroll" tabindex="0" role="region" aria-label="Posiciones V9 frente al objetivo"><table><thead><tr><th scope="col">Activo</th><th scope="col" class="numeric">Actual</th><th scope="col" class="numeric">Objetivo</th><th scope="col" class="numeric">Desviación</th><th scope="col" class="numeric">Desviación %</th></tr></thead><tbody>@for (asset of v3Assets; track asset) { <tr><th scope="row">{{ coreNames[asset] }}</th><td class="numeric">{{ dashboard.v3Rebalance.current?.[asset] | money }}</td><td class="numeric">{{ dashboard.v3Rebalance.desired?.[asset] | money }}</td><td class="numeric">{{ dashboard.v3Rebalance.deviations?.[asset] | money }}</td><td class="numeric">{{ deviationBps(asset) | ratio:true }}</td></tr> }</tbody></table></div>
            @if (dashboard.v3Rebalance.transfers.length) { <div class="table-scroll" tabindex="0" role="region" aria-label="Traspasos V9 estimados"><table><thead><tr><th scope="col">Origen</th><th scope="col">Destino</th><th scope="col" class="numeric">Importe estimado</th></tr></thead><tbody>@for (transfer of dashboard.v3Rebalance.transfers; track $index) { <tr><td>{{ coreNames[transfer.from] }}</td><td>{{ coreNames[transfer.to] }}</td><td class="numeric">{{ transfer.amountCents | money }}</td></tr> }</tbody></table></div><p class="hint">Estimación antes de costes, impuestos y movimientos posteriores. Confirme saldos y fiscalidad; no es una orden automática.</p> }
          </details>
        }
      </section>

      <section class="panel" aria-labelledby="annual-review-title"><div class="section-heading"><div><p class="eyebrow">REVISIÓN ANUAL · {{ dashboard.annualReview.year }}</p><h2 id="annual-review-title">Reequilibrar aportando antes que vendiendo</h2></div>@if (dashboard.annualReview.available && dashboard.annualReview.operations.length) { <button type="button" class="secondary" (click)="openAnnualReview()" [disabled]="store.busy()">Crear operaciones pendientes…</button> }</div>
        <p class="hint">Las ventas de bitcoin se gestionan en <a routerLink="/cartera">Mi cartera</a>. Si supera su objetivo anual, el resto se equilibra por separado. El neto pendiente ya cuenta para V9.</p>
        @if (!dashboard.annualReview.available) { <p class="notice info">{{ dashboard.annualReview.reason || 'La revisión anual no está disponible con los datos actuales.' }}</p> } @else if (!dashboard.annualReview.operations.length) { <p class="empty-inline">No se proponen operaciones de reequilibrio.</p> } @else {
          <p class="notice warning">La propuesta no vende automáticamente. ETC, ETP y acciones pueden tener impacto fiscal; revise cada aviso.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Propuesta de revisión anual"><table><thead><tr><th scope="col">Bloque</th><th scope="col">Tipo / activo</th><th scope="col" class="numeric">Importe</th><th scope="col">Motivo y fiscalidad</th></tr></thead><tbody>@for (operation of dashboard.annualReview.operations; track $index) { <tr><th scope="row">{{ blockNames[operation.block] }}</th><td>{{ operation.type }} · {{ operation.asset }}</td><td class="numeric">{{ operation.amountCents | money }}</td><td>{{ operation.reason }}@if (operation.taxWarning) { <span class="badge warning-badge">Aviso fiscal</span> }</td></tr> }</tbody></table></div>
        }
        @if (dashboard.annualReview.contributionAlternativeCents; as alternative) { <details><summary>Cómo orientar los próximos aportes</summary><dl class="amount-list">@for (block of blockOrder; track block) { <div><dt>{{ blockNames[block] }}</dt><dd>{{ alternative[block] | money }}</dd></div> }</dl></details> }
        @if (unplannedOperations().length) { <h3>Operaciones creadas por revisiones</h3><p class="hint">No pertenecen al plan mensual; conservan su propio estado y ejecución.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Operaciones de revisión anual registradas"><table><thead><tr><th scope="col">Bloque / activo</th><th scope="col">Estado</th><th scope="col" class="numeric">Objetivo</th><th scope="col" class="numeric">Pendiente</th><th scope="col">Fecha</th><th scope="col">Acción</th></tr></thead><tbody>@for (operation of unplannedOperations(); track operation.id) { <tr><th scope="row">{{ blockNames[operation.block] }} · {{ operation.asset }}</th><td><span class="status-badge" [attr.data-status]="operation.status">{{ operationStatus[operation.status] }}</span></td><td class="numeric">{{ operation.targetCents | money }}</td><td class="numeric">{{ operation.remainingCents | money }}</td><td>{{ operation.notBefore | day }}</td><td><div class="operation-actions">@if (operation.status === 'PENDING' && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'submit')" [disabled]="store.busy()">Enviado</button> }@if ((operation.status === 'SUBMITTED' || operation.status === 'PARTIALLY_EXECUTED') && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'confirm')" [disabled]="store.busy()">Realizado</button> }@if (operation.status === 'SETTLED') { <button type="button" class="secondary" (click)="executionDialog().open(operation, 'correct')" [disabled]="store.busy()">Añadir corrección</button> }</div></td></tr> }</tbody></table></div> }
      </section>
      <app-global-performance />
    }

    <app-global-execution-dialog #globalExecutionDialog />
    <dialog #valuationDialog class="dialog" aria-labelledby="valuation-title" (cancel)="cancelDialog($event)"><h2 id="valuation-title" class="dialog-title">Registrar valoración de {{ valuationBlock ? blockNames[valuationBlock] : 'bloque' }}</h2><p>Añada el valor real observado y su fecha. No se estiman bloques sin datos.</p><form (ngSubmit)="saveValuation()" #valuationForm="ngForm"><div class="field"><label for="valuation-amount">Valor del bloque (EUR) *</label><input id="valuation-amount" name="amount" type="text" inputmode="decimal" [(ngModel)]="valuationAmount" required [disabled]="store.busy()"></div><div class="field"><label for="valuation-date">Fecha de valoración *</label><input id="valuation-date" name="date" type="date" [(ngModel)]="valuationDate" required [disabled]="store.busy()"></div>@if (valuationError(); as problem) { <p class="notice danger" role="alert" tabindex="-1" [focusOnChange]="problem"><strong>{{ problem.title }}</strong>{{ problem.message }}</p> }<div class="dialog-actions"><button type="button" class="secondary" (click)="valuationDialog.close()" [disabled]="store.busy()">Cancelar</button><button type="submit" class="primary" [disabled]="valuationForm.invalid || store.busy()">Guardar valoración</button></div></form></dialog>
    <app-confirm-dialog #annualDialog title="¿Crear las operaciones de la revisión anual?" body="Se añadirán operaciones pendientes al libro global. No se enviarán órdenes ni se ejecutarán ventas; cada operación deberá revisarse y registrarse individualmente." confirmLabel="Crear operaciones pendientes" [busy]="store.busy()" [error]="annualError()" (confirmed)="confirmAnnualReview()" />
  `,
})
export class GlobalAnalysisComponent {
  readonly store = inject(GlobalStore);
  private readonly executionDialogRef = viewChild.required<GlobalExecutionDialogComponent>('globalExecutionDialog');
  readonly executionDialog = () => this.executionDialogRef();
  private readonly valuationDialog = viewChild.required<ElementRef<HTMLDialogElement>>('valuationDialog');
  private readonly annualDialog = viewChild.required<ConfirmDialogComponent>('annualDialog');
  readonly operationStatus: Record<string, string> = { PENDING: 'Pendiente', SUBMITTED: 'Enviado · no ejecutado', PARTIALLY_EXECUTED: 'Parcialmente ejecutado', SETTLED: 'Liquidado', CANCELLED: 'Cancelado', FAILED: 'Fallido', SUPERSEDED: 'Sustituido' };
  readonly blockNames = GLOBAL_BLOCK_NAMES;
  private readonly blockOrder: readonly GlobalBlock[] = GLOBAL_BLOCKS;
  readonly v3Assets = ['WORLD', 'SP500', 'NASDAQ', 'CASH'] as const;
  readonly coreNames = { WORLD: 'MSCI World', SP500: 'S&P 500', NASDAQ: 'Nasdaq 100', CASH: 'Monetario' };
  deviationBps(asset: typeof this.v3Assets[number]): number | null {
    const review = this.store.dashboard().data?.v3Rebalance;
    return review?.deviations && review.equityCents ? Math.round(review.deviations[asset] / review.equityCents * 10000) : null;
  }
  valuationBlock: GlobalBlock | null = null; valuationAmount = ''; valuationDate = '';
  readonly valuationError = signal<Problem | null>(null);
  readonly annualError = signal<Problem | null>(null);

  unplannedOperations(): readonly GlobalOperation[] {
    return this.store.dashboard().data?.operations.filter(operation => operation.planId === null) ?? [];
  }
  openValuation(block: GlobalBlock, valueCents: number | null): void {
    this.valuationBlock = block; this.valuationAmount = valueCents === null ? '' : euroInput(valueCents); this.valuationDate = new Date().toISOString().slice(0, 10); this.valuationError.set(null);
    this.valuationDialog().nativeElement.showModal();
  }
  async saveValuation(): Promise<void> {
    if (!this.valuationBlock || this.store.busy()) return;
    const amountCents = cents(this.valuationAmount);
    if (amountCents === null || !this.valuationDate) { this.valuationError.set({ title: 'Revise la valoración. ', message: 'Indique un importe no negativo con hasta dos decimales y su fecha.' }); return; }
    if (await this.store.recordValuation({ block: this.valuationBlock, amountCents, effectiveAt: this.valuationDate })) this.valuationDialog().nativeElement.close();
    else this.valuationError.set({ title: 'No se ha guardado la valoración. ', message: this.store.mutationError() || 'Vuelva a intentarlo.' });
  }
  openAnnualReview(): void { this.annualError.set(null); this.annualDialog().open(); }
  async confirmAnnualReview(): Promise<void> {
    this.annualError.set(null);
    if (await this.store.confirmAnnualReview(this.store.dashboard().data?.annualReview.year)) this.annualDialog().close();
    else this.annualError.set({ title: 'No se ha creado la revisión. ', message: this.store.mutationError() || 'Vuelva a intentarlo.' });
  }
  cancelDialog(event: Event): void { if (this.store.busy()) event.preventDefault(); }
}
