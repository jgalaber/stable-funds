import { Directive, ElementRef, effect, inject, input } from '@angular/core';

/**
 * Moves focus to its host whenever the bound value changes away from null.
 * Alerts and receipts replace the form the person was in, and the browser drops focus when the
 * submit button they were on turns disabled: without this, the new message would go unread.
 */
@Directive({ selector: '[focusOnChange]' })
export class FocusOnChangeDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly focusOnChange = input<unknown>(null);
  constructor() {
    effect(() => { if (this.focusOnChange() !== null) this.host.nativeElement.focus(); });
  }
}
