import { Injectable, computed, signal, type Signal, type WritableSignal } from '@angular/core';
import { BrowserWorkspace } from '@stable-funds/application/browser';
import type { PortfolioService } from '@stable-funds/application';
import type { AllocationDto, ContributionPreviewDto, CorePolicy, CreatePortfolioInput, StrategyEngine, DataStatus, GuidanceDto, GuidedConfirmationResult, LedgerEditInput, LedgerInput, Page, PerformanceDto, PlanDto, Portfolio, SignalDto, SummaryDto } from '@stable-funds/contracts';
import type { LedgerRecord } from '@stable-funds/contracts/repository';

export interface Resource<T> { data: T | null; loading: boolean; error: string | null }
export interface Problem { title: string; message: string }
const empty = <T>(): Resource<T> => ({ data: null, loading: false, error: null });
export const errorMessage = (error: unknown): string => error instanceof Error ? error.message : 'No se ha podido completar la operación local. Vuelva a intentarlo.';
const marketLastSession = (text: string): string | null => {
  try {
    const dataset: unknown = JSON.parse(text);
    if (!dataset || typeof dataset !== 'object' || !('rows' in dataset) || !Array.isArray(dataset.rows)) return null;
    const row: unknown = dataset.rows.at(-1);
    return row !== null && typeof row === 'object' && 'session' in row && typeof row.session === 'string' ? row.session : null;
  } catch { return null; }
};

@Injectable({ providedIn: 'root' })
export class PortfolioStore {
  private workspace: BrowserWorkspace | null = null;
  readonly startup = signal<'opening' | 'ready' | 'error'>('opening');
  readonly startupError = signal('');
  readonly portfolios = signal<Resource<Portfolio[]>>(empty());
  readonly selectedId = signal('');
  readonly portfolio = computed(() => this.portfolios().data?.find(p => p.id === this.selectedId()) ?? null);
  readonly summary = signal<Resource<SummaryDto>>(empty());
  readonly allocations = signal<Resource<AllocationDto>>(empty());
  readonly contribution = signal<Resource<ContributionPreviewDto>>(empty());
  readonly guidance = signal<Resource<GuidanceDto>>(empty());
  readonly status = signal<Resource<DataStatus>>(empty());
  readonly plans = signal<Resource<PlanDto[]>>(empty());
  readonly signals = signal<Resource<Page<SignalDto>>>(empty());
  readonly performance = signal<Resource<PerformanceDto>>(empty());
  readonly ledger = signal<Resource<LedgerRecord[]>>(empty());
  readonly busy = signal(false);
  readonly notice = signal('');
  readonly mutationError = signal('');
  private readonly marketReviewState = signal<{ text: string; lastSession: string | null } | null>(null);
  readonly marketReview: Signal<{ text: string; lastSession: string | null } | null> = this.marketReviewState.asReadonly();
  readonly start = signal('');
  readonly end = signal('');
  readonly performanceScope = signal<'PORTFOLIO' | 'RESEARCH'>('PORTFOLIO');
  readonly lastRefresh = signal<Date | null>(null);
  /** Invalidates the lazy performance view only when workspace inputs or selection change. */
  readonly revision = signal(0);

  async initialize(): Promise<void> {
    if (this.workspace || this.busy()) return;
    this.startup.set('opening'); this.startupError.set(''); this.busy.set(true);
    try {
      this.workspace = await BrowserWorkspace.open();
      this.loadPortfolios();
      this.startup.set('ready');
    } catch (error) {
      this.startupError.set(errorMessage(error)); this.startup.set('error');
    } finally { this.busy.set(false); }
    if (this.workspace) await this.updateMarket();
  }
  loadPortfolios(): void {
    if (!this.workspace) return;
    this.read(this.portfolios, service => service.listPortfolios());
    const list = this.portfolios().data ?? [];
    const id = list.some(p => p.id === this.selectedId()) ? this.selectedId() : list[0]?.id ?? '';
    this.selectedId.set(id);
    this.refresh();
  }
  select(id: string): void {
    if (this.busy() || !this.portfolios().data?.some(p => p.id === id)) return;
    this.selectedId.set(id);
    this.notice.set(''); this.mutationError.set('');
    this.refresh();
  }
  refresh(): void {
    this.read(this.status, service => service.marketStatus());
    const id = this.selectedId();
    this.performance.set(empty());
    if (!id) { this.clearPortfolio(); this.revision.update(value => value + 1); return; }
    this.read(this.summary, service => service.summary(id));
    this.read(this.allocations, service => service.allocations(id));
    this.read(this.contribution, service => service.contributionPreview(id));
    this.read(this.guidance, service => service.guidance(id));
    this.read(this.plans, service => service.transferPlans(id));
    this.read(this.ledger, service => service.ledgerEvents(id));
    this.loadSignals(0);
    this.lastRefresh.set(new Date());
    this.revision.update(value => value + 1);
  }
  loadSignals(offset: number): void {
    const id = this.selectedId();
    if (id) this.read(this.signals, service => service.signals(id, { offset, limit: 10 }));
  }
  loadPerformance(): void {
    const id = this.selectedId();
    if (!id) return;
    const range = { scope: this.performanceScope(), ...(this.start() ? { start: this.start() } : {}), ...(this.end() ? { end: this.end() } : {}) };
    this.read(this.performance, service => service.performance(id, range));
  }
  updateConfig(amountCents: number, corePolicy: CorePolicy, strategy: StrategyEngine): Promise<boolean> {
    const id = this.selectedId();
    return this.commit(workspace => workspace.mutate(service => service.updateConfig(id, { monthlyContributionCents: amountCents, corePolicy, strategy })), 'Configuración guardada en este navegador. Los cambios se aplican hacia delante, sin reescribir el historial.');
  }
  async createPersonalPortfolio(input: CreatePortfolioInput): Promise<boolean> {
    return this.commit(async workspace => {
      await workspace.mutate(service => service.createPortfolio(input));
      this.selectedId.set(input.id);
      this.start.set(''); this.end.set(''); this.performanceScope.set('PORTFOLIO');
    }, 'Cartera personal guardada con libro vacío. El capital planificado no es dinero ingresado ni una inversión ejecutada.');
  }
  recordEvent(event: LedgerInput): Promise<boolean> {
    const id = this.selectedId();
    return this.commit(workspace => workspace.mutate(service => service.recordLedgerEvent(id, event)), 'Movimiento guardado en este navegador. El libro y los saldos se han actualizado.');
  }
  updateLedgerEvent(eventId: string, input: LedgerEditInput): Promise<boolean> {
    const id = this.selectedId();
    return this.commit(workspace => workspace.mutate(service => service.updateLedgerEvent(id, eventId, input)), 'Fecha e importe actualizados. El libro completo y los saldos se han revalidado; los análisis se han recalculado.');
  }
  async confirmGuidedSteps(effectiveAt: string): Promise<GuidedConfirmationResult | null> {
    if (this.busy()) {
      this.mutationError.set('Espere a que termine la operación actual antes de confirmar los pasos.');
      return null;
    }
    const id = this.selectedId();
    this.busy.set(true); this.notice.set(''); this.mutationError.set('');
    try {
      const result = await this.requireWorkspace().mutate(service => service.confirmGuidedSteps(id, { effectiveAt }));
      this.loadPortfolios();
      return result;
    } catch (error) {
      this.mutationError.set(errorMessage(error));
      return null;
    } finally { this.busy.set(false); }
  }
  importMarket(text: string): Promise<boolean> {
    return this.commit(workspace => workspace.importMarket(text), 'Mercado guardado y análisis recalculado localmente. Su libro personal no se ha sustituido.', true);
  }
  importJson(text: string): Promise<boolean> {
    return this.commit(workspace => workspace.importJson(text), 'Copia JSON restaurada y guardada en este navegador. Los análisis se han reconstruido localmente.', true);
  }
  reload(): Promise<boolean> {
    return this.commit(workspace => workspace.reload(), 'Datos locales recargados. Revise el libro antes de reintentar un registro pendiente.');
  }
  async updateMarket(): Promise<boolean> {
    return this.commit(async workspace => {
      let response: Response;
      try { response = await fetch(new URL('market.json', document.baseURI), { method: 'GET', cache: 'no-store', credentials: 'omit' }); }
      catch { throw new Error('No se ha podido descargar market.json. Se conservan el mercado y el libro anteriores. Compruebe la conexión o importe un archivo de mercado en Datos.'); }
      if (response.status === 404) throw new Error('Este alojamiento no publica el feed opcional market.json (404). Se conservan los datos anteriores; no se inventan precios ni señales. Puede importar un archivo de mercado en Datos.');
      if (!response.ok) throw new Error(`No se ha actualizado el mercado: market.json respondió ${response.status}. Se conservan los datos anteriores.`);
      const text = await response.text();
      try { await workspace.importMarket(text); }
      catch (error) {
        if (error === null || typeof error !== 'object' || !('code' in error) || error.code !== 'ADJUSTMENT_REBASE_REQUIRED') throw error;
        this.marketReviewState.set({ text, lastSession: marketLastSession(text) });
        throw new Error('market.json contiene precios o ajustes distintos en el histórico solapado. No se ha actualizado el mercado ni se han modificado las carteras. Revise la nueva revisión para aceptar explícitamente el reemplazo o mantener el mercado actual.');
      }
    }, 'Mercado actualizado desde market.json y análisis recalculado en este navegador.', true);
  }
  acceptMarketReview(): Promise<boolean> {
    const review = this.marketReview();
    if (!review) return Promise.resolve(false);
    return this.commit(workspace => workspace.replaceMarket(review.text), 'Nueva revisión de mercado aceptada. Mercado y procedencia reemplazados; señales y backtests recalculados. Sus carteras, configuraciones y movimientos se han conservado.', true);
  }
  dismissMarketReview(): void {
    this.marketReviewState.set(null);
    this.mutationError.set('');
  }
  exportJson(): string { return this.requireWorkspace().exportJson(); }
  exportCsv(): string { return this.requireWorkspace().exportCsv(); }

  private requireWorkspace(): BrowserWorkspace {
    if (!this.workspace) throw new Error('El almacenamiento local todavía no está disponible.');
    return this.workspace;
  }
  private read<T>(target: WritableSignal<Resource<T>>, work: (service: PortfolioService) => T): void {
    target.set({ data: null, loading: true, error: null });
    try { target.set({ data: work(this.requireWorkspace().service), loading: false, error: null }); }
    catch (error) { target.set({ data: null, loading: false, error: errorMessage(error) }); }
  }
  private clearPortfolio(): void {
    this.summary.set(empty()); this.allocations.set(empty()); this.contribution.set(empty()); this.guidance.set(empty());
    this.plans.set(empty()); this.signals.set(empty()); this.performance.set(empty()); this.ledger.set(empty());
  }
  private async commit(work: (workspace: BrowserWorkspace) => Promise<unknown>, notice: string, clearMarketReview = false): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true); this.notice.set(''); this.mutationError.set('');
    try {
      await work(this.requireWorkspace());
      this.loadPortfolios();
      if (clearMarketReview) this.marketReviewState.set(null);
      this.notice.set(notice);
      return true;
    } catch (error) {
      this.mutationError.set(errorMessage(error));
      return false;
    } finally { this.busy.set(false); }
  }
}
