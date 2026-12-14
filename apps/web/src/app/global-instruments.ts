import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AllocationService, GLOBAL_ALLOCATION_OPTIONS, GLOBAL_BLOCK_NAMES, GLOBAL_BLOCKS } from '@stable-funds/global';
import type { GlobalAllocationVersion, GlobalAsset, Instrument, InstrumentInput, InstrumentKind } from '@stable-funds/global';
import { MoneyPipe, QuantityPipe, cents, euroInput } from './format';
import { FocusOnChangeDirective } from './focus';
import { GlobalStore } from './global-store';
import type { Problem } from './store';

type AssetChoice = 'STOCK' | Exclude<GlobalAsset, `STOCK:${string}`>;

@Component({
  selector: 'app-global-instruments', standalone: true,
  imports: [FormsModule, RouterLink, MoneyPipe, QuantityPipe, FocusOnChangeDirective],
  template: `
    <header class="page-heading"><div><p class="eyebrow">CONFIGURACIÓN GLOBAL</p><h1>Aportación e instrumentos</h1><p>Datos declarados por usted. Sin un instrumento válido no se genera una orden ejecutable.</p></div><a routerLink="/resumen" class="text-link">Volver al plan mensual →</a></header>
    <section class="panel allocation-panel" aria-labelledby="allocation-title">
      <div class="section-heading"><div><p class="eyebrow">ESTRATEGIA DE CARTERA</p><h2 id="allocation-title">Distribución objetivo</h2></div></div>
      <p>Elija una asignación versionada. El motor V9 y sus reglas internas no cambian.</p>
      <div class="allocation-grid" role="group" aria-label="Distribuciones objetivo disponibles">
        @for (option of allocationCards(); track option.version) {
          <article class="allocation-card" [class.selected-allocation]="store.config()?.allocationVersion === option.version">
            <p class="eyebrow">VERSIÓN {{ option.version }}</p><h3>{{ option.label }}</h3><p class="hint">{{ option.description }}</p>
            <ul class="allocation-list">@for (block of blocks; track block) { <li><span>{{ blockNames[block] }}</span><strong>{{ option.weightsBps[block] / 100 }} % · {{ option.monthlyCents[block] | money }}</strong></li> }</ul>
            <button type="button" class="secondary" [disabled]="store.busy() || store.config()?.allocationVersion === option.version" [attr.aria-pressed]="store.config()?.allocationVersion === option.version" (click)="selectAllocation(option.version)">{{ store.config()?.allocationVersion === option.version ? 'Distribución activa' : 'Usar esta distribución' }}</button>
          </article>
        }
      </div>
      <p class="hint">Cambiar de versión no altera saldos ni planes guardados. Los pasos de un mes ya preparado solo cambian al actualizarlos explícitamente. La variante C de sensibilidad no se ofrece como asignación operativa.</p>
      @if (allocationNotice()) { <p class="notice success" role="status">{{ allocationNotice() }}</p> }
      @if (allocationError()) { <p class="notice danger" role="alert">{{ allocationError() }}</p> }
    </section>
    <section class="panel settings-panel"><p class="eyebrow">APORTACIÓN PROSPECTIVA</p><h2>Importe mensual total</h2><p>Se reparte según la distribución activa. El núcleo V9 recibe el objetivo vigente del motor y conserva sus reglas.</p>
      <form (ngSubmit)="saveMonthly()" #monthlyForm="ngForm"><div class="field"><label for="global-monthly">Aportación mensual (EUR)</label><input id="global-monthly" name="monthly" type="text" inputmode="decimal" [(ngModel)]="monthly" required [disabled]="store.busy()" aria-describedby="global-monthly-help"><p id="global-monthly-help" class="hint">Los planes ya creados conservan sus importes. No registra un ingreso ni ejecuta una compra.</p></div>@if (monthlyError()) { <p class="notice danger" role="alert">{{ monthlyError() }}</p> }<button type="submit" class="primary" [disabled]="monthlyForm.invalid || store.busy()">Guardar aportación mensual</button></form>
    </section>
    <section class="panel" aria-labelledby="instruments-title"><div class="section-heading"><div><p class="eyebrow">REGISTRO LOCAL</p><h2 id="instruments-title">Instrumentos disponibles para el plan</h2></div><button type="button" class="primary" (click)="open()" [disabled]="store.busy()">Añadir instrumento</button></div>
      @if (missing().length) { <p class="notice warning">Sin configurar: {{ missing().join(', ') }}. Esos usos permanecen pendientes y sin confirmación hasta que exista un instrumento válido.</p> }
      @if (store.dashboard().data?.plan; as plan) {
        @if (store.unlinkedCount()) {
          <div class="notice warning" role="alert"><strong>Hay {{ store.unlinkedCount() }} pasos sin instrumento.</strong><ol><li>Revise abajo que cada uso tenga su instrumento e ISIN.</li><li>Pulse «Vincular instrumentos a los pasos».</li><li>Vuelva a Pasos y compruebe que ya no aparece «Sin configurar».</li></ol><button type="button" class="primary" (click)="linkInstruments()" [disabled]="store.busy()">Vincular instrumentos a los pasos</button>@if (linkError()) { <p class="notice danger">{{ linkError() }}</p> }</div>
        } @else { <p class="notice success">Todos los pasos del plan actual tienen instrumento vinculado o ya tienen ejecuciones.</p> }
        @if (plan.allocationVersion !== store.config()?.allocationVersion) { <p class="notice warning" role="status">El plan {{ plan.month }} conserva la versión {{ plan.allocationVersion }}. Seleccionó la versión {{ store.config()?.allocationVersion }}; actualice el plan solo si quiere aplicarla a los pasos pendientes.</p> }
        <div class="notice info"><strong>Revisar el plan {{ plan.month }}</strong><p>Al actualizar se regeneran los pasos pendientes con la asignación y los instrumentos configurados. Los pasos enviados o realizados y el patrimonio registrado no se alteran.</p><button type="button" class="secondary" (click)="store.createMonthlyPlan(plan.month)" [disabled]="store.busy()">Actualizar plan {{ plan.month }}</button></div>
      }
      <p class="hint">Compruebe nombre, ISIN, entidad, divisa y tipo contra su documentación. Un ISIN pegado o inventado no es una confirmación. Los costes desconocidos se dejan vacíos.</p>
      <div class="table-scroll" tabindex="0" role="region" aria-label="Instrumentos globales configurados"><table><thead><tr><th scope="col">Uso</th><th scope="col">Instrumento / ISIN</th><th scope="col">Entidad</th><th scope="col">Tipo / divisa</th><th scope="col" class="numeric">Coste</th><th scope="col">Traspaso con diferimiento</th><th scope="col">Acción</th></tr></thead><tbody>@for (instrument of store.instruments(); track instrument.id) { <tr><th scope="row">{{ assetName(instrument.asset) }}</th><td><strong>{{ instrument.name }}</strong><span class="operation-total break-anywhere">{{ instrument.isin }}</span></td><td>{{ instrument.entity }}</td><td>{{ kindNames[instrument.kind] }} · {{ instrument.currency }}</td><td class="numeric">{{ instrument.costBps | quantity }}<span class="operation-total">puntos básicos</span></td><td>{{ instrument.taxDeferred ? 'Sí' : 'No' }}</td><td><button type="button" class="secondary" (click)="open(instrument)" [disabled]="store.busy()">Configurar</button></td></tr> } @empty { <tr><td colspan="7">No hay instrumentos configurados.</td></tr> }</tbody></table></div>
    </section>
    <section class="panel"><p class="eyebrow">STOCK PICKING MANUAL</p><h2>Acción elegida o reserva</h2><p>Para elegir una acción, añada un instrumento de tipo «Acción» con su ISIN confirmado. El activo se guardará como <code>STOCK:ISIN</code>. Si no hay selección, el {{ (store.config()?.weightsBps?.STOCK ?? 0) / 100 }} % queda en reserva: no se compra una acción genérica ni se asigna rentabilidad. El registro selecciona la primera acción dada de alta; añadir otra no la sustituye automáticamente.</p><p class="hint">Los fondos de salud, Europa, emergentes, S&amp;P 500 y monetario también necesitan configuración antes de poder confirmar operaciones.</p></section>

    <dialog #instrumentDialog class="dialog global-dialog" aria-labelledby="instrument-dialog-title" (cancel)="cancel($event)"><h2 id="instrument-dialog-title" class="dialog-title">{{ editingId ? 'Configurar instrumento' : 'Añadir instrumento' }}</h2><p>Todos los campos de identidad son obligatorios. La aplicación no valida el instrumento contra un mercado externo.</p>
      <form (ngSubmit)="save()" #instrumentForm="ngForm"><div class="form-grid">
        <div class="field"><label for="instrument-asset">Uso en la cartera *</label><select id="instrument-asset" name="asset" [(ngModel)]="asset" (ngModelChange)="changeAsset($event)" required [disabled]="store.busy()"><option value="STOCK">Acción individual</option><option value="HEALTHCARE">Salud</option><option value="WORLD">MSCI World</option><option value="SP500">S&amp;P 500</option><option value="NASDAQ">Nasdaq 100</option><option value="CASH">Monetario</option><option value="GOLD">Oro</option><option value="EUROPE">MSCI Europe</option><option value="EMERGING_MARKETS">Mercados emergentes</option><option value="BITCOIN">Bitcoin</option></select></div>
        <div class="field"><label for="instrument-kind">Tipo *</label><select id="instrument-kind" name="kind" [(ngModel)]="kind" required [disabled]="store.busy() || asset === 'STOCK'"><option value="FUND">Fondo</option><option value="STOCK" [disabled]="asset !== 'STOCK'">Acción</option><option value="ETF">ETF</option><option value="ETC">ETC</option><option value="ETP">ETP</option></select></div>
        <div class="field full-field"><label for="instrument-name">Nombre completo *</label><input id="instrument-name" name="name" type="text" [(ngModel)]="name" required [disabled]="store.busy()"></div>
        <div class="field"><label for="instrument-isin">ISIN confirmado *</label><input id="instrument-isin" name="isin" type="text" [(ngModel)]="isin" required minlength="12" maxlength="12" pattern="[A-Za-z0-9]{12}" autocapitalize="characters" [disabled]="store.busy()" aria-describedby="instrument-isin-help"><small id="instrument-isin-help">Doce caracteres, sin espacios.</small></div>
        <div class="field"><label for="instrument-entity">Entidad / bróker *</label><input id="instrument-entity" name="entity" type="text" [(ngModel)]="entity" required [disabled]="store.busy()"></div>
        <div class="field"><label for="instrument-currency">Divisa *</label><select id="instrument-currency" name="currency" [(ngModel)]="currency" required [disabled]="store.busy()"><option value="EUR">EUR</option><option value="USD">USD</option></select></div>
        <div class="field"><label for="instrument-cost">Coste (puntos básicos)</label><input id="instrument-cost" name="cost" type="text" inputmode="numeric" [(ngModel)]="cost" [disabled]="store.busy()" aria-describedby="instrument-cost-help"><small id="instrument-cost-help">Vacío si no lo conoce; no se sustituye por cero.</small></div>
        <div class="field full-field instrument-check"><label for="instrument-tax"><input id="instrument-tax" name="tax" type="checkbox" [(ngModel)]="taxDeferred" [disabled]="store.busy()"> Permite traspaso con diferimiento fiscal</label></div>
      </div>@if (error(); as problem) { <p class="notice danger" role="alert" tabindex="-1" [focusOnChange]="problem"><strong>{{ problem.title }}</strong>{{ problem.message }}</p> }<div class="dialog-actions"><button type="button" class="secondary" (click)="instrumentDialog.close()" [disabled]="store.busy()">Cancelar</button><button type="submit" class="primary" [disabled]="instrumentForm.invalid || store.busy()">Guardar instrumento</button></div></form>
    </dialog>
  `,
  styles: [`
    .allocation-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 14px; margin-top: 18px; }
    .allocation-card { display: grid; align-content: start; gap: 12px; min-width: 0; padding: 18px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
    .allocation-card.selected-allocation { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: #f7fbf8; }
    .allocation-card h3 { margin-top: -8px; }
    .allocation-card .hint { margin-top: -6px; }
    .allocation-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .allocation-list li { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--line); padding: 5px 0; font-size: .82rem; }
    .allocation-list strong { white-space: nowrap; }
  `],

})
export class GlobalInstrumentsComponent {
  readonly store = inject(GlobalStore);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('instrumentDialog');
  readonly kindNames = { FUND: 'Fondo', STOCK: 'Acción', ETF: 'ETF', ETC: 'ETC', ETP: 'ETP' };
  readonly blocks = GLOBAL_BLOCKS;
  readonly blockNames = GLOBAL_BLOCK_NAMES;
  readonly allocationCards = computed(() => {
    const total = this.store.config()?.monthlyTotalCents ?? 0;
    return GLOBAL_ALLOCATION_OPTIONS.map(option => ({ ...option, monthlyCents: new AllocationService(option.version).allocateMonthly(total) }));
  });
  readonly allocationNotice = signal('');
  readonly allocationError = signal('');
  readonly missing = computed(() => {
    const weights = this.store.config()?.weightsBps;
    return [
      !this.store.instruments().some(instrument => instrument.asset === 'HEALTHCARE') ? 'salud' : '',
      !this.store.instruments().some(instrument => instrument.asset === 'SP500') ? 'S&P 500' : '',
      !this.store.instruments().some(instrument => instrument.asset === 'CASH') ? 'monetario' : '',
      weights?.EUROPE && !this.store.instruments().some(instrument => instrument.asset === 'EUROPE') ? 'MSCI Europe' : '',
      weights?.EMERGING_MARKETS && !this.store.instruments().some(instrument => instrument.asset === 'EMERGING_MARKETS') ? 'mercados emergentes' : '',
    ].filter(Boolean);
  });
  monthly = ''; readonly monthlyError = signal('');
  editingId: string | null = null;
  asset: AssetChoice = 'STOCK'; kind: InstrumentKind = 'STOCK';
  name = ''; isin = ''; entity = ''; currency: 'EUR' | 'USD' = 'EUR'; cost = ''; taxDeferred = false;
  readonly error = signal<Problem | null>(null);
  readonly linkError = signal('');
  async linkInstruments(): Promise<void> {
    this.linkError.set('');
    if (!await this.store.linkCurrentPlanInstruments()) this.linkError.set(this.store.mutationError() || 'No se han podido vincular los instrumentos. Revise los datos y vuelva a intentarlo.');
  }
  async selectAllocation(version: GlobalAllocationVersion): Promise<void> {
    this.allocationError.set(''); this.allocationNotice.set('');
    if (await this.store.updateAllocationVersion(version)) this.allocationNotice.set(`Distribución ${version} guardada. No se han cambiado saldos ni planes existentes.`);
    else this.allocationError.set(this.store.mutationError() || 'No se ha podido guardar la distribución.');
  }
  constructor() { effect(() => { const config = this.store.config(); if (config) this.monthly = euroInput(config.monthlyTotalCents); }); }
  assetName(asset: GlobalAsset): string {
    if (asset.startsWith('STOCK:')) return 'Acción individual';
    return ({ WORLD: 'MSCI World', SP500: 'S&P 500', NASDAQ: 'Nasdaq 100', CASH: 'Monetario', HEALTHCARE: 'Salud', GOLD: 'Oro', EUROPE: 'MSCI Europe', EMERGING_MARKETS: 'Mercados emergentes', BITCOIN: 'Bitcoin' } as Record<string, string>)[asset];
  }
  changeAsset(asset: AssetChoice): void {
    this.asset = asset;
    if (asset === 'STOCK') this.kind = 'STOCK';
    else if (this.kind === 'STOCK') this.kind = 'FUND';
  }
  open(instrument?: Instrument): void {
    this.editingId = instrument?.id ?? null;
    this.asset = instrument ? (instrument.asset.startsWith('STOCK:') ? 'STOCK' : instrument.asset as Exclude<GlobalAsset, `STOCK:${string}`>) : 'STOCK';
    this.kind = instrument?.kind ?? 'STOCK'; this.name = instrument?.name ?? ''; this.isin = instrument?.isin ?? ''; this.entity = instrument?.entity ?? '';
    this.currency = instrument?.currency ?? 'EUR'; this.cost = instrument?.costBps?.toString() ?? ''; this.taxDeferred = instrument?.taxDeferred ?? false; this.error.set(null);
    this.dialog().nativeElement.showModal();
  }
  async saveMonthly(): Promise<void> {
    this.monthlyError.set(''); const amount = cents(this.monthly);
    if (amount === null) { this.monthlyError.set('Introduzca un importe no negativo con un máximo de dos decimales.'); return; }
    await this.store.updateMonthlyTotal(amount);
  }
  async save(): Promise<void> {
    this.error.set(null);
    const normalizedIsin = this.isin.trim().toUpperCase();
    if (!this.name.trim() || !this.entity.trim() || !/^[A-Z0-9]{12}$/.test(normalizedIsin)) {
      this.error.set({ title: 'Faltan datos de identidad. ', message: 'Nombre, entidad e ISIN de doce caracteres son obligatorios.' }); return;
    }
    const costBps = this.cost.trim() ? Number(this.cost) : null;
    if (costBps !== null && (!Number.isSafeInteger(costBps) || costBps < 0)) {
      this.error.set({ title: 'Revise el coste. ', message: 'Use un número entero no negativo de puntos básicos o deje el campo vacío.' }); return;
    }
    const input: InstrumentInput = {
      ...(this.editingId ? { id: this.editingId } : {}), asset: this.asset === 'STOCK' ? `STOCK:${normalizedIsin}` : this.asset,
      name: this.name.trim(), isin: normalizedIsin, entity: this.entity.trim(), currency: this.currency, kind: this.kind, taxDeferred: this.taxDeferred, costBps,
    };
    if (await this.store.saveInstrument(input)) this.dialog().nativeElement.close();
    else this.error.set({ title: 'No se ha guardado el instrumento. ', message: this.store.mutationError() || 'Revise los datos y vuelva a intentarlo.' });
  }
  cancel(event: Event): void { if (this.store.busy()) event.preventDefault(); }
}
