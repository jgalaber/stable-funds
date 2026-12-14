import { Injectable, computed, signal } from '@angular/core';
import { GlobalWorkspace } from '@stable-funds/application/global';
import type { BitcoinSaleInput, ExecutionInput, GlobalAllocationVersion, GlobalBlock, GlobalDashboard, HoldingInput, Instrument, InstrumentInput, ProjectionScenario } from '@stable-funds/global';
import { errorMessage, type Resource } from './store';

const empty = <T>(): Resource<T> => ({ data: null, loading: false, error: null });

@Injectable({ providedIn: 'root' })
export class GlobalStore {
  private workspace: GlobalWorkspace | null = null;
  readonly startup = signal<'opening' | 'ready' | 'error'>('opening');
  readonly startupError = signal('');
  readonly dashboard = signal<Resource<GlobalDashboard>>(empty());
  readonly instruments = signal<readonly Instrument[]>([]);
  readonly projectionScenario = signal<ProjectionScenario>({ pessimistic: null, median: null, optimistic: null });
  readonly config = computed(() => this.dashboard().data?.config ?? null);
  readonly unlinkedCount = computed(() => this.dashboard().data?.operations.filter(operation => operation.instrumentId === null && operation.executions.length === 0 && ['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED'].includes(operation.status)).length ?? 0);
  readonly busy = signal(false);
  private planRefreshQueued = false;
  readonly notice = signal('');
  readonly mutationError = signal('');

  async initialize(): Promise<void> {
    if (this.workspace || this.busy()) return;
    this.startup.set('opening'); this.startupError.set(''); this.busy.set(true);
    try {
      this.workspace = await GlobalWorkspace.open();
      // Finish the core upgrade before a pending step can be shown or submitted.
      const plan = this.workspace.service.getDashboard().plan;
      if (plan) await this.workspace.mutate(service => service.refreshPlan(plan.id));
      this.refresh();
      this.startup.set('ready');
    } catch (error) {
      this.workspace = null;
      this.startupError.set(errorMessage(error)); this.startup.set('error');
    } finally { this.busy.set(false); }
  }

  refresh(): void {
    if (!this.workspace) return;
    this.dashboard.update(resource => ({ ...resource, loading: true, error: null }));
    try {
      const service = this.workspace.service;
      const dashboard = service.getDashboard();
      this.dashboard.set({ data: dashboard, loading: false, error: null });
      this.instruments.set(service.listInstruments());
      this.projectionScenario.set(service.exportBackup().projection);
    } catch (error) {
      this.dashboard.update(resource => ({ ...resource, loading: false, error: errorMessage(error) }));
    }
  }

  updateMonthlyTotal(cents: number): Promise<boolean> {
    return this.run(service => service.updateMonthlyTotal(cents), 'Aportación mensual global guardada. Los planes ya creados conservan sus importes.');
  }
  updateAllocationVersion(version: GlobalAllocationVersion): Promise<boolean> {
    return this.run(service => service.updateAllocationVersion(version), 'Distribución guardada para los próximos planes. Los planes existentes, saldos y operaciones registradas no se han modificado.');
  }
  createMonthlyPlan(month?: string): Promise<boolean> {
    return this.run(service => service.createMonthlyPlan(month), 'Plan mensual preparado. Ninguna operación se ha enviado ni ejecutado.');
  }
  setStockHandled(month: string, handled: boolean): Promise<boolean> {
    return this.run(service => service.setStockHandled(month, handled), handled ? 'Stock picking marcado como gestionado fuera de Stable Funds. No se ha creado ninguna operación.' : 'Marca de stock picking retirada.');
  }
  saveInstrument(input: InstrumentInput): Promise<boolean> {
    return this.run(service => {
      const saved = service.saveInstrument(input);
      const state = service.exportBackup(), plan = state.plans.at(-1);
      if (plan && plan.allocationVersion === state.config.allocationVersion) service.refreshPlan(plan.id);
      return saved;
    }, 'Instrumento guardado. Solo se actualizan pasos pendientes si el plan usa la distribución activa; los enviados o ejecutados no cambian.');
  }
  recordBitcoinSale(input: BitcoinSaleInput): Promise<boolean> {
    return this.run(service => service.recordBitcoinSale(input), 'Venta registrada. El neto queda pendiente de reinversión en V9.');
  }
  prepareBitcoin(id: string): Promise<boolean> {
    return this.run(service => service.prepareBitcoin(id), 'Reparto de V9 preparado. No se ha enviado ninguna orden.');
  }
  recordHolding(input: HoldingInput): Promise<boolean> {
    return this.run(service => service.recordHolding(input), 'Registro de cartera guardado. No se ha enviado ninguna orden.');
  }
  submitOperation(id: string, input: ExecutionInput): Promise<boolean> {
    return this.run(service => service.submitOperation(id, input), 'Operación marcada como enviada. El envío no equivale a una ejecución.');
  }
  confirmOperation(id: string, input: ExecutionInput): Promise<boolean> {
    return this.run(service => service.confirmOperation(id, input), 'Ejecución añadida al historial. El importe pendiente se ha recalculado.');
  }
  cancelOperation(id: string, reason: string): Promise<boolean> {
    return this.run(service => {
      const cancelled = service.cancelOperation(id, reason);
      const state = service.exportBackup(), plan = state.plans.at(-1);
      if (plan && plan.allocationVersion === state.config.allocationVersion) service.refreshPlan(plan.id);
      return cancelled;
    }, 'Operación cancelada y plan pendiente regenerado si coincide con la distribución activa. El historial anterior se conserva.');
  }
  failOperation(id: string, reason: string): Promise<boolean> {
    return this.run(service => service.failOperation(id, reason), 'Operación marcada como fallida. El motivo queda registrado.');
  }
  recordValuation(input: { block: GlobalBlock; amountCents: number; effectiveAt: string }): Promise<boolean> {
    return this.run(service => service.recordValuation(input), 'Valoración fechada guardada. Los pesos y desviaciones se han recalculado.');
  }
  confirmAnnualReview(year?: number): Promise<boolean> {
    return this.run(service => service.confirmAnnualReview(year), 'Revisión anual convertida en operaciones pendientes. No se ha enviado ni vendido nada automáticamente.');
  }

  saveProjection(rates: ProjectionScenario): Promise<boolean> {
    return this.run(service => service.getProjection(rates), 'Escenarios de proyección guardados. No son una predicción ni una simulación Monte Carlo.');
  }

  exportJson(): string { return this.requireWorkspace().exportJson(); }
  importJson(text: string): Promise<boolean> {
    return this.runWorkspace(async workspace => {
      await workspace.importJson(text);
      const state = workspace.service.exportBackup(), plan = state.plans.at(-1);
      if (plan && plan.allocationVersion === state.config.allocationVersion) await workspace.mutate(service => service.refreshPlan(plan.id));
    }, 'Copia global restaurada. Los pasos se refrescan solo si coinciden con la distribución activa; la versión anterior se conserva.');
  }
  reload(): Promise<boolean> {
    return this.runWorkspace(async workspace => {
      await workspace.reload();
      const state = workspace.service.exportBackup(), plan = state.plans.at(-1);
      if (plan && plan.allocationVersion === state.config.allocationVersion) await workspace.mutate(service => service.refreshPlan(plan.id));
    }, 'Datos globales recargados. Los pasos solo se regeneran para la distribución activa.');
  }

  linkCurrentPlanInstruments(): Promise<boolean> {
    const plan = this.dashboard().data?.plan;
    if (!plan) return Promise.resolve(false);
    return this.run(service => service.linkPlanInstruments(plan.id), 'Instrumentos vinculados directamente a los pasos sin ejecuciones. Importes y estados conservados.');
  }

  async refreshCurrentPlan(): Promise<void> {
    const plan = this.dashboard().data?.plan;
    if (!plan || plan.allocationVersion !== this.config()?.allocationVersion) return;
    if (this.busy()) { this.planRefreshQueued = true; return; }
    await this.runWorkspace(workspace => workspace.mutate(service => service.refreshPlan(plan.id)), '');
  }

  private requireWorkspace(): GlobalWorkspace {
    if (!this.workspace) throw new Error('El almacenamiento local global todavía no está disponible.');
    return this.workspace;
  }
  private run(work: (service: GlobalWorkspace['service']) => unknown, notice: string): Promise<boolean> {
    return this.runWorkspace(workspace => workspace.mutate(work), notice);
  }
  private async runWorkspace(work: (workspace: GlobalWorkspace) => Promise<unknown>, notice: string): Promise<boolean> {
    if (this.busy() || !this.workspace) return false;
    this.busy.set(true); this.notice.set(''); this.mutationError.set('');
    try {
      await work(this.workspace);
      this.refresh();
      this.notice.set(notice);
      return true;
    } catch (error) { this.mutationError.set(errorMessage(error)); return false; }
    finally {
      this.busy.set(false);
      if (this.planRefreshQueued) { this.planRefreshQueued = false; void this.refreshCurrentPlan(); }
    }
  }
}
