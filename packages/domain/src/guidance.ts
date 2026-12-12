import { ASSETS, type GuidanceDto, type Portfolio, type PositionsCents, type SignalDto, type StrategyState, type WeightsBps } from '@stable-funds/contracts';
import { allocateCents, buildTransferPlan, calculateContribution } from './money.js';
import { isNasdaq15Dca100Config } from './config.js';

export interface GuidanceFacts {
  portfolio: Portfolio; asOf: string | null; target: WeightsBps | null; state: StrategyState | null;
  dataAvailable: boolean; positions: PositionsCents | null; valuationCurrent: boolean;
  pending: boolean; signal: SignalDto | null; signalHandled: boolean;
  executionNotBefore: string | null; dueSession: string | null; dayZero: GuidanceDto['dayZero'];
}
const euros = (cents: number): string => `${(cents / 100).toLocaleString('es-ES', {minimumFractionDigits:2,maximumFractionDigits:2})} €`;
const allocationInstructions = (allocation: PositionsCents): string[] => ASSETS.filter(asset => allocation[asset] > 0).map(asset => `${asset === 'CASH' ? 'Mantener en monetario' : `Asignar a ${asset}`}: ${euros(allocation[asset])}.`);

/** Decisions use recorded facts only; this function never records an investment. */
export function buildGuidance(facts: GuidanceFacts): GuidanceDto {
  const {portfolio, target, dayZero} = facts;
  const base: GuidanceDto = {kind:'WAIT',title:'Esperar al próximo cierre',explanation:'La deriva de precios no genera por sí sola un rebalanceo.',instructions:[],mode:portfolio.mode,asOf:facts.asOf,executionNotBefore:facts.executionNotBefore,dueSession:facts.dueSession,amountCents:null,allocation:null,transfers:[],signalId:facts.signal?.id ?? null,dayZero,corePolicy:portfolio.config.corePolicy ?? 'AUTO',selectedCore:facts.state?.selectedCore ?? null,reasons:[]};
  const record = portfolio.mode === 'MANUAL' ? 'Registrar en Movimientos únicamente los aportes, saldos y traspasos realmente realizados; esta guía no envía órdenes.' : 'Operativa simulada PAPER: no representa compras ni saldo personal.';
  if (!facts.dataAvailable || !target || !facts.asOf || !facts.executionNotBefore) return {...base,kind:'DATA_UNAVAILABLE',title:'Faltan datos para calcular una operación',explanation:`Capital inicial planificado: ${euros(dayZero.plannedCapitalCents)}. No equivale a dinero invertido. Faltan cierres completos, calentamiento o cotizaciones vigentes.`,instructions:[record,'Esperar datos verificados antes de calcular importes ejecutables.'],reasons:['MARKET_DATA_UNAVAILABLE']};
  if (facts.pending) return {...base,kind:'PENDING',title:'Confirmar los movimientos pendientes',explanation:'Hay un traspaso solicitado sin confirmación completa. No se repite ni se presupone la cancelación de ninguna orden.',instructions:['Revisar el traspaso con la entidad y registrar su confirmación y sus saldos fechados en Movimientos.',record],reasons:['PENDING_TRANSFER']};
  if (!dayZero.initialInvestmentConfirmed) {
    const recorded = facts.positions ? ASSETS.reduce((sum,asset) => sum + facts.positions![asset],0) : 0;
    if (dayZero.recordedSession && !facts.valuationCurrent) return {...base,kind:'DATA_UNAVAILABLE',title:'Actualizar los saldos confirmados',explanation:'El ingreso registrado no confirma inversión y faltan saldos coherentes para la fecha del cierre.',instructions:[record],reasons:['VALUATION_UNAVAILABLE']};
    const amount = dayZero.recordedSession ? recorded : dayZero.plannedCapitalCents;
    if (amount === 0) return {...base,title:'Configurar o registrar el capital inicial',explanation:'El capital inicial es cero. No hay importe que invertir ni se supone un ingreso.',instructions:[record],reasons:['ZERO_INITIAL_CAPITAL']};
    const allocation = allocateCents(amount,target);
    const execution = dayZero.plannedSession && dayZero.plannedSession > facts.executionNotBefore ? dayZero.plannedSession : facts.executionNotBefore;
    return {...base,kind:'INITIAL_INVESTMENT',title:'Preparar la inversión inicial',explanation:`${dayZero.recordedSession ? 'Capital registrado' : 'Capital planificado, todavía no ingresado ni invertido'}: ${euros(amount)}. Se aplica el objetivo V3 completo, sin limitar el patrimonio inicial al 75 %. Importes orientativos con proxies; confirmar fondos, valores liquidativos y saldos reales.`,executionNotBefore:execution,dueSession:execution,amountCents:amount,allocation,transfers:facts.positions ? buildTransferPlan(facts.positions,target,facts.asOf).transfers : [],instructions:[`No ejecutar antes de la sesión ${execution}, posterior al cierre conocido del ${facts.asOf}.`,...allocationInstructions(allocation),record],reasons:['INITIAL_INVESTMENT_NOT_CONFIRMED']};
  }
  if (facts.signal && !facts.signalHandled) {
    if (!facts.positions || !facts.valuationCurrent) return {...base,kind:'DATA_UNAVAILABLE',title:'Actualizar saldos antes de rebalancear',explanation:'Existe un cambio de objetivo, pero faltan saldos confirmados para la fecha de valoración. No se inventan importes.',instructions:[record],reasons:['VALUATION_UNAVAILABLE']};
    const plan = buildTransferPlan(facts.positions,target,facts.asOf);
    return {...base,kind:'REBALANCE',title:'Revisar el cambio de objetivo V3',explanation:'La señal cambia el objetivo de todo el patrimonio, incluido el monetario. El plan es estimado, no una confirmación ni una orden real.',amountCents:ASSETS.reduce((sum,asset) => sum + facts.positions![asset],0),allocation:plan.target,transfers:plan.transfers,instructions:[`No ejecutar antes de la sesión ${facts.executionNotBefore}.`,...plan.transfers.map(transfer => `Traspasar de ${transfer.from} a ${transfer.to}: ${euros(transfer.amountCents)}.`),record],reasons:facts.signal.reasonCodes};
  }
  if (!facts.dueSession || portfolio.config.monthlyContributionCents === 0) return {...base,instructions:[record],reasons:['NO_NEW_TARGET']};
  const allocation = calculateContribution(portfolio.config.monthlyContributionCents,target,portfolio.config.contributionRiskCapBps);
  const dca100 = isNasdaq15Dca100Config(portfolio.config);
  return {...base,kind:'DCA',title:'Preparar la aportación mensual',explanation:dca100 ? 'Solo dinero nuevo: 100 % distribuido según el objetivo, sin reserva monetaria adicional. Todas las defensas V3 prevalecen. No rebalancear por deriva.' : 'Solo dinero nuevo: máximo 75 % de riesgo, conservando el núcleo seleccionado, los escalones y todas las defensas V3. No rebalancear por deriva.',executionNotBefore:facts.dueSession > facts.executionNotBefore ? facts.dueSession : facts.executionNotBefore,amountCents:portfolio.config.monthlyContributionCents,allocation,instructions:[`Aportación prevista para la sesión ${facts.dueSession}; el reparto se confirma tras el último cierre conocido y no antes de ${facts.dueSession > facts.executionNotBefore ? facts.dueSession : facts.executionNotBefore}.`,...allocationInstructions(allocation),record],reasons:[dca100 ? 'DCA100' : 'DCA_SIMPLE_75']};
}
