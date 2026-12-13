import { BitcoinComponent } from './bitcoin';
import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { HoldingInput } from '@stable-funds/global';
import { ConfirmDialogComponent } from './confirm-dialog';
import { DayPipe, MoneyPipe, cents } from './format';
import { GlobalStore } from './global-store';
import type { Problem } from './store';

@Component({
  selector: 'app-global-holdings', standalone: true,
  imports: [BitcoinComponent, FormsModule, RouterLink, ConfirmDialogComponent, DayPipe, MoneyPipe],
  template: `
    <header class="page-heading"><div><p class="eyebrow">REGISTRO PERSONAL</p><h1>Mi cartera</h1><p>Lo que tiene invertido, fondo a fondo. Importes declarados por usted, sin estimar precios ni rentabilidades.</p></div><a routerLink="/instrumentos" class="text-link">Configurar instrumentos →</a></header>
    @if (store.dashboard().error; as error) { <p class="notice danger" role="alert">{{ error }}</p> }
    <app-bitcoin />
    @if (!hasHoldings()) {
    <section class="panel" aria-labelledby="holdings-start-title">
      <p class="eyebrow">SU PUNTO DE PARTIDA</p><h2 id="holdings-start-title">Empiece por lo que ya tiene</h2>
      <p>Si ya tenía inversiones, registre su importe invertido y su valor actual como saldo inicial. Si acaba de hacer su primera compra, registre solo esa aportación ya ejecutada.</p>
      <p class="hint">Son dos formas distintas de empezar: no registre la misma compra como saldo inicial y como aportación. Estos registros no envían órdenes a ninguna entidad. Tampoco vuelva a registrar aquí una ejecución que ya haya confirmado en el plan.</p>
      @if (store.instruments().length) {
        <div class="dialog-actions"><button type="button" class="primary" (click)="open('OPENING')" [disabled]="store.busy()">Registrar lo que ya tengo</button><button type="button" class="secondary" (click)="open('CONTRIBUTION')" [disabled]="store.busy()">Registrar primera aportación</button></div>
      } @else {
        <p class="notice info">Primero configure los instrumentos reales de su cartera. No se crean fondos ni saldos de ejemplo.</p><a routerLink="/instrumentos" class="text-link">Añadir mis instrumentos →</a>
      }
    </section>
    }
    <section aria-labelledby="holdings-list-title"><div class="section-heading"><h2 id="holdings-list-title">Fondos e instrumentos</h2>@if (hasHoldings()) { <button type="button" class="secondary" (click)="open('CONTRIBUTION')" [disabled]="store.busy()">Registrar otra aportación</button> }</div>
      <div class="holdings-grid">
        @for (card of cards(); track card.instrument.id) {
          <article class="panel holding-card"><h3>{{ card.instrument.name }}</h3><p>{{ card.instrument.entity }}</p><p class="hint break-anywhere">ISIN {{ card.instrument.isin }} · {{ card.instrument.currency }}</p>
            <dl><div><dt>Importe invertido (coste)</dt><dd>{{ (card.holding?.effectiveAt ? card.holding?.investedCents : null) | money }}</dd></div><div><dt>Valor actual</dt><dd>{{ card.holding?.valueCents | money }}</dd></div><div><dt>Fecha del registro</dt><dd>{{ card.holding?.effectiveAt | day }}</dd></div></dl>
            @if (card.holding?.effectiveAt) { <button type="button" class="secondary" (click)="open('VALUATION', card.instrument.id)" [disabled]="store.busy()">Actualizar valoración<span class="sr-only"> de {{ card.instrument.name }}</span></button> }
            @else { <p class="hint">Sin posición registrada. Un importe desconocido no equivale a cero.</p><button type="button" class="secondary" (click)="open('OPENING', card.instrument.id)" [disabled]="store.busy()">Registrar saldo inicial<span class="sr-only"> de {{ card.instrument.name }}</span></button> }
          </article>
        } @empty { <p class="hint">Los instrumentos que configure aparecerán aquí.</p> }
      </div>
    </section>
    <app-confirm-dialog #holdingDialog [title]="title" [body]="description" confirmLabel="Guardar registro" [busy]="store.busy()" [error]="error()" (confirmed)="submitForm()">
      <form #holdingForm (ngSubmit)="save()" class="holding-form">
        <div class="field"><label for="holding-instrument">Instrumento *</label><select id="holding-instrument" name="instrument" [(ngModel)]="instrumentId" required [disabled]="store.busy()"><option value="" disabled>Seleccione un instrumento</option>@for (instrument of store.instruments(); track instrument.id) { <option [value]="instrument.id">{{ instrument.name }} · {{ instrument.entity }} · {{ instrument.isin }}</option> }</select></div>
        @if (kind !== 'VALUATION') {
          <div class="field"><label for="holding-invested">{{ kind === 'OPENING' ? 'Importe total invertido hasta la fecha (EUR) *' : 'Importe de la aportación ejecutada (EUR) *' }}</label><input id="holding-invested" name="invested" type="text" inputmode="decimal" [(ngModel)]="invested" required [disabled]="store.busy()" aria-describedby="holding-invested-help"><p id="holding-invested-help" class="hint">{{ kind === 'OPENING' ? 'El coste acumulado de esta posición, no su valor de mercado. Solo se puede registrar un saldo inicial por instrumento.' : 'Solo dinero nuevo realmente invertido. No incluya aportaciones previstas ni compras ya registradas.' }}</p></div>
        }
        <div class="field"><label for="holding-value">{{ kind === 'CONTRIBUTION' ? 'Valor añadido por esta aportación (EUR, opcional)' : 'Valor actual total de la posición (EUR) *' }}</label><input id="holding-value" name="value" type="text" inputmode="decimal" [(ngModel)]="value" [required]="kind !== 'CONTRIBUTION'" [disabled]="store.busy()" aria-describedby="holding-value-help"><p id="holding-value-help" class="hint">{{ kind === 'CONTRIBUTION' ? 'Si lo deja vacío, se suma el mismo importe que la aportación. Si indica otro valor, se suma ese valor; no sustituye el total de la posición.' : 'Copie el valor de su entidad para la fecha indicada. No se calcula a partir de cotizaciones.' }}</p></div>
        <div class="field"><label for="holding-date">Fecha efectiva *</label><input id="holding-date" name="date" type="date" [(ngModel)]="effectiveAt" [max]="today" required [disabled]="store.busy()"></div>
        <p class="hint">Todos los importes se registran en EUR. Si su instrumento cotiza en otra divisa, use los importes en EUR de su entidad.</p>
        <button type="submit" hidden>Guardar registro</button>
      </form>
    </app-confirm-dialog>
  `,
  styles: [`
    .holdings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 1rem; }
    .holding-card { min-width: 0; } .holding-card h3 { overflow-wrap: anywhere; }
    dl { display: grid; gap: .85rem; margin-block: 1.5rem; } dt { font-size: .85rem; } dd { margin: .25rem 0 0; font-variant-numeric: tabular-nums; font-weight: 600; }
    .holding-form { display: grid; gap: 1rem; } button, select, input { min-height: 44px; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
  `],
})
export class GlobalHoldingsComponent {
  readonly store = inject(GlobalStore);
  private readonly dialog = viewChild.required<ConfirmDialogComponent>('holdingDialog');
  private readonly form = viewChild.required<ElementRef<HTMLFormElement>>('holdingForm');
  readonly cards = computed(() => {
    const holdings = this.store.dashboard().data?.holdings ?? [];
    return this.store.instruments().map(instrument => ({ instrument, holding: holdings.find(holding => holding.instrumentId === instrument.id) }));
  });
  readonly hasHoldings = computed(() => this.cards().some(card => card.holding?.effectiveAt));
  readonly error = signal<Problem | null>(null);
  kind: HoldingInput['kind'] = 'OPENING';
  instrumentId = ''; invested = ''; value = ''; effectiveAt = '';
  readonly today = new Date().toISOString().slice(0, 10);
  get title(): string { return this.kind === 'OPENING' ? 'Registrar lo que ya tengo' : this.kind === 'CONTRIBUTION' ? 'Registrar aportación ejecutada' : 'Actualizar valoración'; }
  get description(): string { return this.kind === 'VALUATION' ? 'Actualiza únicamente el valor actual. No cambia el coste invertido ni registra una compra.' : this.kind === 'OPENING' ? 'Declara el saldo inicial de un instrumento, sin duplicar aportaciones anteriores.' : 'Añade una compra que ya se ha ejecutado. No envía una orden ni modifica el plan mensual.'; }
  open(kind: HoldingInput['kind'], instrumentId = ''): void {
    this.kind = kind; this.instrumentId = instrumentId; this.invested = ''; this.value = ''; this.effectiveAt = this.today; this.error.set(null);
    this.dialog().open();
  }
  submitForm(): void { this.form().nativeElement.requestSubmit(); }
  async save(): Promise<void> {
    if (this.store.busy()) return;
    this.error.set(null);
    const instrument = this.store.instruments().find(item => item.id === this.instrumentId);
    const holding = this.store.dashboard().data?.holdings.find(item => item.instrumentId === this.instrumentId);
    const investedCents = this.kind === 'VALUATION' ? holding?.investedCents ?? null : cents(this.invested);
    const valueCents = this.kind === 'CONTRIBUTION' && !this.value.trim() ? investedCents : cents(this.value);
    if (!instrument || investedCents === null || valueCents === null || (this.kind === 'CONTRIBUTION' && investedCents <= 0)) {
      this.error.set({ title: 'Revise los importes. ', message: 'Seleccione un instrumento configurado e indique importes en EUR no negativos con un máximo de dos decimales. La aportación debe ser mayor que cero.' }); return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.effectiveAt) || !Number.isFinite(Date.parse(this.effectiveAt)) || new Date(this.effectiveAt).toISOString().slice(0, 10) !== this.effectiveAt) {
      this.error.set({ title: 'Revise la fecha. ', message: 'Indique la fecha efectiva del saldo, aportación o valoración.' }); return;
    }
    if (await this.store.recordHolding({ instrumentId: instrument.id, investedCents, valueCents, effectiveAt: this.effectiveAt, kind: this.kind })) this.dialog().close();
    else this.error.set({ title: 'No se ha guardado el registro. ', message: this.store.mutationError() || 'El almacenamiento no está disponible. Conserve los datos y vuelva a intentarlo.' });
  }
}
