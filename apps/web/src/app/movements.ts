import { Component, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Asset, LedgerInput } from '@stable-funds/contracts';
import type { LedgerRecord } from '@stable-funds/contracts/repository';
import { PortfolioStore, type Problem } from './store';
import { MoneyPipe, DayPipe, assets, assetNames, cents, euroInput } from './format';
import { ResourceStateComponent } from './resource-state';
import { ConfirmDialogComponent } from './confirm-dialog';
@Component({
  selector: 'app-movements', standalone: true,
  imports: [FormsModule, RouterLink, MoneyPipe, DayPipe, ResourceStateComponent, ConfirmDialogComponent],
  template: `
    <header class="page-heading"><div><p class="eyebrow">LIBRO DE OPERACIONES</p><h1>Movimientos</h1><p>Aportaciones, valoraciones y traspasos con trazabilidad.</p></div></header>
    @if (store.portfolio()?.mode === 'PAPER') { <div class="notice info"><strong>Cartera PAPER · Operativa virtual</strong><p>El motor local registra las operaciones simuladas al abrir y actualizar. No puede confirmar aquí una ejecución real ni alterar el libro virtual como si fuera una cuenta bancaria.</p></div> }
    @if (store.portfolio()?.mode === 'MANUAL') {
      <p class="notice info">Este libro no opera con su dinero. Registre primero el aporte que realmente hizo, después la solicitud y finalmente la confirmación del traspaso. El capital planificado en el alta no es un ingreso. <a routerLink="/resumen">Consultar instrucciones y cantidades del motor</a>.</p>
      <section class="panel" aria-labelledby="manual-title"><p class="eyebrow">REGISTRO MANUAL</p><h2 id="manual-title">Añadir un movimiento</h2><p class="hint">Registre solo hechos de su operativa. Una solicitud permanece pendiente hasta una confirmación vinculada; no se presume cancelada.</p>
        <form (ngSubmit)="submit()" #movementForm="ngForm" class="form-grid">
          <div class="field"><label for="movement-type">Tipo de movimiento</label><select id="movement-type" name="type" [ngModel]="type" (ngModelChange)="changeType($event)" [disabled]="store.busy()"><option value="CONTRIBUTION">Aportación</option><option value="VALUATION">Valoración / saldo</option><option value="TRANSFER_REQUESTED">Traspaso solicitado</option><option value="TRANSFER_CONFIRMED">Traspaso confirmado</option></select></div>
          <div class="field"><label for="effective-date">Fecha efectiva</label><input id="effective-date" name="effectiveAt" type="date" [(ngModel)]="effectiveAt" required [disabled]="store.busy()"></div>
          @if (type === 'TRANSFER_CONFIRMED') {
            <div class="field full-field"><label for="related-event">Solicitud pendiente que confirma</label><select id="related-event" name="relatedEvent" [ngModel]="relatedEvent" (ngModelChange)="chooseRequest($event)" required [disabled]="store.busy()"><option value="">Seleccione una solicitud</option>@for (request of pendingRequests(); track request.id) { <option [value]="request.id">{{ request.effectiveAt | day }} · {{ request.from ? names[request.from] : 'Origen no disponible' }} → {{ request.to ? names[request.to] : 'Destino sin registrar' }} · {{ request.amountCents | money }} · {{ request.id }}</option> }</select>@if (!pendingRequests().length) { <p class="hint">No hay solicitudes pendientes para confirmar. Registre primero la solicitud real.</p> }</div>
          }
          @if (type === 'CONTRIBUTION') { <p class="hint full-field">La aportación entra en Monetario EUR. La inversión posterior se registra como un traspaso interno separado.</p> }
          @if (type === 'VALUATION') {
            <div class="field"><label for="movement-asset">Activo</label><select id="movement-asset" name="asset" [(ngModel)]="asset" required [disabled]="store.busy()">@for (a of assets; track a) { <option [value]="a">{{ names[a] }}</option> }</select></div>
          } @else if (type !== 'CONTRIBUTION') {
            <div class="field"><label for="movement-from">Activo de origen</label><select id="movement-from" name="from" [(ngModel)]="from" required [disabled]="store.busy()">@for (a of assets; track a) { <option [value]="a">{{ names[a] }}</option> }</select></div>
            <div class="field"><label for="movement-to">Activo de destino</label><select id="movement-to" name="to" [(ngModel)]="to" required [disabled]="store.busy()">@for (a of assets; track a) { <option [value]="a">{{ names[a] }}</option> }</select></div>
          }
          <div class="field"><label for="movement-amount">{{ type === 'VALUATION' ? 'Saldo valorado (EUR)' : 'Importe (EUR)' }}</label><input id="movement-amount" name="amount" type="text" inputmode="decimal" [(ngModel)]="amount" required [disabled]="store.busy()" aria-describedby="amount-help"><small id="amount-help">Euros, hasta dos decimales. Ejemplo: 150,00.</small></div>
          @if (type === 'VALUATION') {
            <div class="field"><label for="movement-isin">ISIN del instrumento (opcional)</label><input id="movement-isin" name="isin" type="text" [(ngModel)]="isin" maxlength="12" spellcheck="false" autocapitalize="characters" [disabled]="store.busy()"></div>
            <div class="field"><label for="movement-units">Unidades (opcional, requiere ISIN)</label><input id="movement-units" name="units" type="text" inputmode="decimal" [(ngModel)]="units" [disabled]="store.busy()" aria-describedby="units-help"><small id="units-help">Se conservan como decimal exacto, sin redondear. Indique también el saldo valorado en EUR.</small></div>
          }
          <div class="field full-field"><label for="idempotency-key">Clave de idempotencia</label><input id="idempotency-key" name="idempotencyKey" type="text" [(ngModel)]="idempotencyKey" required [disabled]="store.busy()" aria-describedby="key-help"><small id="key-help">Identifica esta operación. Se conserva al reintentar un envío fallido para evitar duplicados.</small></div>
          @if (formError()) { <p class="notice danger full-field" role="alert">{{ formError() }}</p> }
          <div class="form-actions full-field"><button type="submit" class="primary" [disabled]="movementForm.invalid || store.busy()">{{ store.busy() ? 'Registrando…' : (type === 'TRANSFER_CONFIRMED' ? 'Registrar confirmación real' : 'Registrar movimiento') }}</button><span class="hint">No envía ninguna instrucción al bróker.</span></div>
        </form>
      </section>
    }
    <section class="panel"><div class="section-heading"><h2 id="ledger-history-title" tabindex="-1">Historial del libro</h2><span class="badge">{{ store.portfolio()?.mode }}</span></div>
      <app-resource-state [loading]="store.ledger().loading" [error]="store.ledger().error" />
      @if (store.ledger().data; as ledger) {
        <div class="table-scroll" tabindex="0" role="region" aria-label="Historial de movimientos"><table><caption class="sr-only">Libro auditable con solicitudes y confirmaciones</caption><thead><tr><th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col">Activo / Origen</th><th scope="col">Destino</th><th scope="col" class="numeric">Importe / Saldo</th><th scope="col">Estado</th><th scope="col">Detalle</th></tr></thead><tbody>
          @for (event of visibleLedger(); track event.id) { <tr><th scope="row">{{ event.effectiveAt | day }}</th><td>{{ typeNames[event.type] }}</td><td>{{ event.asset ? names[event.asset] : event.from ? names[event.from] : 'No disponible' }}</td><td>{{ event.to ? names[event.to] : 'No aplica' }}</td><td class="numeric">{{ event.amountCents | money }}</td><td><span class="badge" [class.warning-badge]="event.status === 'PENDING'">{{ event.status === 'PENDING' ? 'Pendiente' : (store.portfolio()?.mode === 'PAPER' ? 'Simulado' : 'Registrado') }}</span></td><td class="audit-cell"><details><summary>Ver registro</summary><dl><dt>ID</dt><dd class="break-anywhere">{{ event.id }}</dd><dt>ISIN</dt><dd>{{ event.isin || 'No registrado' }}</dd><dt>Unidades</dt><dd>{{ event.units || 'No registradas' }}</dd><dt>Solicitud vinculada</dt><dd class="break-anywhere">{{ event.relatedEvent || 'No aplica' }}</dd><dt>Idempotencia</dt><dd class="break-anywhere">{{ event.idempotencyKey }}</dd><dt>Configuración</dt><dd class="break-anywhere">{{ event.configHash }}</dd></dl>@if (store.portfolio()?.mode === 'MANUAL') { <button type="button" class="secondary full ledger-edit-trigger" [id]="'ledger-edit-' + event.id" (click)="openEdit(event)" [disabled]="store.busy()">Editar fecha e importe</button> }</details></td></tr> }
        </tbody></table></div>
        @if (ledger.length === 0) { <div class="empty"><h3>No hay movimientos registrados</h3><p>El historial aparecerá cuando registre un hecho en este navegador. El capital planificado no es un ingreso.</p></div> }
        <div class="pagination"><p>{{ ledger.length }} movimientos · Página {{ page() + 1 }}</p><div><button type="button" class="secondary" (click)="page.set(page() - 1)" [disabled]="page() === 0">Anterior</button><button type="button" class="secondary" (click)="page.set(page() + 1)" [disabled]="(page() + 1) * 10 >= ledger.length">Siguiente</button></div></div>
      }
    </section>
    <app-confirm-dialog #editDialog title="Editar fecha e importe" body="Corrija únicamente los datos del hecho real. El tipo, los activos, ISIN, unidades, identificadores y vínculos permanecen invariables. Al guardar, el libro completo se reordena y revalida cronológicamente; después se recalculan saldos y análisis. Si la corrección es incompatible, no se aplicará." confirmLabel="Guardar fecha e importe" [busy]="store.busy()" [error]="editError()" (confirmed)="submitEdit()" (closed)="clearEdit()">
      @if (editingEvent(); as event) {
        <dl class="facts-grid ledger-edit-summary">
          <div><dt>Movimiento</dt><dd>{{ typeNames[event.type] }}</dd></div>
          <div><dt>Activo / origen</dt><dd>{{ event.asset ? names[event.asset] : event.from ? names[event.from] : 'No disponible' }}</dd></div>
          <div><dt>Destino</dt><dd>{{ event.to ? names[event.to] : 'No aplica' }}</dd></div>
        </dl>
        @if (event.relatedEvent) { <p class="hint break-anywhere">Solicitud vinculada, sin cambios: {{ event.relatedEvent }}</p> }
        <div class="form-grid ledger-edit-fields">
          <div class="field full-field"><label for="ledger-edit-date">Fecha en que se realizó</label><input id="ledger-edit-date" type="date" [ngModel]="editEffectiveAt()" (ngModelChange)="changeEditDate($event)" [max]="today()" required [disabled]="store.busy()" aria-describedby="ledger-edit-date-help"><small id="ledger-edit-date-help">Fecha real, no futura. Puede afectar al orden de solicitudes y confirmaciones.</small></div>
          <div class="field full-field"><label for="ledger-edit-amount">{{ event.type === 'VALUATION' ? 'Saldo valorado (EUR)' : 'Importe (EUR)' }}</label><input id="ledger-edit-amount" type="text" inputmode="decimal" autocomplete="off" [ngModel]="editAmount()" (ngModelChange)="changeEditAmount($event)" required [disabled]="store.busy()" aria-describedby="ledger-edit-amount-help"><small id="ledger-edit-amount-help">Euros, hasta dos decimales. Ejemplo: 150,00.</small></div>
        </div>
      }
    </app-confirm-dialog>
  `,
})
export class MovementsComponent {
  readonly store = inject(PortfolioStore); readonly assets = assets; readonly names = assetNames;
  readonly typeNames = { CONTRIBUTION: 'Aportación', VALUATION: 'Valoración', TRANSFER_REQUESTED: 'Traspaso solicitado', TRANSFER_CONFIRMED: 'Traspaso confirmado' };
  readonly page = signal(0); readonly formError = signal('');
  readonly editingEvent = signal<LedgerRecord | null>(null);
  readonly editEffectiveAt = signal('');
  readonly editAmount = signal('');
  readonly editError = signal<Problem | null>(null);
  readonly today = signal(this.madridToday());
  private readonly editDialog = viewChild.required<ConfirmDialogComponent>('editDialog');
  readonly pendingRequests = computed(() => (this.store.ledger().data ?? []).filter(e => e.type === 'TRANSFER_REQUESTED' && e.status === 'PENDING'));
  readonly visibleLedger = computed(() => [...(this.store.ledger().data ?? [])].sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt)).slice(this.page() * 10, (this.page() + 1) * 10));
  type: LedgerInput['type'] = 'CONTRIBUTION';
  effectiveAt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  asset: Asset = 'CASH'; from: Asset = 'WORLD'; to: Asset = 'CASH';
  amount = ''; isin = ''; units = ''; relatedEvent = ''; idempotencyKey = crypto.randomUUID();
  constructor() {
    effect(() => { this.store.selectedId(); this.page.set(0); this.reset(); });
    inject(ActivatedRoute).queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const action = params.get('action');
      if (action === 'CONTRIBUTION' || action === 'TRANSFER_REQUESTED' || action === 'TRANSFER_CONFIRMED' || action === 'VALUATION') this.changeType(action);
    });
  }
  private reset(): void { this.amount = ''; this.isin = ''; this.units = ''; this.relatedEvent = ''; this.idempotencyKey = crypto.randomUUID(); this.formError.set(''); }
  changeType(type: LedgerInput['type']): void { this.type = type; this.reset(); }
  openEdit(event: LedgerRecord): void {
    if (this.store.busy() || this.store.portfolio()?.mode !== 'MANUAL') return;
    this.today.set(this.madridToday());
    this.editingEvent.set(event);
    this.editEffectiveAt.set(event.effectiveAt);
    this.editAmount.set(euroInput(event.amountCents));
    this.editError.set(null);
    this.store.mutationError.set('');
    this.editDialog().open();
  }
  changeEditDate(value: string): void { this.editEffectiveAt.set(value); this.editError.set(null); }
  changeEditAmount(value: string): void { this.editAmount.set(value); this.editError.set(null); }
  clearEdit(): void { this.editingEvent.set(null); this.editError.set(null); }
  async submitEdit(): Promise<void> {
    if (this.store.busy()) return;
    const event = this.editingEvent();
    if (!event || this.store.portfolio()?.mode !== 'MANUAL') return;
    const effectiveAt = this.editEffectiveAt();
    const amount = this.editAmount();
    if (!effectiveAt || !amount.trim()) {
      this.editError.set({ title: 'Complete los campos obligatorios', message: 'Indique la fecha efectiva y el importe en EUR.' });
      return;
    }
    if (!this.isCalendarDay(effectiveAt)) {
      this.editError.set({ title: 'La fecha efectiva no es válida', message: 'Seleccione una fecha real del calendario.' });
      return;
    }
    const today = this.madridToday();
    this.today.set(today);
    if (effectiveAt > today) {
      this.editError.set({ title: 'La fecha efectiva no puede ser futura', message: `Seleccione hoy (${today}) o una fecha anterior.` });
      return;
    }
    const amountCents = cents(amount);
    if (amountCents === null || (event.type !== 'VALUATION' && amountCents <= 0)) {
      this.editError.set({ title: 'El importe no es válido', message: 'Introduzca EUR con hasta dos decimales; debe ser mayor que cero, salvo una valoración, que puede ser cero.' });
      return;
    }
    this.editError.set(null);
    if (await this.store.updateLedgerEvent(event.id, { effectiveAt, amountCents })) {
      this.editDialog().close();
      setTimeout(() => (document.getElementById(`ledger-edit-${event.id}`) ?? document.getElementById('ledger-history-title'))?.focus());
    } else {
      this.editError.set({ title: 'No se ha actualizado el movimiento', message: this.store.mutationError() || 'Espere a que termine la operación actual y vuelva a intentarlo.' });
    }
  }
  chooseRequest(id: string): void {
    this.relatedEvent = id;
    const request = this.pendingRequests().find(e => e.id === id);
    if (!request) return;
    if (request.from) this.from = request.from;
    if (request.to) this.to = request.to;
    this.amount = (request.amountCents / 100).toFixed(2);
  }
  private madridToday(): string {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  }
  private isCalendarDay(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  }
  async submit(): Promise<void> {
    this.formError.set('');
    if (this.store.portfolio()?.mode !== 'MANUAL' || this.store.busy()) return;
    const amountCents = cents(this.amount);
    if (amountCents === null || (this.type !== 'VALUATION' && amountCents <= 0)) { this.formError.set('Introduzca un importe válido en EUR, con hasta dos decimales.'); return; }
    if (!this.effectiveAt || !this.idempotencyKey.trim()) { this.formError.set('La fecha y la clave de idempotencia son obligatorias.'); return; }
    const event: LedgerInput = { type: this.type, effectiveAt: this.effectiveAt, amountCents, idempotencyKey: this.idempotencyKey.trim() };
    if (this.type === 'CONTRIBUTION') event.asset = 'CASH';
    if (this.type === 'VALUATION') event.asset = this.asset;
    if (this.type === 'VALUATION') {
      if (this.units.trim() && !this.isin.trim()) { this.formError.set('Las unidades requieren el ISIN del instrumento.'); return; }
      if (this.isin.trim()) event.isin = this.isin.trim().toUpperCase();
      if (this.units.trim()) event.units = this.units.trim().replace(',', '.');
    }
    if (this.type === 'TRANSFER_REQUESTED' || this.type === 'TRANSFER_CONFIRMED') {
      if (this.from === this.to) { this.formError.set('Origen y destino deben ser distintos.'); return; }
      event.from = this.from; event.to = this.to;
    }
    if (this.type === 'TRANSFER_CONFIRMED') {
      if (!this.relatedEvent) { this.formError.set('Seleccione la solicitud pendiente que está confirmando.'); return; }
      event.relatedEvent = this.relatedEvent;
    }
    if (await this.store.recordEvent(event)) { this.reset(); this.page.set(0); }
  }
}
