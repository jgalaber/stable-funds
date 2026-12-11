import { Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import type { CorePolicy, StrategyEngine } from '@stable-funds/contracts';
import { PortfolioStore } from './store';
import { cents, corePolicyNames } from './format';

@Component({
  selector: 'app-portfolio-create', standalone: true, imports: [FormsModule],
  template: `
    <section class="panel" aria-labelledby="create-portfolio-title" id="new-personal-portfolio">
      <p class="eyebrow">EMPEZAR CON SU PROPIO LIBRO</p><h2 id="create-portfolio-title">Nueva cartera personal</h2>
      <p>Crearemos una cartera MANUAL independiente en este navegador. Las demás carteras no se modifican. El saldo registrado empieza en 0 EUR: planificar capital no registra un ingreso ni compra fondos.</p>
      <form class="form-grid" (ngSubmit)="create()" #createForm="ngForm">
        <div class="field"><label for="new-portfolio-id">Identificador único</label><input id="new-portfolio-id" name="portfolioId" type="text" [(ngModel)]="id" required pattern="[a-zA-Z0-9_-]+" maxlength="80" autocomplete="off" spellcheck="false" [disabled]="store.busy()" aria-describedby="new-id-help"><small id="new-id-help">Letras, números, guiones o guiones bajos. Por ejemplo: mi-cartera.</small></div>
        <div class="field"><label for="new-portfolio-name">Nombre de la cartera</label><input id="new-portfolio-name" name="portfolioName" type="text" [(ngModel)]="name" required maxlength="120" [disabled]="store.busy()"></div>
        <div class="field"><label for="new-initial-capital">Capital inicial planificado (EUR)</label><input id="new-initial-capital" name="initialCapital" type="text" inputmode="decimal" [(ngModel)]="initialCapital" required [disabled]="store.busy()" aria-describedby="new-capital-help"><small id="new-capital-help">Puede ser 0. No representa dinero ya ingresado o invertido.</small></div>
        <div class="field"><label for="new-start-session">Día cero planificado</label><input id="new-start-session" name="startSession" type="date" [(ngModel)]="startSession" required [disabled]="store.busy()" aria-describedby="new-session-help"><small id="new-session-help">Elija una sesión bursátil válida del calendario NYSE, no un fin de semana o festivo. El motor local valida la apertura y calcula las sesiones de ejecución y aporte.</small></div>
        <div class="field"><label for="new-monthly-contribution">Aportación mensual planificada (EUR)</label><input id="new-monthly-contribution" name="monthlyContribution" type="text" inputmode="decimal" [(ngModel)]="monthlyContribution" required [disabled]="store.busy()"></div>
        <div class="field"><label for="new-strategy">Motor de estrategia</label><select id="new-strategy" name="strategy" [(ngModel)]="strategy" (ngModelChange)="changeStrategy($event)" [disabled]="store.busy()" aria-describedby="new-strategy-help"><option value="V3_BALANCED">V3 Equilibrado · Referencia actual</option><option value="V3_N15">V3 + Nasdaq 15 % · Investigación congelada</option></select><small id="new-strategy-help">N15 añade Nasdaq desde el núcleo disponible, después de filtros y volatilidad. No aumenta el riesgo total ni garantiza un drawdown del 15 %. Es paper trading, no una orden real.</small></div>
        <div class="field"><label for="new-core-policy">Política de núcleo</label><select id="new-core-policy" name="corePolicy" [(ngModel)]="corePolicy" [disabled]="store.busy() || strategy === 'V3_N15'" aria-describedby="new-core-help"><option value="AUTO">{{ policies.AUTO }}</option><option value="WORLD">{{ policies.WORLD }}</option><option value="SP500">{{ policies.SP500 }}</option></select><small id="new-core-help">Automático es la referencia V3. Un núcleo fijo es una variante explícita; no anula Nasdaq, filtros ni defensas.</small></div>
        @if (error()) { <p class="notice danger full-field" role="alert">{{ error() }}</p> }
        <div class="form-actions full-field"><button type="submit" class="primary" [disabled]="createForm.invalid || store.busy()">{{ store.busy() ? 'Creando cartera…' : 'Crear libro personal vacío' }}</button><span class="hint">Sin conexión bancaria ni órdenes reales.</span></div>
      </form>
    </section>
  `,
})
export class PortfolioCreateComponent {
  readonly store = inject(PortfolioStore); private readonly router = inject(Router);
  readonly created = output<void>(); readonly error = signal(''); readonly policies = corePolicyNames;
  id = ''; name = ''; initialCapital = ''; monthlyContribution = '150,00'; corePolicy: CorePolicy = 'AUTO'; strategy: StrategyEngine = 'V3_BALANCED';
  startSession = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  changeStrategy(engine: StrategyEngine): void {
    this.strategy = engine;
    this.corePolicy = 'AUTO';
    this.monthlyContribution = engine === 'V3_N15' ? '400,00' : '150,00';
  }
  async create(): Promise<void> {
    this.error.set('');
    const initialCapitalCents = cents(this.initialCapital), monthlyContributionCents = cents(this.monthlyContribution);
    if (!/^[a-zA-Z0-9_-]+$/.test(this.id.trim()) || !this.name.trim() || !this.startSession) { this.error.set('Indique un identificador válido, nombre y día cero planificado.'); return; }
    if (initialCapitalCents === null || monthlyContributionCents === null) { this.error.set('Introduzca importes en EUR no negativos, con hasta dos decimales.'); return; }
    if (await this.store.createPersonalPortfolio({ id: this.id.trim(), name: this.name.trim(), mode: 'MANUAL', initialCapitalCents, monthlyContributionCents, startSession: this.startSession, corePolicy: this.corePolicy, strategy: this.strategy })) {
      this.created.emit();
      await this.router.navigate(['/resumen']);
    }
  }
}
