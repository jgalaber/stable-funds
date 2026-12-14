import type { BitcoinSaleInput, GlobalAllocationVersion, GlobalAsset, GlobalBlock, GlobalState, Instrument, MonthlyPlan, OperationStatus, OperationType } from '@stable-funds/global';
import { AllocationService, GLOBAL_BLOCKS, GLOBAL_PORTFOLIO_ID, InstrumentRegistry, validateBitcoin, validateHoldingRecords } from '@stable-funds/global';
import { NASDAQ15_DCA100_CONFIG, V9_CONFIG, validateConfig } from '@stable-funds/domain';
import type { StrategyConfig } from '@stable-funds/contracts';
import { NASDAQ15_STRATEGY_ID } from '@stable-funds/contracts';
import { GlobalRepository } from '@stable-funds/infrastructure';

export type GlobalBackup = GlobalState & { format: 'stable-funds-global'; version: 1; exportedAt: string };
const BLOCKS: readonly GlobalBlock[] = GLOBAL_BLOCKS;
const STATUSES: readonly OperationStatus[] = ['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED', 'SETTLED', 'CANCELLED', 'FAILED', 'SUPERSEDED'];
const TYPES: readonly OperationType[] = ['SUBSCRIPTION', 'TRANSFER', 'PURCHASE', 'SALE', 'REDEMPTION'];

function object(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new Error('Se esperaba un objeto JSON');
  const record = value as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(record, key)) || Object.keys(record).some(key => !required.includes(key) && !optional.includes(key))) throw new Error('Campos JSON ausentes o desconocidos');
  return record;
}
function json(value: unknown): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) { value.forEach(json); return; }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [key, child] of Object.entries(value)) {
      if (/^(?:__proto__|constructor|prototype|ownerUserId|users|sessions|password(?:Hash)?|password_hash|sessionToken|accessToken|refreshToken|authorization|cookie)$/i.test(key)) throw new Error('El backup no puede contener credenciales, usuarios ni sesiones');
      json(child);
    }
    return;
  }
  throw new Error('El backup debe contener únicamente valores JSON finitos');
}
function text(value: unknown, label: string, maximum = 2000, allowEmpty = false): asserts value is string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.length > maximum) throw new Error(`Texto inválido: ${label}`);
}
function cents(value: unknown, label: string, allowNegative = false): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || (!allowNegative && value < 0)) throw new Error(`Importe inválido: ${label}`);
}
function date(value: unknown, label = 'fecha'): asserts value is string {
  text(value, label, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new Error(`Fecha inválida: ${label}`);
}
function instant(value: unknown): asserts value is string {
  text(value, 'instante', 40);
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('Instante ISO inválido');
  date(value.slice(0, 10));
}
function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`Lista inválida: ${label}`);
  return value;
}
function unique(seen: Set<string>, value: unknown): asserts value is string {
  text(value, 'id', 80);
  if (seen.has(value)) throw new Error(`ID duplicado: ${value}`);
  seen.add(value);
}
function asset(value: unknown): asserts value is GlobalAsset {
  text(value, 'asset', 80);
  if (!['WORLD', 'SP500', 'NASDAQ', 'CASH', 'HEALTHCARE', 'GOLD', 'EUROPE', 'EMERGING_MARKETS', 'BITCOIN'].includes(value) && !/^STOCK:[A-Z0-9][A-Z0-9.-]{0,31}$/.test(value)) throw new Error('Activo global inválido');
}
function allocationVersion(value: unknown): GlobalAllocationVersion {
  if (value === undefined) return 'V1';
  if (value === 'V1' || value === 'V2') return value;
  throw new Error('Versión de asignación global inválida');
}
function blockValues(value: unknown, version: GlobalAllocationVersion, label: string): Record<GlobalBlock, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new Error(`Bloques inválidos: ${label}`);
  const record = value as Record<string, unknown>;
  const full = [...GLOBAL_BLOCKS];
  const legacy = GLOBAL_BLOCKS.filter(block => block !== 'EUROPE' && block !== 'EMERGING_MARKETS');
  const keys = Object.keys(record);
  const matchesFull = keys.length === full.length && full.every(block => Object.hasOwn(record, block));
  const matchesLegacy = keys.length === legacy.length && legacy.every(block => Object.hasOwn(record, block));
  if (!matchesFull && !(version === 'V1' && matchesLegacy)) throw new Error(`Bloques inválidos: ${label}`);
  const result = Object.fromEntries(GLOBAL_BLOCKS.map(block => [block, record[block] ?? 0])) as Record<GlobalBlock, number>;
  for (const block of GLOBAL_BLOCKS) cents(result[block], `${label}.${block}`);
  return result;
}

export function validateGlobalState(value: unknown, today = new Date().toISOString().slice(0, 10)): GlobalState {
  json(value);
  const state = object(value, ['schemaVersion', 'config', 'instruments', 'plans', 'operations', 'valuations', 'stockReserveCents', 'projection'], ['holdingRecords', 'stockHandledMonths']);
  if (state.schemaVersion !== 1) throw new Error('Versión de estado global incompatible');
  const config = object(state.config, ['id', 'monthlyTotalCents', 'weightsBps', 'v3'], ['allocationVersion']);
  if (config.id !== GLOBAL_PORTFOLIO_ID) throw new Error('Identidad de cartera global inválida');
  const currentVersion = allocationVersion(config.allocationVersion);
  const allocation = new AllocationService(currentVersion);
  const monthlyTotalCents = config.monthlyTotalCents;
  cents(monthlyTotalCents, 'monthlyTotalCents');
  const configuredWeights = blockValues(config.weightsBps, currentVersion, 'weightsBps');
  for (const block of BLOCKS) if (configuredWeights[block] !== allocation.weightsBps[block]) throw new Error('Los pesos globales están congelados');
  const v3 = validateConfig(config.v3 as StrategyConfig);
  if (![NASDAQ15_STRATEGY_ID, NASDAQ15_DCA100_CONFIG.strategyId, V9_CONFIG.strategyId].includes(v3.strategyId)) throw new Error('Estrategia del núcleo global no compatible');
  if (v3.monthlyContributionCents !== allocation.allocateMonthly(monthlyTotalCents).V3) throw new Error('La configuración del núcleo global no coincide con el 60% mensual');

  const instruments = new InstrumentRegistry(list(state.instruments, 'instruments') as Instrument[]).instruments;
  const instrumentIds = new Set(instruments.map(instrument => instrument.id));
  const operationIds = new Set<string>(), executionIds = new Set<string>();
  const operationReferences = new Map<string, { planId: string | null; supersededBy: string | null }>();
  for (const value of list(state.operations, 'operations')) {
    const operation = object(value, ['id', 'planId', 'block', 'asset', 'instrumentId', 'type', 'status', 'targetCents', 'executedCents', 'remainingCents', 'reservedCents', 'notBefore', 'signalSession', 'settlementDue', 'reason', 'createdAt', 'updatedAt', 'executions', 'supersededBy', 'failureReason'], ['originAsset', 'originCents', 'bitcoinSale', 'bitcoinSaleId']);
    if (operation.bitcoinSale !== undefined) object(operation.bitcoinSale, ['costCents', 'taxReserveCents']);
    if (operation.bitcoinSaleId !== undefined) text(operation.bitcoinSaleId, 'bitcoinSaleId');
    const id = operation.id, planId = operation.planId, supersededBy = operation.supersededBy;
    unique(operationIds, id);
    if (planId !== null) text(planId, 'planId', 80);
    if (!BLOCKS.includes(operation.block as GlobalBlock)) throw new Error('Bloque global inválido');
    asset(operation.asset);
    if (operation.instrumentId !== null && (typeof operation.instrumentId !== 'string' || !instrumentIds.has(operation.instrumentId))) throw new Error('Instrumento de operación inexistente');
    if (!TYPES.includes(operation.type as OperationType) || !STATUSES.includes(operation.status as OperationStatus)) throw new Error('Tipo o estado de operación inválido');
    for (const key of ['targetCents', 'executedCents', 'remainingCents', 'reservedCents'] as const) cents(operation[key], key);
    const targetCents = operation.targetCents as number, executedCents = operation.executedCents as number, remainingCents = operation.remainingCents as number;
    let executionTotal = 0;
    text(operation.notBefore, 'notBefore', 10, true); if (operation.notBefore) date(operation.notBefore);
    if (operation.signalSession !== null) date(operation.signalSession);
    if (operation.settlementDue !== null) date(operation.settlementDue);
    text(operation.reason, 'reason'); instant(operation.createdAt); instant(operation.updatedAt);
    if (operation.originAsset !== undefined) asset(operation.originAsset);
    if (operation.originCents !== undefined) cents(operation.originCents, 'originCents');
    if (supersededBy !== null) text(supersededBy, 'supersededBy', 80);
    if (operation.failureReason !== null) text(operation.failureReason, 'failureReason');
    for (const value of list(operation.executions, 'executions')) {
      const execution = object(value, ['id', 'amountCents', 'effectiveAt', 'createdAt'], ['units', 'price', 'feesCents', 'notes']);
      unique(executionIds, execution.id);
      const amountCents = execution.amountCents;
      cents(amountCents, 'execution.amountCents', true);
      if (amountCents === 0) throw new Error('Una ejecución no puede tener importe cero');
      executionTotal += amountCents;
      if (!Number.isSafeInteger(executionTotal)) throw new Error('Ejecuciones fuera del rango seguro');
      date(execution.effectiveAt); instant(execution.createdAt);
      if (execution.units !== undefined && (typeof execution.units !== 'string' || !execution.units.trim() || !Number.isFinite(Number(execution.units)) || Number(execution.units) === 0)) throw new Error('Unidades de ejecución inválidas');
      if (execution.price !== undefined && (typeof execution.price !== 'number' || !Number.isFinite(execution.price) || execution.price <= 0)) throw new Error('Precio de ejecución inválido');
      if (execution.feesCents !== undefined) cents(execution.feesCents, 'feesCents');
      if (execution.notes !== undefined) text(execution.notes, 'notes', 2000, true);
    }
    if (executionTotal !== executedCents || executedCents < 0 || executedCents > targetCents || remainingCents !== targetCents - executedCents) throw new Error('Operación y ejecuciones no concilian');
    operationReferences.set(id, { planId, supersededBy });
  }
  for (const { supersededBy } of operationReferences.values()) if (supersededBy !== null && !operationIds.has(supersededBy)) throw new Error('Operación sustituta inexistente');

  const planIds = new Set<string>(), planMonths = new Set<string>(), referencedOperations = new Set<string>();
  const normalizedPlans: MonthlyPlan[] = [];
  for (const value of list(state.plans, 'plans')) {
    const plan = object(value, ['id', 'month', 'totalCents', 'blockTargets', 'operationIds', 'executedCents', 'pendingCents', 'reservedStockCents', 'status'], ['allocationVersion']);
    const planId = plan.id;
    unique(planIds, planId); text(plan.month, 'month', 7);
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(plan.month) || planMonths.has(plan.month)) throw new Error('Mes de plan inválido o duplicado');
    planMonths.add(plan.month);
    for (const key of ['totalCents', 'executedCents', 'pendingCents', 'reservedStockCents'] as const) cents(plan[key], key);
    const planVersion = allocationVersion(plan.allocationVersion);
    const planTargets = blockValues(plan.blockTargets, planVersion, 'blockTargets');
    const expectedTargets = new AllocationService(planVersion).allocateMonthly(plan.totalCents as number);
    for (const block of BLOCKS) if (planTargets[block] !== expectedTargets[block]) throw new Error('Reparto mensual incoherente');
    if (!['FORECAST', 'OPEN', 'COMPLETE'].includes(String(plan.status))) throw new Error('Estado de plan inválido');
    const references = new Set<string>();
    for (const id of list(plan.operationIds, 'operationIds')) {
      unique(references, id);
      if (!operationIds.has(id)) throw new Error('Operación de plan inexistente');
      if (operationReferences.get(id)?.planId !== planId) throw new Error('Operación asociada a otro plan');
      referencedOperations.add(id);
    }
    normalizedPlans.push({ ...(plan as unknown as MonthlyPlan), allocationVersion: planVersion, blockTargets: planTargets });
  }
  for (const [id, { planId }] of operationReferences) if (planId !== null && !referencedOperations.has(id)) throw new Error('Operación ausente de su plan');
  const valuationIds = new Set<string>();
  for (const value of list(state.valuations, 'valuations')) {
    const valuation = object(value, ['id', 'block', 'amountCents', 'effectiveAt', 'createdAt'], ['coveredBitcoinIds']);
    if (valuation.coveredBitcoinIds !== undefined) {
      for (const id of list(valuation.coveredBitcoinIds, 'coveredBitcoinIds')) if (typeof id !== 'string' || !executionIds.has(id)) throw new Error('Ejecución de bitcoin inexistente');
    }
    unique(valuationIds, valuation.id);
    if (!BLOCKS.includes(valuation.block as GlobalBlock)) throw new Error('Bloque de valoración inválido');
    cents(valuation.amountCents, 'valuation.amountCents'); date(valuation.effectiveAt); instant(valuation.createdAt);
    if (valuation.effectiveAt > today) throw new Error('La valoración no puede tener fecha futura');
  }
  const holdingRecords = state.holdingRecords === undefined ? [] : list(state.holdingRecords, 'holdingRecords');
  for (const value of holdingRecords) {
    const holding = object(value, ['id', 'instrumentId', 'kind', 'investedCents', 'valueCents', 'effectiveAt', 'createdAt', 'coveredExecutionIds']);
    instant(holding.createdAt);
    list(holding.coveredExecutionIds, 'coveredExecutionIds').forEach(id => text(id, 'execution ID', 200));
  }
  validateBitcoin(state as unknown as GlobalState, today);
  validateHoldingRecords({ ...(state as unknown as GlobalState), holdingRecords: holdingRecords as unknown as NonNullable<GlobalState['holdingRecords']> }, today);
  cents(state.stockReserveCents, 'stockReserveCents');
  const projection = object(state.projection, ['pessimistic', 'median', 'optimistic']);
  for (const key of ['pessimistic', 'median', 'optimistic'] as const) {
    const rate = projection[key];
    if (rate !== null && (typeof rate !== 'number' || !Number.isFinite(rate) || rate < -1)) throw new Error('Escenario de proyección inválido');
  }
  const stockHandledMonths = state.stockHandledMonths === undefined ? [] : list(state.stockHandledMonths, 'stockHandledMonths');
  const handledSeen = new Set<string>();
  for (const month of stockHandledMonths) {
    text(month, 'stockHandledMonths');
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month as string)) throw new Error('Mes de stock picking inválido');
    unique(handledSeen, month as string);
  }
  const normalizedConfig = { ...(config as unknown as GlobalState['config']), allocationVersion: currentVersion, weightsBps: configuredWeights, v3 };
  return { ...(state as unknown as GlobalState), config: normalizedConfig, plans: normalizedPlans, instruments, holdingRecords: holdingRecords as unknown as NonNullable<GlobalState['holdingRecords']>, stockHandledMonths: stockHandledMonths as string[] };
}

export function restoreGlobalBackup(value: unknown, today = new Date().toISOString().slice(0, 10)): GlobalRepository {
  json(value);
  const backup = object(value, ['format', 'version', 'exportedAt', 'schemaVersion', 'config', 'instruments', 'plans', 'operations', 'valuations', 'stockReserveCents', 'projection'], ['holdingRecords', 'stockHandledMonths']);
  if (backup.format !== 'stable-funds-global' || backup.version !== 1) throw new Error('Formato o versión de backup global no compatible');
  instant(backup.exportedAt);
  const { format, version, exportedAt, ...state } = backup;
  return new GlobalRepository(validateGlobalState(state, today));
}
