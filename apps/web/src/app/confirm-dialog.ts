import { Component, ElementRef, input, output, viewChild } from '@angular/core';
import type { Problem } from './store';
import { FocusOnChangeDirective } from './focus';

/** Confirmation in a native modal dialog: focus is trapped, Esc cancels and focus returns to the trigger. */
@Component({
  selector: 'app-confirm-dialog', standalone: true, imports: [FocusOnChangeDirective],
  template: `
    <dialog #element class="dialog" [attr.aria-labelledby]="id + '-title'" [attr.aria-describedby]="id + '-body'" (cancel)="cancel($event)" (close)="closed.emit()">
      @if (receipt(); as receipt) {
        <h2 class="dialog-title" [id]="id + '-title'" tabindex="-1" [focusOnChange]="receipt">{{ receipt.title }}</h2>
        <p [id]="id + '-body'">{{ receipt.text }}</p>
        <div class="dialog-actions"><button type="button" class="primary" (click)="close()">Aceptar</button></div>
      } @else {
        <h2 class="dialog-title" [id]="id + '-title'">{{ title() }}</h2>
        <p [id]="id + '-body'">{{ body() }}</p>
        <ng-content />
        @if (error(); as error) { <p class="notice danger" role="alert" tabindex="-1" [focusOnChange]="error"><strong>{{ error.title }}</strong>{{ error.message }}</p> }
        <div class="dialog-actions">
          <button type="button" class="secondary" (click)="close()" [disabled]="busy()">{{ cancelLabel() }}</button>
          <button type="button" class="primary" [class.danger-button]="danger()" [disabled]="busy()" (click)="confirmed.emit()">{{ busy() ? 'Aplicando…' : confirmLabel() }}</button>
        </div>
      }
    </dialog>
  `,
})
export class ConfirmDialogComponent {
  private static nextId = 0;
  readonly id = `confirm-${ConfirmDialogComponent.nextId++}`;
  readonly title = input.required<string>();
  readonly body = input.required<string>();
  readonly confirmLabel = input('Confirmar');
  readonly cancelLabel = input('Cancelar');
  /** Red button for the option that takes something away. */
  readonly danger = input(false);
  readonly busy = input(false);
  readonly error = input<Problem | null>(null);
  /** Once set, the dialog turns into the receipt of the action; the only way out is «Aceptar». */
  readonly receipt = input<{ title: string; text: string } | null>(null);
  readonly confirmed = output<void>();
  readonly closed = output<void>();
  private readonly element = viewChild.required<ElementRef<HTMLDialogElement>>('element');
  open(): void { if (!this.element().nativeElement.open) this.element().nativeElement.showModal(); }
  close(): void { this.element().nativeElement.close(); }
  /** Esc must not dismiss a request that is already running. */
  cancel(event: Event): void { if (this.busy()) event.preventDefault(); }
}
