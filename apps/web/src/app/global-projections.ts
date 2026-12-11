import { Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { ProjectionScenario } from '@stable-funds/global';
import { MoneyPipe } from './format';
import { GlobalStore } from './global-store';

@Component({
  selector: 'app-global-projections', standalone: true,
  imports: [FormsModule, RouterLink, MoneyPipe],
  template: `
    <header class="page-heading"><div><p class="eyebrow">ESCENARIOS INTRODUCIDOS POR USTED</p><h1>Proyecciones</h1><p>A 1, 3, 5, 7, 10, 15 y 20 años, sin rentabilidades precargadas.</p></div><a routerLink="/resumen" class="text-link">Volver al resumen →</a></header>
    <section class="panel settings-panel"><p class="eyebrow">TIPOS ANUALES</p><h2>Pesimista, mediano y optimista</h2><p>Deje cualquier escenario vacío para mantenerlo no disponible. Los valores son porcentajes anuales; por ejemplo, una entrada de 2 significa 2 %, no una rentabilidad garantizada.</p>
      <form (ngSubmit)="save()" #projectionForm="ngForm"><div class="form-grid"><div class="field"><label for="rate-pessimistic">Escenario pesimista (% anual)</label><input id="rate-pessimistic" name="pessimistic" type="text" inputmode="decimal" [(ngModel)]="pessimistic" [disabled]="store.busy()"></div><div class="field"><label for="rate-median">Escenario mediano (% anual)</label><input id="rate-median" name="median" type="text" inputmode="decimal" [(ngModel)]="median" [disabled]="store.busy()"></div><div class="field"><label for="rate-optimistic">Escenario optimista (% anual)</label><input id="rate-optimistic" name="optimistic" type="text" inputmode="decimal" [(ngModel)]="optimistic" [disabled]="store.busy()"></div></div>
        @if (error()) { <p class="notice danger" role="alert">{{ error() }}</p> }<p class="notice info">Estos tres escenarios no son percentiles estadísticos ni una simulación Monte Carlo. La aportación usada es la configurada actualmente; los resultados no incluyen datos de mercado que no existen.</p><button type="submit" class="primary" [disabled]="store.busy()">Guardar y calcular escenarios</button>
      </form>
    </section>
    <section class="panel" aria-labelledby="projection-table-title"><div class="section-heading"><div><p class="eyebrow">CAPITAL APORTADO Y VALOR ESCENARIO</p><h2 id="projection-table-title">Proyección por horizonte</h2></div></div><p>«No disponible» indica que falta el tipo de ese escenario. No se convierte en 0 %.</p>
      <div class="table-scroll" tabindex="0" role="region" aria-label="Proyecciones globales por horizonte"><table><thead><tr><th scope="col">Horizonte</th><th scope="col" class="numeric">Aportado</th><th scope="col" class="numeric">Pesimista</th><th scope="col" class="numeric">Mediano</th><th scope="col" class="numeric">Optimista</th></tr></thead><tbody>@for (point of store.projection(); track point.year) { <tr><th scope="row">{{ point.year }} {{ point.year === 1 ? 'año' : 'años' }}</th><td class="numeric">{{ point.contributedCents | money }}</td><td class="numeric">{{ point.pessimisticCents | money }}</td><td class="numeric">{{ point.medianCents | money }}</td><td class="numeric">{{ point.optimisticCents | money }}</td></tr> } @empty { <tr><td colspan="5">No hay proyecciones disponibles.</td></tr> }</tbody></table></div>
    </section>
  `,
})
export class GlobalProjectionsComponent {
  readonly store = inject(GlobalStore);
  pessimistic = ''; median = ''; optimistic = '';
  readonly error = signal('');
  constructor() {
    effect(() => {
      const scenario = this.store.projectionScenario();
      this.pessimistic = this.percentInput(scenario.pessimistic); this.median = this.percentInput(scenario.median); this.optimistic = this.percentInput(scenario.optimistic);
    });
  }
  async save(): Promise<void> {
    this.error.set('');
    const values = [this.pessimistic, this.median, this.optimistic].map(value => {
      if (!value.trim()) return null;
      const normalized = value.trim().replace(',', '.');
      if (!/^-?\d+(?:\.\d{1,6})?$/.test(normalized)) return undefined;
      const rate = Number(normalized) / 100;
      return Number.isFinite(rate) && rate >= -1 ? rate : undefined;
    });
    if (values.some(value => value === undefined)) { this.error.set('Use porcentajes numéricos iguales o superiores a -100 %, con hasta seis decimales, o deje el campo vacío.'); return; }
    const [pessimistic, median, optimistic] = values as [number | null, number | null, number | null];
    if ((pessimistic !== null && median !== null && pessimistic > median) || (median !== null && optimistic !== null && median > optimistic) || (pessimistic !== null && optimistic !== null && pessimistic > optimistic)) {
      this.error.set('Ordene los escenarios: pesimista ≤ mediano ≤ optimista.'); return;
    }
    const scenario: ProjectionScenario = { pessimistic, median, optimistic };
    await this.store.saveProjection(scenario);
  }
  private percentInput(value: number | null): string { return value === null ? '' : (value * 100).toString().replace('.', ','); }
}
