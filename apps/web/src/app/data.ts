import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { PortfolioStore, errorMessage, type Problem } from './store';
import { ConfirmDialogComponent } from './confirm-dialog';
import { DayPipe } from './format';

/** Download the workspace output verbatim; neither export is sent to the hosting provider. */
export function downloadBlob(text: string, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

@Component({
  selector: 'app-data', standalone: true, imports: [ConfirmDialogComponent, DayPipe],
  template: `
    <header class="page-heading"><div><p class="eyebrow">ALMACENAMIENTO LOCAL</p><h1>Datos y copias de seguridad</h1><p>Sus carteras y movimientos permanecen en este navegador. Importar o descargar archivos no los sube a ningún sitio.</p></div></header>
    <section class="panel" aria-labelledby="backup-title">
      <p class="eyebrow">COPIA COMPLETA RESTAURABLE</p><h2 id="backup-title">Guardar una copia JSON</h2>
      <p>Incluye todas las carteras, configuraciones, movimientos y datos de mercado con su procedencia. Los análisis se reconstruyen al restaurarla. Guárdela fuera del navegador y repita la copia después de registrar hechos importantes.</p>
      <div class="data-actions"><button type="button" class="primary" (click)="download('json')" [disabled]="disabled()">Descargar copia JSON</button><button type="button" class="secondary" (click)="download('csv')" [disabled]="disabled()">Descargar movimientos CSV (consulta)</button></div>
      <p class="hint">El CSV exporta el libro de todas las carteras para consulta en una hoja de cálculo; no es una copia restaurable y no se importa como movimientos. Estos archivos contienen información financiera personal: protéjalos al compartirlos.</p>
    </section>
    <section class="panel" aria-labelledby="restore-title">
      <p class="eyebrow">REEMPLAZO COMPLETO</p><h2 id="restore-title">Restaurar una copia JSON</h2>
      <p id="restore-help">Reemplaza todas las carteras y el mercado de este navegador; no mezcla ni duplica movimientos. Descargue antes la copia actual. Una copia inválida no cambia los datos guardados.</p>
      <div class="field data-file"><label for="backup-file">Archivo de copia Stable Funds (.json)</label><input id="backup-file" type="file" accept=".json,application/json" (change)="chooseFile($event, 'backup')" [disabled]="disabled()" aria-describedby="restore-help"></div>
      <button type="button" class="secondary" (click)="prepareRestore()" [disabled]="disabled() || !backupFile()">Revisar reemplazo y restaurar…</button>
    </section>
    <section class="panel" aria-labelledby="market-title">
      <p class="eyebrow">SOLO PRECIOS Y PROCEDENCIA</p><h2 id="market-title">Actualizar el mercado</h2>
      <p id="market-help">Importe un dataset de mercado JSON o CSV estándar con su auditoría de procedencia. No importa dinero ni movimientos personales. Un JSON N15 congelado de investigación no sirve como mercado operativo.</p>
      <div class="field data-file"><label for="market-file">Archivo de mercado (.json o .csv)</label><input id="market-file" type="file" accept=".json,.csv,application/json,text/csv" (change)="chooseFile($event, 'market')" [disabled]="disabled()" aria-describedby="market-help"></div>
      <div class="data-actions"><button type="button" class="primary" (click)="importMarket()" [disabled]="disabled() || !marketFile()">Importar mercado y recalcular</button><button type="button" class="secondary" (click)="store.updateMarket()" [disabled]="disabled()">Actualizar desde market.json</button></div>
      <p class="hint">La actualización automática es una descarga GET de market.json en este mismo alojamiento, si existe. No envía sus carteras. Si falta el archivo (404) o no hay red, se conserva el mercado anterior, sin inventar precios ni señales. El análisis se realiza localmente al abrir, guardar o actualizar; con la ventana cerrada no hay análisis, avisos ni Telegram.</p>
      <p class="hint">Último cierre guardado: {{ store.status().data?.lastSession | day }}. Revise las advertencias de antigüedad y procedencia antes de interpretar el análisis.</p>
    </section>
    <section class="panel" aria-labelledby="privacy-title">
      <p class="eyebrow">CONSERVACIÓN Y PRIVACIDAD</p><h2 id="privacy-title">Este navegador no sustituye una copia de seguridad</h2>
      <ul class="source-list">
        <li>Los datos se guardan en IndexedDB, vinculados a este origen: <strong class="break-anywhere">{{ origin }}</strong>. Otro navegador, perfil, dispositivo, dominio o puerto no comparte el libro.</li>
        <li>Borrar los datos del sitio o del navegador elimina las carteras locales. En navegación privada el almacenamiento puede bloquearse o desaparecer al cerrar las ventanas. Exporte JSON antes de borrar, cambiar de dispositivo o cerrar una sesión privada.</li>
        <li>No hay cuentas, sincronización remota ni recuperación de contraseñas. Cualquier persona con acceso a este perfil del navegador puede abrir sus carteras.</li>
        <li>Puede solicitar almacenamiento persistente para reducir el borrado automático por falta de espacio. El navegador decide si lo concede; no evita un borrado manual ni sustituye la copia JSON.</li>
      </ul>
      <div class="data-actions"><button type="button" class="secondary" (click)="requestPersistence()" [disabled]="disabled() || !canPersist">Solicitar almacenamiento persistente (opcional)</button><button type="button" class="secondary" (click)="store.reload()" [disabled]="disabled()">Recargar datos de este navegador</button></div>
      @if (persistenceNotice()) { <p class="notice info" role="status">{{ persistenceNotice() }}</p> }
      @if (!canPersist) { <p class="hint">Este navegador no ofrece la solicitud de almacenamiento persistente.</p> }
    </section>
    @if (fileError()) { <p class="notice danger" role="alert">{{ fileError() }}</p> }
    @if (downloadNotice()) { <p class="notice success" role="status">{{ downloadNotice() }}</p> }
    <app-confirm-dialog #restoreDialog title="¿Reemplazar todos los datos locales?" [body]="restoreBody()" confirmLabel="Reemplazar y restaurar JSON" [danger]="true" [busy]="store.busy()" [error]="restoreError()" (confirmed)="restore()" (closed)="clearRestore()" />
  `,
})
export class DataComponent {
  readonly store = inject(PortfolioStore);
  readonly origin = location.origin;
  readonly canPersist = typeof navigator.storage?.persist === 'function';
  readonly marketFile = signal<File | null>(null);
  readonly backupFile = signal<File | null>(null);
  readonly reading = signal(false);
  readonly fileError = signal('');
  readonly downloadNotice = signal('');
  readonly persistenceNotice = signal('');
  readonly restoreError = signal<Problem | null>(null);
  readonly disabled = computed(() => this.store.busy() || this.reading());
  readonly restoreBody = computed(() => `El archivo «${this.backupFile()?.name ?? ''}» sustituirá todas las carteras, configuraciones, movimientos y datos de mercado de este navegador. No se puede deshacer sin una copia JSON anterior. Los datos no se enviarán a ningún sitio.`);
  private readonly dialog = viewChild.required<ConfirmDialogComponent>('restoreDialog');
  private restoreText = '';

  chooseFile(event: Event, kind: 'backup' | 'market'): void {
    const file = (event.target as HTMLInputElement).files?.item(0) ?? null;
    (kind === 'backup' ? this.backupFile : this.marketFile).set(file);
    this.fileError.set(''); this.downloadNotice.set('');
  }
  async importMarket(): Promise<void> {
    const file = this.marketFile();
    if (!file || this.disabled()) return;
    this.reading.set(true); this.fileError.set('');
    try { await this.store.importMarket(await file.text()); }
    catch (error) { this.fileError.set(errorMessage(error)); }
    finally { this.reading.set(false); }
  }
  async prepareRestore(): Promise<void> {
    const file = this.backupFile();
    if (!file || this.disabled()) return;
    this.reading.set(true); this.fileError.set(''); this.restoreError.set(null);
    try { this.restoreText = await file.text(); this.dialog().open(); }
    catch (error) { this.fileError.set(errorMessage(error)); }
    finally { this.reading.set(false); }
  }
  async restore(): Promise<void> {
    this.restoreError.set(null);
    if (await this.store.importJson(this.restoreText)) this.dialog().close();
    else this.restoreError.set({ title: 'No se ha restaurado la copia', message: this.store.mutationError() || 'Espere a que termine la operación actual y vuelva a intentarlo.' });
  }
  clearRestore(): void { this.restoreText = ''; this.restoreError.set(null); }
  download(kind: 'json' | 'csv'): void {
    if (this.disabled()) return;
    this.fileError.set(''); this.downloadNotice.set('');
    try {
      const date = new Date().toISOString().slice(0, 10);
      if (kind === 'json') downloadBlob(this.store.exportJson(), `stable-funds-backup-${date}.json`, 'application/json;charset=utf-8');
      else downloadBlob(this.store.exportCsv(), `stable-funds-movimientos-${date}.csv`, 'text/csv;charset=utf-8');
      this.downloadNotice.set(`Se ha iniciado la descarga ${kind === 'json' ? 'de la copia JSON' : 'del CSV de consulta'}. Compruebe que el archivo se haya guardado.`);
    } catch (error) { this.fileError.set(errorMessage(error)); }
  }
  async requestPersistence(): Promise<void> {
    if (!this.canPersist || this.disabled()) return;
    this.reading.set(true);
    try {
      const granted = await navigator.storage.persist();
      this.persistenceNotice.set(granted ? 'El navegador ha concedido almacenamiento persistente. Siga guardando copias JSON: un borrado manual elimina los datos.' : 'El navegador no ha concedido almacenamiento persistente. Puede seguir usando la aplicación; guarde copias JSON fuera del navegador.');
    } catch (error) { this.persistenceNotice.set(`No se ha podido solicitar almacenamiento persistente: ${errorMessage(error)}`); }
    finally { this.reading.set(false); }
  }
}
