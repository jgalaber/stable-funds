import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { composition, illustrationRates, ProjectionService, type ProjectionScenario } from '@stable-funds/global';
import { cents, euroInput, MoneyPipe, RatioPipe } from './format';
import { GlobalStore } from './global-store';

const scenarios = [
  { key: 'pessimistic', label: 'Bajo', field: 'pessimisticCents', dash: '3 5' },
  { key: 'median', label: 'Central', field: 'medianCents', dash: '' },
  { key: 'optimistic', label: 'Alto', field: 'optimisticCents', dash: '10 4' },
] as const;
type Scenario = typeof scenarios[number];
const years = Array.from({ length: 21 }, (_, year) => year);
const simulator = new ProjectionService();
const compact = new Intl.NumberFormat('es-ES', { notation: 'compact', maximumSignificantDigits: 3 });
const rateInput = (rate: number) => String(Number((100 * rate).toFixed(6))).replace('.', ',');

@Component({
  selector: 'app-global-projections', standalone: true,
  imports: [FormsModule, RouterLink, MoneyPipe, RatioPipe],
  templateUrl: './global-projections.html',
  styleUrl: './global-projections.css',
})
export class GlobalProjectionsComponent {
  readonly store = inject(GlobalStore);
  readonly scenarios = scenarios;
  readonly ticks = [0, 5, 10, 15, 20];
  readonly year = signal(20);
  readonly selected = signal<Scenario>(scenarios[1]);
  readonly showToday = signal(false);
  readonly dashboard = computed(() => this.store.dashboard().data!);
  readonly performance = computed(() => this.dashboard().performance);
  readonly starting = computed(() => this.performance().currentValueCents ?? this.performance().contributedCents);
  readonly actual = computed(() => {
    const { currentValueCents, contributedCents } = this.performance();
    if (currentValueCents !== null) return composition(contributedCents, currentValueCents);
    const known = this.dashboard().holdings.filter(h => h.valueCents !== null);
    if (!known.length) return null;
    const { sales, cashCents } = this.dashboard().bitcoin;
    // Keep realized proceeds in the partial view without counting V9 purchases as new deposits.
    const basis = known.reduce((sum, h) => sum + h.investedCents, 0)
      + sales.reduce((sum, sale) => sum + sale.costCents - (sale.netCents - sale.pendingCents), 0);
    return composition(Math.max(0, basis), known.reduce((sum, h) => sum + h.valueCents!, cashCents));
  });
  readonly draft = signal<Partial<Record<keyof ProjectionScenario, string>>>({});
  readonly monthly = signal<string | null>(null);
  readonly defaultMonthly = computed(() => euroInput(this.dashboard().config.monthlyTotalCents));
  readonly inputs = computed(() => {
    const rates = illustrationRates(this.store.projectionScenario());
    return { pessimistic: rateInput(rates.pessimistic), median: rateInput(rates.median), optimistic: rateInput(rates.optimistic), ...this.draft() };
  });
  readonly preview = computed(() => {
    const monthly = cents(this.monthly() ?? this.defaultMonthly());
    if (monthly === null) return { error: 'Introduzca una aportación de cero o más euros con hasta dos decimales.' } as const;
    const values = scenarios.map(s => this.inputs()[s.key].trim().replace(',', '.'));
    if (values.some(v => !/^-?\d+(?:\.\d{1,6})?$/.test(v) || Number(v) < -100 || !Number.isFinite(Number(v)))) {
      return { error: 'Complete los tres porcentajes. El mínimo es −100 % y se admiten hasta seis decimales.' } as const;
    }
    const [pessimistic, median, optimistic] = values.map(v => Number(v) / 100);
    if (pessimistic > median || median > optimistic) return { error: 'Ordene los tipos de menor a mayor, de bajo a alto.' } as const;
    const rates = { pessimistic, median, optimistic };
    try {
      const points = simulator.project(monthly, this.starting(), rates, this.performance().contributedCents, years);
      const lines = [...scenarios, { key: 'principal', label: 'Aportado', field: 'contributedCents', dash: '6 5' } as const];
      const peak = Math.max(100, ...points.flatMap(p => [p.optimisticCents!, p.contributedCents]));
      const scale = 10 ** Math.floor(Math.log10(peak / 4));
      const step = Math.ceil(peak / 4 / scale) * scale;
      const y = (v: number) => 100 - 25 * v / step;
      return { data: {
        rates, points, monthly,
        levels: [4, 3, 2, 1, 0].map(n => compact.format(n * step / 100) + ' €'),
        lines: lines.map(s => ({ ...s, coords: points.map(p => p.year * 5 + ',' + y(p[s.field]!)).join(' ') })),
      } } as const;
    } catch {
      return { error: 'El resultado supera el límite de cálculo. Reduzca los importes o los tipos.' } as const;
    }
  });
  readonly breakdown = computed(() => {
    if (this.showToday()) return this.actual();
    const point = this.preview().data?.points[this.year()];
    return point ? composition(point.contributedCents, point[this.selected().field]!) : null;
  });

  changeRate(key: keyof ProjectionScenario, value: string): void {
    this.draft.update(d => ({ ...d, [key]: value }));
  }
  chooseYear(year: number): void {
    this.year.set(year);
    this.showToday.set(false);
  }
  inspect(event: PointerEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.chooseYear(Math.min(20, Math.max(1, Math.round(20 * (event.clientX - rect.left) / rect.width))));
  }
  reset(): void {
    this.monthly.set(null);
    this.draft.set({});
  }
  async save(): Promise<void> {
    const data = this.preview().data;
    if (data && await this.store.saveProjection(data.rates)) this.draft.set({});
  }
}
