import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { GlobalBlock, GlobalOperation } from '@stable-funds/global';
import { ConfirmDialogComponent } from './confirm-dialog';
import { DayPipe, MoneyPipe, QuantityPipe, RatioPipe, cents, euroInput } from './format';
import { FocusOnChangeDirective } from './focus';
import { GlobalExecutionDialogComponent } from './global-execution-dialog';
import { GlobalPerformanceComponent } from './global-performance';
import { GlobalStore } from './global-store';
import { ResourceStateComponent } from './resource-state';
import type { Problem } from './store';

@Component({
  selector: 'app-global-overview', standalone: true,
  imports: [FormsModule, RouterLink, DayPipe, MoneyPipe, QuantityPipe, RatioPipe, ResourceStateComponent, GlobalExecutionDialogComponent, GlobalPerformanceComponent, ConfirmDialogComponent, FocusOnChangeDirective],
  template: `
    <header class="page-heading"><div><p class="eyebrow">GLOBAL_PORTFOLIO_V1 · LIBRO LOCAL</p><h1>Su plan global, paso a paso</h1><p>Primero la próxima acción; después el patrimonio, los pesos y el análisis.</p></div><a routerLink="/instrumentos" class="button-link">Configurar instrumentos</a></header>
    <app-resource-state [loading]="store.dashboard().loading" [error]="store.dashboard().error" />
    @if (store.dashboard().data; as dashboard) {
      <div class="context-row"><span class="badge">GLOBAL · Cartera real registrada</span><span class="context-text">V3_N15 congelado dentro del bloque V3 · Las carteras PAPER permanecen separadas en el área V3.</span></div>
      <div class="data-strip" [class.warning-strip]="dashboard.dataStatus !== 'CURRENT'" role="status"><span class="status-dot" aria-hidden="true"></span><strong>{{ statusLabels[dashboard.dataStatus] }}</strong><span>Última señal: {{ dashboard.lastSignalSession | day }}</span><span>Próxima aportación: {{ dashboard.nextContributionSession | day }}</span></div>
      @if (dashboard.dataStatus !== 'CURRENT') { <p class="notice warning">Los datos de mercado no están completos o actualizados. No se inventan señales, precios ni valoraciones.</p> }

      <section class="panel global-next" aria-labelledby="next-action-title"><p class="eyebrow">PRÓXIMA ACCIÓN</p><h2 id="next-action-title">{{ nextAction().title }}</h2><p>{{ nextAction().detail }}</p>
        @if (nextAction().operation; as operation) {
          <div class="guidance-actions"><span class="badge">{{ operation.block }} · {{ operation.targetCents | money }}</span>@if (operation.status === 'PENDING' && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'submit')" [disabled]="store.busy()">Marcar como enviado</button> } @else if ((operation.status === 'SUBMITTED' || operation.status === 'PARTIALLY_EXECUTED') && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'confirm')" [disabled]="store.busy()">Registrar realizado</button> }</div>
        } @else if (!dashboard.plan) {
          <form class="period-form" (ngSubmit)="createPlan()" #planForm="ngForm"><div class="field"><label for="plan-month">Mes del plan</label><input id="plan-month" name="month" type="month" [(ngModel)]="month" required [disabled]="store.busy()"></div><button type="submit" class="primary" [disabled]="planForm.invalid || store.busy()">Preparar plan de cinco pasos</button></form>
        } @else { <a routerLink="/instrumentos" class="text-link">Revisar instrumentos y aportación →</a> }
        <p class="hint">Preparar o registrar un paso no envía dinero ni órdenes. Sólo guarda sus datos en este navegador.</p>
      </section>

      <section class="metrics-grid" aria-label="Patrimonio y progreso global">
        <article class="metric metric-hero"><p>Patrimonio global</p><strong>{{ dashboard.performance.currentValueCents | money }}</strong><small>Requiere valoraciones completas; nunca se supone un valor cero.</small></article>
        <article class="metric"><p>Total aportado</p><strong>{{ dashboard.performance.contributedCents | money }}</strong><small>Aportes y ejecuciones reconocidos por el libro.</small></article>
        <article class="metric"><p>Beneficio / pérdida</p><strong [class.negative]="dashboard.performance.profitCents !== null && dashboard.performance.profitCents < 0">{{ dashboard.performance.profitCents | money }}</strong><small>Sólo con patrimonio actual disponible.</small></article>
        <article class="metric"><p>Pasos completados</p><strong>{{ dashboard.completedCount }}</strong><small>{{ dashboard.pendingCount }} pendientes o en curso.</small></article>
        <article class="metric"><p>Pendiente por ejecutar</p><strong>{{ dashboard.performance.pendingCents | money }}</strong><small>No incluye una ejecución que sólo esté enviada.</small></article>
        <article class="metric"><p>Reserva stock picking</p><strong>{{ dashboard.performance.reservedStockCents | money }}</strong><small>Acumulada mientras no haya una acción seleccionada.</small></article>
      </section>

      <section class="panel" aria-labelledby="monthly-plan-title"><div class="section-heading"><div><p class="eyebrow">PLAN MENSUAL · CINCO BLOQUES</p><h2 id="monthly-plan-title">{{ dashboard.plan ? 'Plan de ' + dashboard.plan.month : 'Todavía no hay un plan mensual' }}</h2></div>@if (dashboard.plan) { <span class="badge">{{ planStatus[dashboard.plan.status] }}</span> }</div>
        @if (dashboard.plan; as plan) {
          <div class="global-progress"><div><span>Ejecutado: <strong>{{ plan.executedCents | money }}</strong> de {{ plan.totalCents | money }}</span><span>Pendiente: {{ plan.pendingCents | money }}</span></div><progress [max]="plan.totalCents || 1" [value]="plan.executedCents" [attr.aria-label]="'Progreso del plan de ' + plan.month">{{ plan.totalCents ? plan.executedCents / plan.totalCents * 100 : 0 }}%</progress><p class="hint">{{ (plan.totalCents ? plan.executedCents / plan.totalCents : 0) | ratio }} ejecutado. Enviado no cuenta como realizado.</p></div>
          <ol class="global-plan-grid">
            @for (block of blocks; track block.id) {
              <li class="plan-step"><div class="step-heading"><span class="step-number" aria-hidden="true">{{ $index + 1 }}</span><div><h3>{{ block.name }}</h3><p>{{ plan.blockTargets[block.id] | money }} · {{ dashboard.config.weightsBps[block.id] | ratio:true }}</p></div></div><p class="hint">{{ block.description }}</p>
                @if (block.id === 'STOCK' && plan.reservedStockCents > 0) { <p class="notice info">Reserva acumulada: <strong>{{ plan.reservedStockCents | money }}</strong>. No se ha elegido una acción ni inventado una compra.</p> }
                @for (operation of operationsFor(block.id); track operation.id) {
                  <article class="operation-card"><div class="operation-heading"><div><span class="status-badge" [attr.data-status]="operation.status">{{ operationStatus[operation.status] }}</span><h4>{{ operation.type }} · {{ operation.asset }}</h4></div><strong>{{ operation.targetCents | money }}</strong></div>
                    <p>{{ operation.reason }}</p>
                    @if (instrumentFor(operation); as instrument) { <dl class="operation-facts"><div><dt>Instrumento</dt><dd>{{ instrument.name }}</dd></div><div><dt>Entidad</dt><dd>{{ instrument.entity }}</dd></div><div><dt>ISIN</dt><dd class="break-anywhere">{{ instrument.isin }}</dd></div></dl> } @else { <p class="notice warning">Instrumento no configurado o no confirmado. Este paso no es ejecutable. <a routerLink="/instrumentos">Configurar instrumento</a>.</p> }
                    <dl class="operation-facts"><div><dt>No antes de</dt><dd>{{ operation.notBefore | day }}</dd></div><div><dt>Señal</dt><dd>{{ operation.signalSession | day }}</dd></div><div><dt>Ejecutado / pendiente</dt><dd>{{ operation.executedCents | money }} / {{ operation.remainingCents | money }}</dd></div><div><dt>Liquidación prevista</dt><dd>{{ operation.settlementDue | day }}</dd></div></dl>
                    @if (operation.failureReason) { <p class="notice danger">{{ operation.failureReason }}</p> }
                    <div class="operation-actions">
                      @if (operation.status === 'PENDING' && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'submit')" [disabled]="store.busy()">Enviado</button><button type="button" class="secondary" (click)="openStatus(operation, 'cancel')" [disabled]="store.busy()">Cancelar</button> }
                      @if ((operation.status === 'SUBMITTED' || operation.status === 'PARTIALLY_EXECUTED') && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'confirm')" [disabled]="store.busy()">Realizado</button><button type="button" class="secondary" (click)="openStatus(operation, 'fail')" [disabled]="store.busy()">Marcar fallida</button> }
                      @if (operation.status === 'SETTLED') { <button type="button" class="secondary" (click)="executionDialog().open(operation, 'correct')" [disabled]="store.busy()">Añadir corrección</button> }
                    </div>
                    @if (operation.executions.length) { <details><summary>Historial inmutable ({{ operation.executions.length }})</summary><div class="table-scroll" tabindex="0" role="region" aria-label="Ejecuciones registradas"><table><thead><tr><th scope="col">Fecha</th><th scope="col" class="numeric">Importe</th><th scope="col">Unidades</th><th scope="col" class="numeric">Precio</th><th scope="col" class="numeric">Comisiones</th><th scope="col">Notas</th></tr></thead><tbody>@for (execution of operation.executions; track execution.id) { <tr><th scope="row">{{ execution.effectiveAt | day }}</th><td class="numeric">{{ execution.amountCents | money }}</td><td>{{ execution.units || 'No disponible' }}</td><td class="numeric">{{ execution.price | quantity }}</td><td class="numeric">{{ execution.feesCents | money }}</td><td>{{ execution.notes || '—' }}</td></tr> }</tbody></table></div><p class="hint">No hay edición destructiva: las correcciones se añaden como nuevos registros.</p></details> }
                  </article>
                } @empty { @if (!(block.id === 'STOCK' && plan.reservedStockCents > 0)) { <p class="empty-inline">Sin operación ejecutable. Revise el motivo y la configuración antes de actuar.</p> } }
              </li>
            }
          </ol>
        } @else { <p class="empty-inline">Use «Preparar plan de cinco pasos» en la próxima acción. El motor creará únicamente operaciones justificadas por la configuración y la señal disponibles.</p> }
      </section>

      <section class="panel" aria-labelledby="global-allocation-title"><div class="section-heading"><div><p class="eyebrow">PATRIMONIO Y PESOS</p><h2 id="global-allocation-title">Objetivo frente a realidad</h2></div><span class="badge">Revisión, no venta automática</span></div><p>Las desviaciones y los pesos reales sólo aparecen cuando existen valoraciones suficientes.</p>
        <div class="table-scroll" tabindex="0" role="region" aria-label="Valoración y pesos por bloque"><table><thead><tr><th scope="col">Bloque</th><th scope="col" class="numeric">Valor</th><th scope="col">Fecha</th><th scope="col" class="numeric">Peso real</th><th scope="col" class="numeric">Objetivo</th><th scope="col" class="numeric">Objetivo EUR</th><th scope="col" class="numeric">Desviación</th><th scope="col">Acción</th></tr></thead><tbody>@for (valuation of dashboard.valuations; track valuation.block) { <tr><th scope="row">{{ blockNames[valuation.block] }}</th><td class="numeric">{{ valuation.valueCents | money }}</td><td>{{ valuation.asOf | day }}</td><td class="numeric">{{ valuation.actualBps | ratio:true }}</td><td class="numeric">{{ valuation.targetBps | ratio:true }}</td><td class="numeric">{{ valuation.targetCents | money }}</td><td class="numeric">{{ valuation.deviationCents | money }}</td><td><button type="button" class="secondary" (click)="openValuation(valuation.block, valuation.valueCents)" [disabled]="store.busy()">Registrar valoración</button></td></tr> }</tbody></table></div>
      </section>

      <section class="panel" aria-labelledby="annual-review-title"><div class="section-heading"><div><p class="eyebrow">REVISIÓN ANUAL · {{ dashboard.annualReview.year }}</p><h2 id="annual-review-title">Alternativa con aportes antes que ventas</h2></div>@if (dashboard.annualReview.available && dashboard.annualReview.operations.length) { <button type="button" class="secondary" (click)="openAnnualReview()" [disabled]="store.busy()">Crear operaciones pendientes…</button> }</div>
        @if (!dashboard.annualReview.available) { <p class="notice info">{{ dashboard.annualReview.reason || 'La revisión anual no está disponible con los datos actuales.' }}</p> } @else if (!dashboard.annualReview.operations.length) { <p class="empty-inline">No se proponen operaciones de rebalanceo.</p> } @else {
          <p class="notice warning">La propuesta no vende automáticamente. ETC, ETP y acciones pueden tener impacto fiscal; revise cada aviso.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Propuesta de revisión anual"><table><thead><tr><th scope="col">Bloque</th><th scope="col">Tipo / activo</th><th scope="col" class="numeric">Importe</th><th scope="col">Motivo y fiscalidad</th></tr></thead><tbody>@for (operation of dashboard.annualReview.operations; track $index) { <tr><th scope="row">{{ blockNames[operation.block] }}</th><td>{{ operation.type }} · {{ operation.asset }}</td><td class="numeric">{{ operation.amountCents | money }}</td><td>{{ operation.reason }}@if (operation.taxWarning) { <span class="badge warning-badge">Aviso fiscal</span> }</td></tr> }</tbody></table></div>
        }
        @if (dashboard.annualReview.contributionAlternativeCents; as alternative) { <details><summary>Cómo orientar los próximos aportes</summary><dl class="amount-list">@for (block of blocks; track block.id) { <div><dt>{{ block.name }}</dt><dd>{{ alternative[block.id] | money }}</dd></div> }</dl></details> }
        @if (unplannedOperations().length) { <h3>Operaciones creadas por revisiones</h3><p class="hint">No pertenecen al plan mensual; conservan su propio estado y ejecución.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Operaciones de revisión anual registradas"><table><thead><tr><th scope="col">Bloque / activo</th><th scope="col">Estado</th><th scope="col" class="numeric">Objetivo</th><th scope="col" class="numeric">Pendiente</th><th scope="col">Fecha</th><th scope="col">Acción</th></tr></thead><tbody>@for (operation of unplannedOperations(); track operation.id) { <tr><th scope="row">{{ blockNames[operation.block] }} · {{ operation.asset }}</th><td><span class="status-badge" [attr.data-status]="operation.status">{{ operationStatus[operation.status] }}</span></td><td class="numeric">{{ operation.targetCents | money }}</td><td class="numeric">{{ operation.remainingCents | money }}</td><td>{{ operation.notBefore | day }}</td><td><div class="operation-actions">@if (operation.status === 'PENDING' && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'submit')" [disabled]="store.busy()">Enviado</button> }@if ((operation.status === 'SUBMITTED' || operation.status === 'PARTIALLY_EXECUTED') && operation.instrumentId) { <button type="button" class="primary" (click)="executionDialog().open(operation, 'confirm')" [disabled]="store.busy()">Realizado</button> }@if (operation.status === 'SETTLED') { <button type="button" class="secondary" (click)="executionDialog().open(operation, 'correct')" [disabled]="store.busy()">Añadir corrección</button> }</div></td></tr> }</tbody></table></div> }
      </section>
      <app-global-performance />
    }

    <app-global-execution-dialog #globalExecutionDialog />
    <dialog #valuationDialog class="dialog" aria-labelledby="valuation-title" (cancel)="cancelDialog($event)"><h2 id="valuation-title" class="dialog-title">Registrar valoración de {{ valuationBlock ? blockNames[valuationBlock] : 'bloque' }}</h2><p>Añada el valor real observado y su fecha. No se estiman bloques sin datos.</p><form (ngSubmit)="saveValuation()" #valuationForm="ngForm"><div class="field"><label for="valuation-amount">Valor del bloque (EUR) *</label><input id="valuation-amount" name="amount" type="text" inputmode="decimal" [(ngModel)]="valuationAmount" required [disabled]="store.busy()"></div><div class="field"><label for="valuation-date">Fecha de valoración *</label><input id="valuation-date" name="date" type="date" [(ngModel)]="valuationDate" required [disabled]="store.busy()"></div>@if (valuationError(); as problem) { <p class="notice danger" role="alert" tabindex="-1" [focusOnChange]="problem"><strong>{{ problem.title }}</strong>{{ problem.message }}</p> }<div class="dialog-actions"><button type="button" class="secondary" (click)="valuationDialog.close()" [disabled]="store.busy()">Cancelar</button><button type="submit" class="primary" [disabled]="valuationForm.invalid || store.busy()">Guardar valoración</button></div></form></dialog>
    <dialog #statusDialog class="dialog" aria-labelledby="status-title" (cancel)="cancelDialog($event)"><h2 id="status-title" class="dialog-title">{{ statusMode === 'cancel' ? 'Cancelar operación' : 'Marcar operación como fallida' }}</h2><p>El cambio de estado conserva el historial. Indique un motivo concreto.</p><form (ngSubmit)="saveStatus()" #statusForm="ngForm"><div class="field"><label for="status-reason">Motivo *</label><input id="status-reason" name="reason" type="text" [(ngModel)]="statusReason" required [disabled]="store.busy()"></div>@if (statusError()) { <p class="notice danger" role="alert">{{ statusError() }}</p> }<div class="dialog-actions"><button type="button" class="secondary" (click)="statusDialog.close()" [disabled]="store.busy()">Volver</button><button type="submit" class="primary" [disabled]="statusForm.invalid || store.busy()">Guardar estado</button></div></form></dialog>
    <app-confirm-dialog #annualDialog title="¿Crear las operaciones de la revisión anual?" body="Se añadirán operaciones pendientes al libro global. No se enviarán órdenes ni se ejecutarán ventas; cada operación deberá revisarse y registrarse individualmente." confirmLabel="Crear operaciones pendientes" [busy]="store.busy()" [error]="annualError()" (confirmed)="confirmAnnualReview()" />
  `,
})
export class GlobalOverviewComponent {
  readonly store = inject(GlobalStore);
  private readonly executionDialogRef = viewChild.required<GlobalExecutionDialogComponent>('globalExecutionDialog');
  readonly executionDialog = () => this.executionDialogRef();
  private readonly valuationDialog = viewChild.required<ElementRef<HTMLDialogElement>>('valuationDialog');
  private readonly statusDialog = viewChild.required<ElementRef<HTMLDialogElement>>('statusDialog');
  private readonly annualDialog = viewChild.required<ConfirmDialogComponent>('annualDialog');
  readonly statusLabels = { CURRENT: 'Datos actualizados', STALE: 'Datos retrasados', UNAVAILABLE: 'Datos no disponibles' };
  readonly planStatus = { FORECAST: 'Previsión', OPEN: 'En curso', COMPLETE: 'Completado' };
  readonly operationStatus = { PENDING: 'Pendiente', SUBMITTED: 'Enviado · no ejecutado', PARTIALLY_EXECUTED: 'Parcialmente ejecutado', SETTLED: 'Liquidado', CANCELLED: 'Cancelado', FAILED: 'Fallido', SUPERSEDED: 'Sustituido' };
  readonly blocks = [
    { id: 'V3', name: 'Núcleo V3_N15', description: 'El 60 % sigue el objetivo y las defensas del motor V3 congelado.' },
    { id: 'STOCK', name: 'Stock picking', description: 'Una acción configurada manualmente o reserva acumulada si no hay selección.' },
    { id: 'HEALTHCARE', name: 'Salud', description: 'Permanece pendiente hasta configurar un instrumento válido.' },
    { id: 'GOLD', name: 'Oro', description: 'Operación del instrumento configurado, con aviso fiscal cuando corresponda.' },
    { id: 'BITCOIN', name: 'Bitcoin', description: 'La asignación pequeña se registra sin suavizar su riesgo ni inventar precios.' },
  ] as const;
  readonly blockNames: Record<GlobalBlock, string> = { V3: 'Núcleo V3', STOCK: 'Stock picking', HEALTHCARE: 'Salud', GOLD: 'Oro', BITCOIN: 'Bitcoin' };
  month = new Date().toISOString().slice(0, 7);
  valuationBlock: GlobalBlock | null = null; valuationAmount = ''; valuationDate = '';
  readonly valuationError = signal<Problem | null>(null);
  private statusOperation: GlobalOperation | null = null;
  statusMode: 'cancel' | 'fail' = 'cancel'; statusReason = '';
  readonly statusError = signal('');
  readonly annualError = signal<Problem | null>(null);
  readonly nextAction = computed(() => {
    const dashboard = this.store.dashboard().data;
    if (!dashboard) return { title: 'Abriendo el plan global', detail: 'Los datos se leen de IndexedDB.', operation: null };
    const operation = dashboard.operations.find(item => item.status === 'SUBMITTED' || item.status === 'PARTIALLY_EXECUTED') ?? dashboard.operations.find(item => item.status === 'PENDING') ?? null;
    if (operation) {
      const action = operation.status !== 'PENDING' ? 'registrar la ejecución' : operation.instrumentId ? 'revisar y enviar' : 'completar datos o instrumento';
      return { title: `${this.blockNames[operation.block]}: ${action}`, detail: `${operation.reason} Importe objetivo: ${euroInput(operation.targetCents)} EUR. Fecha no anterior a ${operation.notBefore}.`, operation };
    }
    if (!dashboard.plan) return { title: 'Prepare su primer plan mensual', detail: `La aportación configurada es ${euroInput(dashboard.config.monthlyTotalCents)} EUR. Se repartirá con los pesos fijos 60 / 18 / 10 / 10 / 2.`, operation: null };
    if (dashboard.plan.status === 'COMPLETE') return { title: 'El plan mensual está completado', detail: 'Revise el patrimonio o prepare el siguiente mes cuando corresponda.', operation: null };
    return { title: 'Hay pasos que requieren configuración o datos', detail: 'Revise los avisos de cada bloque. Los instrumentos ausentes y las valoraciones desconocidas permanecen sin resolver.', operation: null };
  });

  operationsFor(block: GlobalBlock): readonly GlobalOperation[] {
    const dashboard = this.store.dashboard().data;
    return dashboard?.operations.filter(operation => operation.block === block && operation.planId === dashboard.plan?.id) ?? [];
  }
  unplannedOperations(): readonly GlobalOperation[] {
    return this.store.dashboard().data?.operations.filter(operation => operation.planId === null) ?? [];
  }
  instrumentFor(operation: GlobalOperation) { return this.store.instruments().find(instrument => instrument.id === operation.instrumentId) ?? null; }
  async createPlan(): Promise<void> { if (this.month) await this.store.createMonthlyPlan(this.month); }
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
  openStatus(operation: GlobalOperation, mode: 'cancel' | 'fail'): void {
    this.statusOperation = operation; this.statusMode = mode; this.statusReason = ''; this.statusError.set(''); this.statusDialog().nativeElement.showModal();
  }
  async saveStatus(): Promise<void> {
    if (!this.statusOperation || !this.statusReason.trim() || this.store.busy()) return;
    const saved = this.statusMode === 'cancel' ? await this.store.cancelOperation(this.statusOperation.id, this.statusReason.trim()) : await this.store.failOperation(this.statusOperation.id, this.statusReason.trim());
    if (saved) this.statusDialog().nativeElement.close(); else this.statusError.set(this.store.mutationError() || 'No se ha podido cambiar el estado.');
  }
  cancelDialog(event: Event): void { if (this.store.busy()) event.preventDefault(); }
  openAnnualReview(): void { this.annualError.set(null); this.annualDialog().open(); }
  async confirmAnnualReview(): Promise<void> {
    this.annualError.set(null);
    if (await this.store.confirmAnnualReview(this.store.dashboard().data?.annualReview.year)) this.annualDialog().close();
    else this.annualError.set({ title: 'No se ha creado la revisión. ', message: this.store.mutationError() || 'Vuelva a intentarlo.' });
  }
}
