import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { ConfirmDialogComponent } from './confirm-dialog';
import { downloadBlob } from './download';
import { GlobalStore } from './global-store';
import { MarketStore, errorMessage, type Problem } from './store';
import { DayPipe } from './format';

@Component({
  selector: 'app-global-data', standalone: true,
  imports: [ConfirmDialogComponent, DayPipe],
  template: `
    <header class="page-heading"><div><p class="eyebrow">DATOS Y COPIAS</p><h1>Sus datos, bajo su control</h1><p>Fondos, saldos, aportaciones y pasos se guardan en este navegador. Nada se sube al descargar una copia.</p></div></header>
    <section class="panel"><h2>Datos de mercado</h2><p>Último cierre disponible: {{ market.status().data?.lastSession | day }}. Los precios de los índices sirven al motor V3; no sustituyen el valor real que usted registra para cada fondo.</p><div class="data-actions"><button class="primary" (click)="market.updateMarket()" [disabled]="disabled()">Actualizar mercado</button></div><div class="field data-file"><label for="market-file">Importar mercado con procedencia (JSON o CSV)</label><input id="market-file" type="file" accept=".json,.csv" (change)="importMarket($event)" [disabled]="disabled()"></div>
      @if (market.notice()) { <p class="notice success" role="status">{{ market.notice() }}</p> }
      @if (market.error()) { <p class="notice warning" role="alert">{{ market.error() }}</p> }
    </section>
    <section class="panel"><h2>Guardar una copia de mi cartera</h2><p>Incluye instrumentos, saldos iniciales, aportaciones, valoraciones, planes y ejecuciones. Los datos de mercado se descargan o importan por separado.</p><div class="data-actions"><button class="primary" (click)="download()" [disabled]="disabled()">Descargar copia de mi cartera</button><button class="secondary" (click)="store.reload()" [disabled]="disabled()">Recargar desde IndexedDB</button></div>@if (notice()) { <p class="notice success" role="status">{{ notice() }}</p> }</section>
    <section class="panel"><h2>Restaurar mi cartera</h2><p>Se valida la copia antes de reemplazar su cartera. Descargue antes la copia actual; una copia inválida no cambia los datos guardados.</p><div class="field data-file"><label for="global-backup">Archivo de copia de cartera (.json)</label><input id="global-backup" type="file" accept=".json,application/json" (change)="choose($event)" [disabled]="disabled()"></div><button class="secondary" (click)="prepare()" [disabled]="disabled() || !file()">Revisar y restaurar…</button></section>
    <section class="panel"><h2>Privacidad</h2><p>El almacenamiento pertenece a <strong class="break-anywhere">{{ origin }}</strong>. No hay cuentas ni sincronización remota. Borrar los datos del navegador sin una copia elimina su cartera. Los archivos exportados no están cifrados: protéjalos.</p></section>
    @if (error()) { <p class="notice danger" role="alert">{{ error() }}</p> }
    <dialog #updating class="dialog loading-dialog" aria-labelledby="market-updating-title" aria-describedby="market-updating-description" (cancel)="cancelUpdate($event)"><h2 id="market-updating-title">Actualizando mercado…</h2><p id="market-updating-description">Descargando, validando y guardando los datos. Espere a que termine; no se enviará ninguna orden.</p><progress aria-label="Actualización de mercado en curso"></progress></dialog>
    <app-confirm-dialog #dialog title="¿Reemplazar mi cartera?" body="La copia sustituirá los instrumentos, saldos, aportaciones y pasos de esta cartera. No cambia el mercado. No podrá deshacerlo sin una copia anterior." confirmLabel="Restaurar cartera" [danger]="true" [busy]="store.busy()" [error]="restoreError()" (confirmed)="restore()" />
  `,
  styles: [`.loading-dialog { text-align: center; max-width: 30rem; } .loading-dialog progress { width: 100%; min-height: 1rem; }`],
})
export class GlobalDataComponent {
  readonly store = inject(GlobalStore);
  readonly market = inject(MarketStore);
  readonly origin = location.origin;
  readonly file = signal<File | null>(null);
  readonly reading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly restoreError = signal<Problem | null>(null);
  readonly disabled = computed(() => this.store.busy() || this.market.busy() || this.reading());
  private readonly dialog = viewChild.required<ConfirmDialogComponent>('dialog');
  private readonly updating = viewChild.required<ElementRef<HTMLDialogElement>>('updating');
  constructor() {
    effect(() => {
      const busy = this.market.busy();
      const dialog = this.updating().nativeElement;
      if (busy && !dialog.open) dialog.showModal();
      else if (!busy && dialog.open) dialog.close();
    });
  }
  cancelUpdate(event: Event): void { if (this.market.busy()) event.preventDefault(); }
  private backupText = '';
  choose(event: Event): void { this.file.set((event.target as HTMLInputElement).files?.item(0) ?? null); this.error.set(''); }
  download(): void {
    if (this.disabled()) return;
    try { downloadBlob(this.store.exportJson(), `stable-funds-${new Date().toISOString().slice(0, 10)}.json`, 'application/json;charset=utf-8'); this.notice.set('Copia de su cartera descargada.'); }
    catch (error) { this.error.set(errorMessage(error)); }
  }
  async importMarket(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.item(0);
    if (!file || this.disabled()) return;
    this.reading.set(true);
    try { await this.market.importMarket(await file.text()); }
    catch (error) { this.error.set(errorMessage(error)); }
    finally { this.reading.set(false); }
  }
  async prepare(): Promise<void> {
    const file = this.file(); if (!file || this.disabled()) return;
    this.reading.set(true); this.restoreError.set(null);
    try { this.backupText = await file.text(); this.dialog().open(); }
    catch (error) { this.error.set(errorMessage(error)); }
    finally { this.reading.set(false); }
  }
  async restore(): Promise<void> {
    if (await this.store.importJson(this.backupText)) this.dialog().close();
    else this.restoreError.set({ title: 'No se ha restaurado la copia. ', message: this.store.mutationError() || 'Archivo o almacenamiento no válido.' });
  }
}
