import { BitcoinComponent } from './bitcoin';
import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { GLOBAL_BLOCK_NAMES, GLOBAL_BLOCKS, type GlobalBlock, type GlobalDashboard, type GlobalOperation } from '@stable-funds/global';
import { DayPipe, MoneyPipe, QuantityPipe, RatioPipe, dayText, euros } from './format';
import { GlobalExecutionDialogComponent } from './global-execution-dialog';
import { GlobalStore } from './global-store';
import { ResourceStateComponent } from './resource-state';

interface StepCard {
  id: string; block: GlobalBlock; title: string; amountCents: number | null;
  status: 'PENDING' | 'SUBMITTED' | 'PARTIALLY_EXECUTED' | 'SETTLED' | 'HANDLED' | 'CANCELLED' | 'FAILED' | 'BLOCKED' | 'OPTIONAL';
  lead: string; how: readonly string[]; notes: readonly string[]; failure: string | null; detail: string | null;
  operation: GlobalOperation | null; link: { label: string; path: string } | null; ready: boolean;
  handledMonth?: string | null;
}

const typeVerbs: Record<string, string> = { SUBSCRIPTION: 'Suscriba', PURCHASE: 'Compra', SALE: 'Venda', TRANSFER: 'Traspase' };
const coreAssets: Record<string, string> = { WORLD: 'World', SP500: 'S&P 500', NASDAQ: 'Nasdaq', CASH: 'Monetario' };

@Component({
  selector: 'app-global-overview', standalone: true,
  imports: [BitcoinComponent, FormsModule, RouterLink, DayPipe, MoneyPipe, QuantityPipe, RatioPipe, ResourceStateComponent, GlobalExecutionDialogComponent],
  template: `
    <header class="page-heading"><div><p class="eyebrow">PLAN GLOBAL MENSUAL</p><h1>Su plan, paso a paso</h1><p>Haga cada paso en su bróker y márquelo aquí. Nada se envía ni se ejecuta solo.</p></div><a routerLink="/instrumentos" class="button-link">Instrumentos y aportación</a></header>
    <app-resource-state [loading]="store.dashboard().loading" [error]="store.dashboard().error" />
    @if (store.dashboard().data; as initialDashboard) {
    @if (!hasHoldings()) {
    <section class="panel"><p class="eyebrow">SU PUNTO DE PARTIDA</p><h2>¿Qué tiene invertido ahora?</h2><p>Registre lo que ya tiene en cada fondo o su primera aportación ejecutada. Son registros separados del plan mensual.</p><a routerLink="/cartera" class="button-link">Primera aportación y saldos por fondo</a></section>
    }
    }
    @if (store.dashboard().data; as dashboard) {
      <div class="data-strip" [class.warning-strip]="dashboard.dataStatus !== 'CURRENT'" role="status"><span class="status-dot" aria-hidden="true"></span><strong>{{ statusLabels[dashboard.dataStatus] }}</strong><span>Última señal del motor: {{ dashboard.lastSignalSession | day }}</span></div>

      @if (dashboard.bitcoin.suggestedCents || dashboard.bitcoin.cashCents || dashboard.bitcoin.valueCents && dashboard.bitcoin.missing.length) {
        <app-bitcoin />
      }
      @if (dashboard.plan; as plan) {
        <section class="plan-header" aria-labelledby="plan-progress-title">
          <div class="plan-header-text"><p class="eyebrow">PLAN DE {{ monthLabel(plan.month) }}</p><h2 id="plan-progress-title">{{ doneCount() }} de {{ totalCount() }} pasos hechos</h2><p>Ejecutado {{ plan.executedCents | money }} de {{ plan.totalCents | money }} · Pendiente {{ plan.pendingCents | money }}. «Enviado» no cuenta como hecho.</p>
            @if (plan.month > currentMonth) { <p class="hint">Este plan es de un mes que aún no ha empezado: cuenta como dinero aportado desde el día 1 de {{ monthLabel(plan.month) }}.</p> }
          </div>
          <div class="plan-header-bar"><progress [max]="totalCount() || 1" [value]="doneCount()" [attr.aria-label]="'Pasos hechos del plan de ' + plan.month"></progress><span>{{ (totalCount() ? doneCount() / totalCount() : 0) | ratio }}</span></div>
        </section>
      } @else {
        <section class="panel plan-header" aria-labelledby="first-plan-title"><div class="plan-header-text"><h2 id="first-plan-title">Prepare su primer plan mensual</h2><p>Con la aportación configurada ({{ dashboard.config.monthlyTotalCents | money }}) se creará un paso por cada operación a hacer.</p></div>
          <form class="period-form" (ngSubmit)="createPlan()" #planForm="ngForm"><div class="field"><label for="plan-month">Mes del plan</label><input id="plan-month" name="month" type="month" [(ngModel)]="month" required [disabled]="store.busy()"></div><button type="submit" class="primary" [disabled]="planForm.invalid || store.busy()">Preparar plan</button></form>
        </section>
      }
      @if (dashboard.plan; as plan) {
        @if (plan.allocationVersion !== dashboard.config.allocationVersion) {
          <section class="notice warning" role="status"><strong>El plan {{ plan.month }} conserva la versión {{ plan.allocationVersion }}.</strong><p>La distribución activa es {{ dashboard.config.allocationVersion }}. Actualizar solo recalcula pasos pendientes; saldos y operaciones enviadas o realizadas se conservan.</p><button type="button" class="secondary" (click)="store.createMonthlyPlan(plan.month)" [disabled]="store.busy()">Aplicar la distribución activa a {{ plan.month }}</button>@if (store.mutationError()) { <p class="notice danger" role="alert">{{ store.mutationError() }}</p> }</section>
        }
      }

      @if (steps().length) {
        <ol class="step-list" aria-label="Pasos del plan">
          @for (step of steps(); track step.id) {
            <li class="step-card" [attr.data-status]="step.status">
              <div class="step-top">
                <span class="step-check" aria-hidden="true">{{ step.status === 'SETTLED' || step.status === 'HANDLED' ? '✓' : $index + 1 }}</span>
                <div class="step-title"><p class="eyebrow">{{ blockNames[step.block] }}</p><h3>{{ step.title }}</h3></div>
                @if (step.amountCents !== null) { <strong class="step-amount">{{ step.amountCents | money }}</strong> }
              </div>
              <span class="status-badge" [attr.data-status]="step.status">{{ stepLabels[step.status] }}</span>
              <p class="step-lead">{{ step.lead }}</p>
              @if (step.how.length) { <ol class="step-how">@for (text of step.how; track $index) { <li>{{ text }}</li> }</ol> }
              @if (step.notes.length) { <p class="step-notes">@for (note of step.notes; track $index) { <span>{{ note }}</span> }</p> }
              @if (step.failure) { <p class="notice danger">{{ step.failure }}</p> }
              <div class="step-actions">
                @switch (step.status) {
                  @case ('PENDING') { @if (step.operation; as operation) { <button type="button" class="primary check-button" (click)="executionDialog().open(operation, 'submit')" [disabled]="store.busy() || !step.ready"><span aria-hidden="true">✓</span>Marcar como enviado</button><button type="button" class="quiet" (click)="openStatus(operation, 'cancel')" [disabled]="store.busy()">Cancelar</button> } }
                  @case ('SUBMITTED') { @if (step.operation; as operation) { <button type="button" class="primary check-button" (click)="executionDialog().open(operation, 'confirm')" [disabled]="store.busy() || !step.ready"><span aria-hidden="true">✓</span>Marcar como realizado</button><button type="button" class="quiet" (click)="openStatus(operation, 'cancel')" [disabled]="store.busy()">Cancelar</button><button type="button" class="quiet" (click)="openStatus(operation, 'fail')" [disabled]="store.busy()">Marcar fallida</button> } }
                  @case ('PARTIALLY_EXECUTED') { @if (step.operation; as operation) { <button type="button" class="primary check-button" (click)="executionDialog().open(operation, 'confirm')" [disabled]="store.busy() || !step.ready"><span aria-hidden="true">✓</span>Marcar el resto como realizado</button><button type="button" class="quiet" (click)="openStatus(operation, 'fail')" [disabled]="store.busy()">Marcar fallida</button> } }
                  @case ('SETTLED') { @if (step.operation; as operation) { <button type="button" class="quiet" (click)="executionDialog().open(operation, 'correct')" [disabled]="store.busy()">Añadir corrección</button> } }
                }
                @if (step.handledMonth; as month) { <button type="button" class="primary check-button" (click)="store.setStockHandled(month, step.status !== 'HANDLED')" [disabled]="store.busy()"><span aria-hidden="true">✓</span>{{ step.status === 'HANDLED' ? 'Deshacer gestión externa' : 'Marcar como gestionado' }}</button> }
                @if (step.link; as link) { <a class="button-link" [routerLink]="link.path">{{ link.label }}</a> }
              </div>
              @if (step.operation?.executions.length) { <details class="step-detail"><summary>Registro de este paso ({{ step.operation.executions.length }})</summary><div class="table-scroll" tabindex="0" role="region" aria-label="Ejecuciones registradas"><table><thead><tr><th scope="col">Fecha</th><th scope="col" class="numeric">Importe</th><th scope="col">Unidades</th><th scope="col" class="numeric">Precio</th><th scope="col" class="numeric">Comisiones</th><th scope="col">Notas</th></tr></thead><tbody>@for (execution of step.operation.executions; track execution.id) { <tr><th scope="row">{{ execution.effectiveAt | day }}</th><td class="numeric">{{ execution.amountCents | money }}</td><td>{{ execution.units || 'No disponible' }}</td><td class="numeric">{{ execution.price | quantity }}</td><td class="numeric">{{ execution.feesCents | money }}</td><td>{{ execution.notes || '—' }}</td></tr> }</tbody></table></div><p class="hint">Las correcciones se añaden como nuevos registros; nada se borra.</p></details> }
              @if (step.detail) { <details class="step-detail"><summary>Detalle del cálculo</summary><p>{{ step.detail }}</p></details> }
            </li>
          }
        </ol>
      }

      <section class="plan-summary" aria-label="Resumen del libro global">
        <div><span>Patrimonio</span><strong>{{ dashboard.performance.currentValueCents | money }}</strong></div>
        <div><span>Total aportado</span><strong>{{ dashboard.performance.contributedCents | money }}</strong></div>
        <div><span>Beneficio / pérdida</span><strong [class.negative]="dashboard.performance.profitCents !== null && dashboard.performance.profitCents < 0">{{ dashboard.performance.profitCents | money }}</strong></div>
        <div><span>Pendiente por ejecutar</span><strong>{{ dashboard.performance.pendingCents | money }}</strong></div>
      </section>
      <p class="hint">Los importes salen del motor V9 con los datos de mercado disponibles. <a routerLink="/analisis" class="text-link">Ver patrimonio, pesos y rendimiento</a>. Guardar un paso no envía dinero: sólo registra lo que usted hace en su bróker.</p>
    }

    <app-global-execution-dialog #globalExecutionDialog />
    <dialog #statusDialog class="dialog" aria-labelledby="status-title" (cancel)="cancelDialog($event)"><h2 id="status-title" class="dialog-title">{{ statusMode === 'cancel' ? 'Cancelar este paso' : 'Marcar este paso como fallido' }}</h2><p>El cambio de estado conserva el historial. Indique un motivo concreto.</p><form (ngSubmit)="saveStatus()" #statusForm="ngForm"><div class="field"><label for="status-reason">Motivo *</label><input id="status-reason" name="reason" type="text" [(ngModel)]="statusReason" required [disabled]="store.busy()"></div>@if (statusError()) { <p class="notice danger" role="alert">{{ statusError() }}</p> }<div class="dialog-actions"><button type="button" class="secondary" (click)="statusDialog.close()" [disabled]="store.busy()">Volver</button><button type="submit" class="primary" [disabled]="statusForm.invalid || store.busy()">Guardar</button></div></form></dialog>
  `,
})
export class GlobalOverviewComponent {
  readonly store = inject(GlobalStore);
  readonly hasHoldings = computed(() => this.store.dashboard().data?.holdings.some(holding => holding.effectiveAt !== null) ?? false);
  private readonly executionDialogRef = viewChild.required<GlobalExecutionDialogComponent>('globalExecutionDialog');
  readonly executionDialog = () => this.executionDialogRef();
  private readonly statusDialog = viewChild.required<ElementRef<HTMLDialogElement>>('statusDialog');
  readonly statusLabels = { CURRENT: 'Datos de mercado al día', STALE: 'Datos de mercado retrasados', UNAVAILABLE: 'Sin datos de mercado' };
  readonly stepLabels: Record<StepCard['status'], string> = { PENDING: 'Pendiente', SUBMITTED: 'Enviado, sin confirmar', PARTIALLY_EXECUTED: 'Ejecutado en parte', SETTLED: 'Hecho', HANDLED: 'Gestionado fuera de aquí', CANCELLED: 'Cancelado', FAILED: 'Fallido', BLOCKED: 'Sin configurar', OPTIONAL: 'En reserva' };
  readonly blockNames = GLOBAL_BLOCK_NAMES;
  private readonly blockOrder: readonly GlobalBlock[] = GLOBAL_BLOCKS;
  private readonly today = new Date().toISOString().slice(0, 10);
  readonly currentMonth = this.today.slice(0, 7);
  month = this.currentMonth;
  private statusOperation: GlobalOperation | null = null;
  statusMode: 'cancel' | 'fail' = 'cancel'; statusReason = '';
  readonly statusError = signal('');

  readonly steps = computed<readonly StepCard[]>(() => {
    const dashboard = this.store.dashboard().data;
    const month = dashboard?.plan?.month;
    if (!dashboard?.plan || !month) return [];
    const reservedStockCents = dashboard.plan.reservedStockCents;
    return this.blockOrder.flatMap(block => {
      const operations = dashboard.operations.filter(operation => operation.block === block && !['SUPERSEDED', 'CANCELLED', 'FAILED'].includes(operation.status));
      if (block === 'V3' && !operations.length && dashboard.dataStatus !== 'CURRENT') return [{
        id: 'v3-market-blocked', block, title: 'Núcleo V9 · esperando datos', amountCents: null, status: 'BLOCKED', operation: null, ready: false,
        lead: 'No hay instrucciones V9 ejecutables. Los datos retrasados o ausentes no se convierten en una compra de monetario.',
        how: ['Actualice los datos de mercado.', 'El plan pendiente se regenerará con el objetivo real del motor.', 'La última señal conocida se conserva solo como referencia.'],
        notes: [], failure: null, detail: null, link: { label: 'Actualizar datos de mercado', path: '/global/datos' },
      }];
      if (operations.length) return operations.map(operation => this.operationCard(dashboard, operation));
      if (block === 'STOCK' && reservedStockCents > 0) return [this.reserveCard(reservedStockCents, month, dashboard.stockHandledMonths.includes(month))];
      return [];
    });
  });
  readonly doneCount = computed(() => this.steps().filter(step => step.status === 'SETTLED' || step.status === 'HANDLED').length);
  readonly totalCount = computed(() => this.steps().filter(step => step.status !== 'OPTIONAL').length);

  private operationCard(dashboard: GlobalDashboard, operation: GlobalOperation): StepCard {
    const instrument = this.store.instruments().find(item => item.id === operation.instrumentId) ?? null;
    const invalidCashFallback = operation.block === 'V3' && operation.asset === 'CASH' && operation.executedCents === 0 && operation.reason === 'V3_N15 target is unavailable or stale; no executable order was generated';
    const base = { id: operation.id, block: operation.block, operation, failure: invalidCashFallback ? 'Este paso procede del antiguo fallback incorrecto. No lo ejecute; cancélelo para regenerar el reparto con la señal actual.' : operation.failureReason, detail: operation.reason };
    if (operation.instrumentId === null) {
      const market = operation.block === 'V3' && dashboard.dataStatus !== 'CURRENT';
      return {
        ...base, title: this.title(operation), amountCents: operation.targetCents, status: 'BLOCKED', notes: [], ready: false,
        lead: market ? 'El reparto del núcleo V9 no puede calcularse sin datos de mercado al día.' : 'Este paso no puede ejecutarse todavía: falta configurar su instrumento.',
        how: market
          ? ['Importe o actualice los datos de mercado.', 'El motor V9 calculará el reparto automáticamente, sin ajustar umbrales.', 'Vuelva aquí: el núcleo aparecerá dividido en sus pasos con importe.']
          : ['Vaya a Instrumentos y configure el fondo o valor de este bloque: nombre, entidad e ISIN.', 'Vuelva aquí: el paso mostrará el botón para marcarlo.'],
        link: market ? { label: 'Actualizar datos de mercado', path: '/global/datos' } : { label: 'Configurar instrumento', path: '/instrumentos' },
      };
    }
    const target = euros(operation.targetCents);
    const where = instrument ? instrument.entity : 'su plataforma de inversión';
    const product = `${typeVerbs[operation.type] ?? 'Opere'} ${target} de ${instrument?.name ?? operation.asset}${instrument ? ` (ISIN ${instrument.isin})` : ''}`;
    const notes = operation.signalSession ? [`Señal del motor: ${dayText(operation.signalSession)}.`] : [];
    const pending = operation.status === 'PENDING';
    if (operation.block === 'BITCOIN' && pending && dashboard.bitcoin.suggestedCents > 0) {
      notes.push('Hay un aviso de venta de bitcoin. Revise el peso y las operaciones pendientes antes de efectuar esta compra mensual.');
    }
    if (pending && operation.notBefore > this.today) notes.push(`Podrá marcarse a partir del ${dayText(operation.notBefore)}.`);
    return {
      ...base, title: this.title(operation), amountCents: operation.targetCents, status: operation.status as StepCard['status'], notes, ready: operation.notBefore <= this.today,
      lead: pending ? 'Haga esta operación en su bróker y después márquela aquí.'
        : operation.status === 'SUBMITTED' ? 'Orden enviada. Falta confirmar que se ha ejecutado.'
        : operation.status === 'PARTIALLY_EXECUTED' ? `Ejecutado ${euros(operation.executedCents)} de ${target}.`
        : operation.status === 'SETTLED' ? 'No tiene que hacer nada en este paso.'
        : operation.failureReason ? 'Este paso no se va a ejecutar.' : 'Este paso se canceló.',
      how: pending
        ? [`Abra ${where}.`, product, 'Vuelva aquí y pulse «Marcar como enviado».', 'Cuando el bróker confirme la operación, pulse «Marcar como realizado».']
        : operation.status === 'SUBMITTED'
        ? [`Compruebe en ${where} que la orden de ${target} se ha ejecutado.`, 'Vuelva aquí y pulse «Marcar como realizado» con la fecha y el importe reales.']
        : operation.status === 'PARTIALLY_EXECUTED'
        ? [`Compruebe en ${where} el estado de la orden: quedan ${euros(operation.remainingCents)}.`, 'Cuando se ejecute el resto, pulse «Marcar el resto como realizado».']
        : [],
      link: null,
    };
  }

  private reserveCard(cents: number, month: string, handled: boolean): StepCard {
    return {
      id: 'stock-reserve', block: 'STOCK', title: 'Stock picking · sin acción elegida', amountCents: cents, status: handled ? 'HANDLED' : 'OPTIONAL', failure: null, detail: null, operation: null, ready: false, handledMonth: month,
      lead: handled ? `Reserva de ${euros(cents)} marcada como gestionada fuera de Stable Funds.` : `${euros(cents)} quedan en reserva. No se compra ninguna acción por usted.`,
      how: handled ? ['La reserva sigue formando parte de la cartera.', 'Puede deshacer esta marca cuando lo necesite.'] : ['Si quiere invertir esta parte, elija una acción en Instrumentos.', 'Si lo gestiona fuera, márquelo como gestionado.'],
      notes: [], link: { label: 'Elegir acción', path: '/instrumentos' },
    };
  }

  private title(operation: GlobalOperation): string {
    const name = this.blockNames[operation.block];
    const asset = operation.asset.startsWith('STOCK:') ? (this.store.instruments().find(item => item.asset === operation.asset)?.name ?? 'Acción elegida') : coreAssets[operation.asset] ?? operation.asset;
    return operation.block === 'V3' || operation.asset.startsWith('STOCK:') ? `${name} · ${asset}` : name;
  }

  monthLabel(month: string): string {
    const date = new Date(`${month}-01T12:00:00Z`);
    return Number.isNaN(date.valueOf()) ? month : new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
  }

  async createPlan(): Promise<void> { if (this.month) await this.store.createMonthlyPlan(this.month); }
  openStatus(operation: GlobalOperation, mode: 'cancel' | 'fail'): void {
    this.statusOperation = operation; this.statusMode = mode; this.statusReason = ''; this.statusError.set('');
    this.statusDialog().nativeElement.showModal();
  }
  async saveStatus(): Promise<void> {
    if (!this.statusOperation || !this.statusReason.trim() || this.store.busy()) return;
    const saved = this.statusMode === 'cancel' ? await this.store.cancelOperation(this.statusOperation.id, this.statusReason.trim()) : await this.store.failOperation(this.statusOperation.id, this.statusReason.trim());
    if (saved) this.statusDialog().nativeElement.close(); else this.statusError.set(this.store.mutationError() || 'No se ha podido cambiar el estado.');
  }
  cancelDialog(event: Event): void { if (this.store.busy()) event.preventDefault(); }
}
