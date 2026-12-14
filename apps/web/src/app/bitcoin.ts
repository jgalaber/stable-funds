import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { saleAmounts, type BitcoinSaleInput } from '@stable-funds/global';
import { cents, DayPipe, euroInput, MoneyPipe, RatioPipe } from './format';
import { GlobalExecutionDialogComponent } from './global-execution-dialog';
import { GlobalStore } from './global-store';

@Component({
  selector: 'app-bitcoin',
  standalone: true,
  imports: [FormsModule, RouterLink, DayPipe, MoneyPipe, RatioPipe, GlobalExecutionDialogComponent],
  templateUrl: './bitcoin.html',
  styles: [`
    .summary, .order { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
    .summary strong { font-size: 1.4rem; font-variant-numeric: tabular-nums; }
    .order, details { border-top: 1px solid var(--line); margin-top: .8rem; padding-top: .8rem; }
    .order div { flex: 1 1 14rem; min-width: 0; overflow-wrap: anywhere; }
    .order small { display: block; color: var(--muted); margin-top: .25rem; }
    .ack { display: flex; align-items: center; gap: .65rem; margin-block: 1rem; }
    .ack input { min-height: 1.25rem; width: 1.25rem; flex-shrink: 0; }
    .summary button { transition: none; }
    .gain { color: var(--accent); }
    summary { cursor: pointer; font-weight: 600; }
  `],
})
export class BitcoinComponent {
  readonly store = inject(GlobalStore);
  readonly dashboard = computed(() => this.store.dashboard().data!);
  readonly review = computed(() => this.dashboard().bitcoin);
  readonly names: Record<string, string> = { V3: 'V9', STOCK: 'Stock picking', HEALTHCARE: 'Salud', GOLD: 'Oro', EUROPE: 'MSCI Europe', EMERGING_MARKETS: 'Mercados emergentes', BITCOIN: 'Bitcoin', WORLD: 'MSCI World', SP500: 'S&P 500', NASDAQ: 'Nasdaq 100', CASH: 'Monetario EUR' };
  readonly missing = computed(() => this.review().missing.map(key => this.names[key]).join(', '));
  readonly positions = computed(() => this.store.instruments().filter(i => i.asset === 'BITCOIN').flatMap(i => {
    const holding = this.dashboard().holdings.find(h => h.instrumentId === i.id);
    return holding?.valueCents ? [{ ...holding, name: i.name }] : [];
  }));
  readonly today = new Date().toISOString().slice(0, 10);
  readonly error = signal('');
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('saleDialog');
  instrumentId = ''; gross = ''; cost = ''; fees = ''; reserve = ''; date = ''; confirmed = false;
  instrument(id: string | null) { return this.store.instruments().find(item => item.id === id); }
  get position() { return this.positions().find(item => item.instrumentId === this.instrumentId); }
  get input(): BitcoinSaleInput | null {
    const grossCents = cents(this.gross), costCents = cents(this.cost), feesCents = cents(this.fees), taxReserveCents = cents(this.reserve);
    if (!grossCents || costCents === null || feesCents === null || taxReserveCents === null || !this.position) return null;
    return { grossCents, costCents, feesCents, taxReserveCents, effectiveAt: this.date, instrumentId: this.instrumentId };
  }
  get preview() {
    const input = this.input;
    if (!input) return null;
    const { valueCents, baseCents } = this.review();
    const after = (baseCents ?? 0) - input.feesCents - input.taxReserveCents;
    const weight = after > 0 && valueCents !== null && valueCents >= input.grossCents ? (valueCents - input.grossCents) / after : null;
    return { ...saleAmounts(input), weight };
  }
  open() {
    this.instrumentId = this.positions()[0]?.instrumentId ?? '';
    this.gross = this.review().suggestedCents ? euroInput(this.review().suggestedCents) : '';
    this.cost = ''; this.fees = '0'; this.reserve = '0'; this.date = this.today; this.confirmed = false;
    this.error.set('');
    this.dialog().nativeElement.showModal();
  }
  async save() {
    const input = this.input;
    if (!input || !this.confirmed || this.store.busy()) return;
    if (await this.store.recordBitcoinSale(input)) this.dialog().nativeElement.close();
    else this.error.set(this.store.mutationError());
  }
}
