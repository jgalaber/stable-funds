import { Injectable, signal } from '@angular/core';
import { BrowserWorkspace } from '@stable-funds/application/browser';
import type { DataStatus } from '@stable-funds/contracts';

export interface Resource<T> { data: T | null; loading: boolean; error: string | null }
export interface Problem { title: string; message: string }
export const errorMessage = (error: unknown): string => error instanceof Error ? error.message : 'No se ha podido completar la operación. Vuelva a intentarlo.';
const marketErrorMessage = (error: unknown): string => {
  const message = errorMessage(error);
  return message === 'Evento con configuración desconocida'
    ? 'No se pudo validar el historial local; no se actualizó el mercado. Se conserva la última versión.'
    : message;
};

@Injectable({ providedIn: 'root' })
export class MarketStore {
  private workspace: BrowserWorkspace | null = null;
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly status = signal<Resource<DataStatus>>({ data: null, loading: false, error: null });
  readonly lastUpdatedAt = signal<string | null>(null);
  readonly revision = signal(0);
  readonly review = signal<string | null>(null);

  async initialize(): Promise<void> {
    if (this.workspace || this.busy()) return;
    this.busy.set(true);
    try { this.workspace = await BrowserWorkspace.open(); this.refresh(); }
    catch (error) { this.error.set(marketErrorMessage(error)); }
    finally { this.busy.set(false); }
    if (this.workspace) await this.updateMarket();
  }
  private refresh(): void {
    if (!this.workspace) return;
    this.status.set({ data: this.workspace.service.marketStatus(), loading: false, error: null });
    this.lastUpdatedAt.set(this.workspace.marketLastUpdatedAt());
    this.revision.update(value => value + 1);
  }
  async updateMarket(): Promise<boolean> {
    return this.change(async () => {
      const response = await fetch(new URL('market.json', document.baseURI), { cache: 'no-store', credentials: 'omit' });
      if (!response.ok) throw new Error(`No se ha actualizado el mercado (${response.status}). Se conservan los datos anteriores; vuelva a intentarlo más tarde.`);
      await this.importText(await response.text());
    });
  }
  private async importText(text: string): Promise<void> {
    try { await this.workspace!.importMarket(text); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ADJUSTMENT_REBASE_REQUIRED') this.review.set(text);
      throw error;
    }
  }
  acceptReview(): Promise<boolean> {
    const text = this.review();
    return text ? this.change(() => this.workspace!.replaceMarket(text)) : Promise.resolve(false);
  }
  private async change(work: () => Promise<void>): Promise<boolean> {
    if (this.busy() || !this.workspace) return false;
    this.busy.set(true); this.error.set(''); this.notice.set('');
    try {
      await this.workspace.reload();
      await work(); this.refresh(); this.review.set(null);
      this.notice.set('Datos de mercado actualizados.'); return true;
    } catch (error) { this.error.set(marketErrorMessage(error)); return false; }
    finally { this.busy.set(false); }
  }
}
