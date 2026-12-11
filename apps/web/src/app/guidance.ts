import { Component, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { GuidanceDto } from '@stable-funds/contracts';
import { PortfolioStore, type Problem } from './store';
import { MoneyPipe, DayPipe, assets, assetNames, corePolicyNames } from './format';
import { ResourceStateComponent } from './resource-state';
import { ConfirmDialogComponent } from './confirm-dialog';

type ConfirmableGuidance = GuidanceDto & { kind: 'INITIAL_INVESTMENT' | 'REBALANCE' | 'DCA' };

@Component({
  selector: 'app-guidance', standalone: true,
  imports: [FormsModule, RouterLink, MoneyPipe, DayPipe, ResourceStateComponent, ConfirmDialogComponent],
  template: `
    <section class="panel guidance-panel" aria-labelledby="guidance-title">
      <div class="section-heading"><div><p class="eyebrow">SU SIGUIENTE PASO</p><h2 id="guidance-title">Qué tengo que hacer</h2></div><span class="badge">Análisis, no órdenes</span></div>
      <app-resource-state [loading]="store.guidance().loading" [error]="store.guidance().error" />
      @if (store.guidance().data; as g) {
        <p class="guidance-title">{{ g.title }}</p><p>{{ g.explanation }}</p>
        <dl class="facts-grid guidance-dates"><div><dt>Señal / cierre analizado</dt><dd>{{ g.asOf | day }}</dd></div><div><dt>No ejecutar antes de</dt><dd>{{ g.executionNotBefore | day }}</dd></div><div><dt>Sesión prevista del próximo paso</dt><dd>{{ g.dueSession | day }}</dd></div><div><dt>Importe indicado por el motor</dt><dd>{{ g.amountCents | money }}</dd></div></dl>
        @if (g.instructions.length) { <ol class="guidance-instructions">@for (instruction of g.instructions; track $index) { <li>{{ instruction }}</li> }</ol> }
        @if (g.kind === 'PENDING') { <p class="notice warning">Hay movimientos pendientes. No duplique aportes o traspasos: registre su confirmación cuando disponga de ella.</p> }
        @if (g.kind === 'DATA_UNAVAILABLE') { <p class="notice warning">Sin datos completos no hay importes ejecutables. El capital planificado no se convierte en una orden.</p> }
        @if (g.allocation; as allocation) {
          <h3>{{ g.kind === 'INITIAL_INVESTMENT' ? 'Estructura de la inversión inicial' : 'Destino del dinero indicado' }}</h3>
          <dl class="amount-list guidance-allocation">@for (asset of assets; track asset) { <div><dt><span class="asset-dot" [attr.data-asset]="asset" aria-hidden="true"></span>{{ names[asset] }}</dt><dd>{{ allocation[asset] | money }}</dd></div> }</dl>
        }
        @if (g.transfers.length) {
          <div class="table-scroll" tabindex="0" role="region" aria-label="Plan informativo de traspasos"><table><caption>Plan informativo · no enviado al bróker</caption><thead><tr><th scope="col">Origen</th><th scope="col">Destino</th><th scope="col" class="numeric">Importe</th></tr></thead><tbody>@for (transfer of g.transfers; track $index) { <tr><th scope="row">{{ names[transfer.from] }}</th><td>{{ names[transfer.to] }}</td><td class="numeric">{{ transfer.amountCents | money }}</td></tr> }</tbody></table></div>
        }
        <p class="hint">Política de núcleo: <strong>{{ policies[g.corePolicy] }}</strong>. Núcleo seleccionado por el motor local: <strong>{{ g.selectedCore ? names[g.selectedCore] : 'No disponible' }}</strong>. La exposición al Nasdaq y las defensas siguen la señal V3; elegir un núcleo no las sustituye.</p>
        @if (g.reasons.length) { <details><summary>Por qué este paso</summary><ul class="source-list">@for (reason of g.reasons; track $index) { <li>{{ reason }}</li> }</ul>@if (g.signalId) { <p class="hint break-anywhere">Señal: {{ g.signalId }}</p> }</details> }
        <div class="guidance-actions">
          @if (g.mode === 'MANUAL') {
            @if (canConfirm(g)) {
              <button type="button" class="primary" (click)="openConfirmation(g)" [disabled]="store.busy()">Confirmar y registrar pasos realizados…</button>
            } @else if (confirmLater(g)) {
              <span class="hint">La confirmación guiada estará disponible desde el {{ g.executionNotBefore | day }}.</span>
            }
            <a routerLink="/carteras/movimientos" class="text-link">Ir al libro manual</a>
          } @else { <a routerLink="/carteras/movimientos" class="text-link">Consultar movimientos simulados →</a><p class="hint">Esta es una cartera PAPER: sus compras y aportaciones son virtuales, no operaciones personales.</p> }
        </div>
        <details class="day-zero" open><summary>Día cero: plan y hechos registrados</summary>
          <dl class="facts-grid"><div><dt>Fecha planificada</dt><dd>{{ g.dayZero.plannedSession | day }}</dd></div><div><dt>Capital inicial planificado</dt><dd>{{ g.dayZero.plannedCapitalCents | money }}</dd></div><div><dt>{{ g.mode === 'PAPER' ? 'Primer ingreso simulado' : 'Primer ingreso / saldo registrado' }}</dt><dd>{{ g.dayZero.recordedSession | day }}</dd></div><div><dt>Capital de ese registro</dt><dd>{{ g.dayZero.recordedCapitalCents | money }}</dd></div><div><dt>{{ g.mode === 'PAPER' ? 'Primera inversión simulada' : 'Primera inversión confirmada / valorada' }}</dt><dd>{{ g.dayZero.investmentSession | day }}</dd></div><div><dt>Importe de primera inversión</dt><dd>{{ g.dayZero.investedAmountCents | money }}</dd></div><div><dt>Inversión inicial</dt><dd>{{ g.dayZero.initialInvestmentConfirmed ? (g.mode === 'PAPER' ? 'Registrada en simulación' : 'Consta en el libro') : 'Sin inversión confirmada' }}</dd></div></dl>
          <p class="hint">El plan no prueba que se haya ingresado o invertido dinero. Un aporte a Monetario EUR no confirma por sí solo una compra en fondos de riesgo. El patrimonio de cartera procede del libro {{ g.mode === 'PAPER' ? 'virtual' : 'manual' }}, no del capital planificado.</p>
        </details>
      }
      <p class="hint guidance-disclaimer">El navegador analiza los cierres disponibles al abrir y actualizar los datos. Con la ventana cerrada no hay análisis, avisos ni Telegram. No automatiza su dinero, no envía órdenes reales ni confirma operaciones bancarias. Las fechas respetan el calendario y la ejecución no anterior a la sesión siguiente; registre solo hechos que usted haya realizado.</p>
    </section>
    <app-confirm-dialog #guidedDialog [title]="confirmationTitle()" [body]="confirmationBody()" confirmLabel="Confirmar y registrar" [busy]="store.busy()" [error]="confirmationError()" (confirmed)="confirmGuidedSteps()" (closed)="clearConfirmation()">
      @if (confirmationGuidance(); as g) {
        <dl class="facts-grid guided-confirmation-summary">
          <div><dt>Paso</dt><dd>{{ kindName(g.kind) }}</dd></div>
          @if (g.amountCents !== null) { <div><dt>Importe total</dt><dd>{{ g.amountCents | money }}</dd></div> }
          @if (hasDirectContributions(g)) {
            <div><dt>Aportes directos</dt><dd>{{ directContributionCount(g) }}</dd></div>
            <div><dt>Traspasos</dt><dd>0 · sin solicitudes ni confirmaciones</dd></div>
          } @else {
            <div><dt>Traspasos</dt><dd>{{ transferCount(g) }} · solicitud y confirmación</dd></div>
          }
        </dl>
        @if (hasDirectContributions(g)) {
          @if (g.allocation; as allocation) {
            <h3>Destinos de los aportes directos</h3>
            <dl class="amount-list">@for (asset of assets; track asset) { @if (allocation[asset] > 0) { <div><dt>{{ names[asset] }}</dt><dd>{{ allocation[asset] | money }}</dd></div> } }</dl>
          }
        }
        <div class="field guided-confirmation-date">
          <label for="guided-effective-date">Fecha efectiva de los pasos realizados</label>
          <input id="guided-effective-date" type="date" [ngModel]="effectiveAt()" (ngModelChange)="changeEffectiveAt($event)" [attr.min]="g.executionNotBefore" [max]="today()" required [disabled]="store.busy()" aria-describedby="guided-effective-date-help">
          <small id="guided-effective-date-help">@if (g.executionNotBefore) { Entre el {{ g.executionNotBefore | day }} y el {{ today() | day }}. } @else { Indique la fecha en que realizó los pasos; no puede ser futura. }</small>
        </div>
      }
    </app-confirm-dialog>
  `,
})
export class GuidanceComponent {
  readonly store = inject(PortfolioStore); readonly assets = assets; readonly names = assetNames; readonly policies = corePolicyNames;
  readonly confirmationGuidance = signal<ConfirmableGuidance | null>(null);
  readonly effectiveAt = signal('');
  readonly confirmationError = signal<Problem | null>(null);
  readonly today = signal(this.madridToday());
  private readonly dialog = viewChild.required<ConfirmDialogComponent>('guidedDialog');

  canConfirm(guidance: GuidanceDto): guidance is ConfirmableGuidance {
    return (guidance.kind === 'INITIAL_INVESTMENT' || guidance.kind === 'REBALANCE' || guidance.kind === 'DCA')
      && (!guidance.executionNotBefore || guidance.executionNotBefore <= this.madridToday());
  }
  confirmLater(guidance: GuidanceDto): boolean {
    return (guidance.kind === 'INITIAL_INVESTMENT' || guidance.kind === 'REBALANCE' || guidance.kind === 'DCA')
      && !!guidance.executionNotBefore && guidance.executionNotBefore > this.madridToday();
  }
  kindName(kind: GuidanceDto['kind']): string {
    if (kind === 'INITIAL_INVESTMENT') return 'Inversión inicial';
    if (kind === 'REBALANCE') return 'Rebalanceo';
    if (kind === 'DCA') return 'Aportación periódica (DCA)';
    return 'Paso de la guía';
  }
  confirmationTitle(): string {
    const guidance = this.confirmationGuidance();
    return guidance ? `Confirmar ${this.kindName(guidance.kind).toLocaleLowerCase('es-ES')}` : 'Confirmar pasos realizados';
  }
  confirmationBody(): string {
    const guidance = this.confirmationGuidance();
    if (!guidance) return '';
    const prefix = `Confirma que ha realizado el paso «${this.kindName(guidance.kind)}».`;
    const suffix = 'Los movimientos son hechos declarados por usted: no se envían órdenes al bróker ni se comprueban operaciones bancarias.';
    if (this.hasDirectContributions(guidance)) {
      return `${prefix} Registra un aporte directo en cada activo con importe indicado, incluido Monetario EUR cuando corresponda. No registra solicitudes ni confirmaciones de traspaso. ${suffix}`;
    }
    const contribution = guidance.kind === 'INITIAL_INVESTMENT'
      ? 'No añade un aporte nuevo: utiliza el depósito previo ya registrado.'
      : 'No registra ningún aporte.';
    const count = this.transferCount(guidance);
    return `${prefix} ${contribution} Registra ${count} ${count === 1 ? 'traspaso' : 'traspasos'}, con una solicitud y una confirmación por cada uno. ${suffix}`;
  }
  hasDirectContributions(guidance: GuidanceDto): boolean {
    return guidance.kind === 'DCA' || guidance.kind === 'INITIAL_INVESTMENT' && !guidance.dayZero.recordedSession;
  }
  directContributionCount(guidance: GuidanceDto): number {
    return assets.filter(asset => (guidance.allocation?.[asset] ?? 0) > 0).length;
  }
  transferCount(guidance: GuidanceDto): number {
    if (this.hasDirectContributions(guidance)) return 0;
    if (guidance.transfers.length) return guidance.transfers.length;
    return assets.filter(asset => asset !== 'CASH' && (guidance.allocation?.[asset] ?? 0) > 0).length;
  }
  private madridToday(): string {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  }
  private isCalendarDay(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  }
  openConfirmation(guidance: ConfirmableGuidance): void {
    if (this.store.busy()) return;
    const today = this.madridToday();
    this.today.set(today);
    this.confirmationGuidance.set(guidance);
    this.effectiveAt.set(today);
    this.confirmationError.set(null);
    this.store.mutationError.set('');
    this.dialog().open();
  }
  changeEffectiveAt(effectiveAt: string): void {
    this.effectiveAt.set(effectiveAt);
    this.confirmationError.set(null);
  }
  clearConfirmation(): void {
    this.confirmationGuidance.set(null);
    this.confirmationError.set(null);
  }
  async confirmGuidedSteps(): Promise<void> {
    if (this.store.busy()) return;
    const guidance = this.confirmationGuidance();
    if (!guidance) return;
    const effectiveAt = this.effectiveAt();
    if (!effectiveAt) {
      this.confirmationError.set({ title: 'Indique la fecha efectiva', message: 'Seleccione el día en que realizó los pasos antes de confirmar.' });
      return;
    }
    if (!this.isCalendarDay(effectiveAt)) {
      this.confirmationError.set({ title: 'La fecha efectiva no es válida', message: 'Seleccione una fecha real del calendario.' });
      return;
    }
    if (guidance.executionNotBefore && effectiveAt < guidance.executionNotBefore) {
      this.confirmationError.set({ title: 'La fecha efectiva es anterior al mínimo', message: `No puede ser anterior a ${guidance.executionNotBefore}, la fecha «No ejecutar antes de» indicada por la guía.` });
      return;
    }
    const today = this.madridToday();
    this.today.set(today);
    if (effectiveAt > today) {
      this.confirmationError.set({ title: 'La fecha efectiva no puede ser futura', message: `Seleccione hoy (${today}) o una fecha anterior dentro del intervalo permitido.` });
      return;
    }
    this.confirmationError.set(null);
    const result = await this.store.confirmGuidedSteps(effectiveAt);
    if (!result) {
      this.confirmationError.set({ title: 'No se han registrado los pasos', message: this.store.mutationError() || 'Revise la fecha efectiva y vuelva a intentarlo.' });
      return;
    }
    this.dialog().close();
    this.store.notice.set(`${result.recordedEvents} ${result.recordedEvents === 1 ? 'movimiento registrado' : 'movimientos registrados'} en el libro manual. No se han enviado órdenes al bróker.`);
  }
}
