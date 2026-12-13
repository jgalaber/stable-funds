import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ExecutionInput, GlobalOperation } from '@stable-funds/global';
import { DayPipe, MoneyPipe, cents, euroInput } from './format';
import { FocusOnChangeDirective } from './focus';
import { GlobalStore } from './global-store';
import type { Problem } from './store';

type ExecutionMode = 'submit' | 'confirm' | 'correct';

@Component({
  selector: 'app-global-execution-dialog', standalone: true,
  imports: [FormsModule, MoneyPipe, DayPipe, FocusOnChangeDirective],
  template: `
    <dialog #dialog class="dialog global-dialog" aria-labelledby="execution-title" aria-describedby="execution-description" (cancel)="cancel($event)" (close)="error.set(null)">
      @if (operation(); as operation) {
        <h2 id="execution-title" class="dialog-title">{{ mode() === 'submit' ? 'Marcar operación como enviada' : (mode() === 'correct' ? 'Añadir una corrección al historial' : 'Registrar ejecución real') }}</h2>
        <p id="execution-description">{{ operation.reason }}</p>
        <dl class="facts-grid execution-summary"><div><dt>Bloque / activo</dt><dd>{{ operation.block === 'V3' ? 'V9' : operation.block }} · {{ operation.asset }}</dd></div><div><dt>Objetivo</dt><dd>{{ operation.targetCents | money }}</dd></div><div><dt>Ya ejecutado</dt><dd>{{ operation.executedCents | money }}</dd></div><div><dt>Pendiente</dt><dd>{{ operation.remainingCents | money }}</dd></div></dl>
        <form (ngSubmit)="save()" #executionForm="ngForm">
          <div class="form-grid">
            <div class="field"><label for="execution-amount">Importe {{ mode() === 'submit' ? 'enviado' : (mode() === 'correct' ? 'de corrección' : 'ejecutado') }} (EUR) *</label><input id="execution-amount" name="amount" type="text" inputmode="decimal" [(ngModel)]="amount" required [disabled]="store.busy()" aria-describedby="execution-amount-help"><small id="execution-amount-help">{{ mode() === 'correct' ? 'Use un importe negativo para revertir total o parcialmente, o positivo para completar. Nunca sustituye registros anteriores.' : 'Puede registrar una ejecución parcial. El resto seguirá pendiente.' }}</small></div>
            <div class="field"><label for="execution-date">Fecha efectiva *</label><input id="execution-date" name="effectiveAt" type="date" [(ngModel)]="effectiveAt" required [disabled]="store.busy()"></div>
            <div class="field"><label for="execution-units">Unidades</label><input id="execution-units" name="units" type="text" inputmode="decimal" [(ngModel)]="units" [disabled]="store.busy()" aria-describedby="execution-units-help"><small id="execution-units-help">Sólo si constan en el justificante; se conservan como texto decimal.</small></div>
            <div class="field"><label for="execution-price">Precio por unidad</label><input id="execution-price" name="price" type="text" inputmode="decimal" [(ngModel)]="price" [disabled]="store.busy()"></div>
            @if (!operation.bitcoinSaleId) { <div class="field"><label for="execution-fees">Comisiones (EUR)</label><input id="execution-fees" name="fees" type="text" inputmode="decimal" [(ngModel)]="fees" [disabled]="store.busy()"></div> }
            <div class="field full-field"><label for="execution-notes">Notas</label><input id="execution-notes" name="notes" type="text" [(ngModel)]="notes" [disabled]="store.busy()"></div>
          </div>
          @if (mode() === 'confirm') { <p class="notice info">Si el importe es menor que {{ operation.remainingCents | money }}, se añadirá una ejecución parcial. Si completa el pendiente, la operación quedará liquidada. Liquidación posterior: {{ operation.settlementDue | day }}.</p> }
          @if (mode() === 'correct') { <p class="notice warning">La corrección se añadirá como otro ExecutionRecord. Si deja un resto pendiente, la operación volverá a ejecución parcial; los registros anteriores permanecen intactos.</p> }
          <p class="hint">Esta acción sólo registra información en IndexedDB; no envía órdenes a ninguna entidad. Las ejecuciones anteriores no se editan: una corrección debe añadirse como un nuevo registro permitido por el estado de la operación.</p>
          @if (error(); as problem) { <p class="notice danger" role="alert" tabindex="-1" [focusOnChange]="problem"><strong>{{ problem.title }}</strong>{{ problem.message }}</p> }
          <div class="dialog-actions"><button type="button" class="secondary" (click)="close()" [disabled]="store.busy()">Cancelar</button><button type="submit" class="primary" [disabled]="executionForm.invalid || store.busy()">{{ store.busy() ? 'Guardando…' : (mode() === 'submit' ? 'Guardar envío' : 'Añadir ejecución') }}</button></div>
        </form>
      }
    </dialog>
  `,
})
export class GlobalExecutionDialogComponent {
  readonly store = inject(GlobalStore);
  readonly operation = signal<GlobalOperation | null>(null);
  readonly mode = signal<ExecutionMode>('confirm');
  readonly error = signal<Problem | null>(null);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  amount = ''; effectiveAt = ''; units = ''; price = ''; fees = ''; notes = '';

  open(operation: GlobalOperation, mode: ExecutionMode): void {
    if (this.store.busy()) return;
    this.operation.set(operation); this.mode.set(mode); this.error.set(null);
    this.amount = mode === 'correct' ? '' : euroInput(operation.remainingCents);
    const now = new Date();
    this.effectiveAt = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    this.units = ''; this.price = ''; this.fees = ''; this.notes = '';
    if (!this.dialog().nativeElement.open) this.dialog().nativeElement.showModal();
  }
  close(): void { this.dialog().nativeElement.close(); }
  cancel(event: Event): void { if (this.store.busy()) event.preventDefault(); }

  async save(): Promise<void> {
    const operation = this.operation();
    if (!operation || this.store.busy()) return;
    this.error.set(null);
    let amountCents: number | null;
    if (this.mode() === 'correct') {
      const normalized = this.amount.trim().replace(',', '.');
      const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
      amountCents = match ? Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0')) : null;
      if (amountCents !== null) amountCents *= match?.[1] ? -1 : 1;
      if (amountCents !== null && (!Number.isSafeInteger(amountCents) || amountCents === 0 || operation.executedCents + amountCents < 0 || operation.executedCents + amountCents > operation.targetCents)) amountCents = null;
      if (amountCents === null) {
        this.error.set({ title: 'Revise la corrección. ', message: 'Use un importe con signo y hasta dos decimales. El ejecutado resultante debe quedar entre cero y el objetivo de la operación.' }); return;
      }
    } else {
      amountCents = cents(this.amount);
      if (amountCents === null || amountCents <= 0 || amountCents > operation.remainingCents) {
        this.error.set({ title: 'Revise el importe. ', message: `Debe ser mayor que cero y no superar el pendiente de ${euroInput(operation.remainingCents)} EUR, con un máximo de dos decimales.` }); return;
      }
    }
    if (!this.effectiveAt) { this.error.set({ title: 'Falta la fecha efectiva. ', message: 'Indique la fecha que consta en la operación.' }); return; }
    const normalizedPrice = this.price.trim().replace(',', '.');
    const parsedPrice = normalizedPrice ? Number(normalizedPrice) : null;
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) {
      this.error.set({ title: 'Revise el precio. ', message: 'Debe ser un número positivo o dejar el campo vacío.' }); return;
    }
    const feesCents = this.fees.trim() ? cents(this.fees) : null;
    if (this.fees.trim() && feesCents === null) {
      this.error.set({ title: 'Revise las comisiones. ', message: 'Use un importe no negativo con un máximo de dos decimales.' }); return;
    }
    const input: ExecutionInput = {
      amountCents, effectiveAt: this.effectiveAt,
      ...(this.units.trim() ? { units: this.units.trim() } : {}),
      ...(parsedPrice !== null ? { price: parsedPrice } : {}),
      ...(feesCents !== null ? { feesCents } : {}),
      ...(this.notes.trim() ? { notes: this.notes.trim() } : {}),
    };
    const saved = this.mode() === 'submit' ? await this.store.submitOperation(operation.id, input) : await this.store.confirmOperation(operation.id, input);
    if (saved) this.close();
    else this.error.set({ title: 'No se ha guardado la ejecución. ', message: this.store.mutationError() || 'Recargue los datos y vuelva a intentarlo.' });
  }
}
