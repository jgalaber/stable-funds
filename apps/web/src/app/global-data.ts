import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ConfirmDialogComponent } from './confirm-dialog';
import { downloadBlob } from './data';
import { GlobalStore } from './global-store';
import { errorMessage, type Problem } from './store';

@Component({
  selector: 'app-global-data', standalone: true,
  imports: [RouterLink, ConfirmDialogComponent],
  template: `
    <header class="page-heading"><div><p class="eyebrow">COPIA GLOBAL INDEPENDIENTE</p><h1>Datos de la cartera global</h1><p>Configuración, planes, ejecuciones, instrumentos y valoraciones de GLOBAL_PORTFOLIO_V1.</p></div></header>
    <section class="panel"><p class="eyebrow">EXPORTAR SIN SUBIR DATOS</p><h2>Descargar copia JSON global</h2><p>El archivo se genera en este navegador. No contiene credenciales ni sustituye la copia completa de las antiguas carteras V3.</p><div class="data-actions"><button type="button" class="primary" (click)="download()" [disabled]="disabled()">Descargar copia global JSON</button><button type="button" class="secondary" (click)="reload()" [disabled]="disabled()">Recargar desde IndexedDB</button></div>@if (notice()) { <p class="notice success" role="status">{{ notice() }}</p> }</section>
    <section class="panel"><p class="eyebrow">RESTAURACIÓN CON VALIDACIÓN</p><h2>Reemplazar los datos globales</h2><p id="global-restore-help">Sólo acepta una copia con formato stable-funds-global, versión 1. Una copia inválida no cambia el estado guardado. Descargue antes la copia actual.</p><div class="field data-file"><label for="global-backup">Archivo de copia global (.json)</label><input id="global-backup" type="file" accept=".json,application/json" (change)="choose($event)" [disabled]="disabled()" aria-describedby="global-restore-help"></div><button type="button" class="secondary" (click)="prepare()" [disabled]="disabled() || !file()">Revisar y restaurar copia global…</button></section>
    <section class="panel"><h2>Privacidad y separación</h2><ul class="source-list"><li>Los datos globales se guardan en IndexedDB, vinculados a este origen: <strong class="break-anywhere">{{ origin }}</strong>.</li><li>La restauración global no mezcla ni reemplaza las carteras V3 existentes. La copia V3 también sigue disponible.</li><li>No hay cuentas, sincronización remota ni recuperación si borra los datos del navegador sin una copia.</li></ul><a routerLink="/carteras/datos" class="text-link">Abrir copias de las carteras V3 →</a></section>
    @if (error()) { <p class="notice danger" role="alert">{{ error() }}</p> }
    <app-confirm-dialog #dialog title="¿Reemplazar la cartera global local?" [body]="'El archivo «' + (file()?.name ?? '') + '» sustituirá únicamente el estado GLOBAL_PORTFOLIO_V1 de este navegador. Las carteras V3 se conservan. La acción no se puede deshacer sin una copia anterior.'" confirmLabel="Reemplazar datos globales" [danger]="true" [busy]="store.busy()" [error]="restoreError()" (confirmed)="restore()" (closed)="backupText = ''" />
  `,
})
export class GlobalDataComponent {
  readonly store = inject(GlobalStore);
  readonly origin = location.origin;
  readonly file = signal<File | null>(null);
  readonly reading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly restoreError = signal<Problem | null>(null);
  readonly disabled = computed(() => this.store.busy() || this.reading());
  private readonly dialog = viewChild.required<ConfirmDialogComponent>('dialog');
  backupText = '';
  choose(event: Event): void { this.file.set((event.target as HTMLInputElement).files?.item(0) ?? null); this.error.set(''); }
  download(): void {
    if (this.disabled()) return;
    this.error.set(''); this.notice.set('');
    try { downloadBlob(this.store.exportJson(), `stable-funds-global-${new Date().toISOString().slice(0, 10)}.json`, 'application/json;charset=utf-8'); this.notice.set('Descarga de la copia global iniciada. Compruebe que el navegador la haya guardado.'); }
    catch (error) { this.error.set(errorMessage(error)); }
  }
  async reload(): Promise<void> { if (!await this.store.reload()) this.error.set(this.store.mutationError()); }
  async prepare(): Promise<void> {
    const file = this.file(); if (!file || this.disabled()) return;
    this.reading.set(true); this.error.set(''); this.restoreError.set(null);
    try { this.backupText = await file.text(); this.dialog().open(); }
    catch (error) { this.error.set(errorMessage(error)); }
    finally { this.reading.set(false); }
  }
  async restore(): Promise<void> {
    this.restoreError.set(null);
    if (await this.store.importJson(this.backupText)) this.dialog().close();
    else this.restoreError.set({ title: 'No se ha restaurado la copia global. ', message: this.store.mutationError() || 'El archivo no es válido o el almacenamiento no está disponible.' });
  }
}
