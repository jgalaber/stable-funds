import { describe, expect, it } from 'vitest';
import { ExecutionLedger, GlobalPortfolioEngine, initialGlobalState, type GlobalOperation, type V3Evaluation } from './index.js';

const now = () => new Date('2026-01-20T12:00:00Z');
const evaluation: V3Evaluation = {
  asOf: '2026-01-14', target: { WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 },
  signal: { id: 'synthetic', session: '2026-01-14', target: { WORLD: 10000, SP500: 0, NASDAQ: 0, CASH: 0 }, reasonCodes: [], configHash: 'synthetic' },
  executionNotBefore: '2026-01-16', nextContributionSession: '2026-01-16', dataStatus: 'CURRENT', signalDetail: null,
};
function service(): GlobalPortfolioEngine {
  return new GlobalPortfolioEngine(initialGlobalState(), { now, evaluation });
}
function world(engine: GlobalPortfolioEngine): GlobalOperation {
  return engine.exportBackup().operations.find(operation => operation.block === 'V3' && operation.asset === 'WORLD')!;
}

describe('ExecutionLedger', () => {
  it('keeps submitted and partial amounts pending until real executions settle them', () => {
    const engine = service();
    engine.createMonthlyPlan('2026-01');
    const id = world(engine).id;
    const submitted = engine.submitOperation(id, { amountCents: 60000, effectiveAt: '2026-01-16', units: '10', price: 60, feesCents: 20, notes: 'broker order' });
    expect(submitted).toMatchObject({ status: 'SUBMITTED', targetCents: 60000, executedCents: 0, remainingCents: 60000, settlementDue: '2026-01-16' });
    expect(engine.createMonthlyPlan('2026-01').pendingCents).toBe(87000);
    const partial = engine.confirmOperation(id, { amountCents: 20000, effectiveAt: '2026-01-17', units: '3.333', price: 60, feesCents: 10 });
    expect(partial).toMatchObject({ status: 'PARTIALLY_EXECUTED', executedCents: 20000, remainingCents: 40000 });
    expect(partial.executions).toHaveLength(1);
    expect(engine.createMonthlyPlan('2026-01').executedCents).toBe(20000);
    expect(engine.createMonthlyPlan('2026-01').pendingCents).toBe(67000);
    const settled = engine.confirmOperation(id, { amountCents: 40000, effectiveAt: '2026-01-18', units: '6.667', price: 60 });
    expect(settled).toMatchObject({ status: 'SETTLED', executedCents: 60000, remainingCents: 0, settlementDue: null });
    expect(settled.executions.map(record => record.id)).toEqual([`${id}:execution:1`, `${id}:execution:2`]);
    expect(engine.createMonthlyPlan('2026-01').pendingCents).toBe(27000);
  });

  it('is idempotent for submission retries and identical execution retries', () => {
    const engine = service();
    engine.createMonthlyPlan('2026-01');
    const id = world(engine).id;
    const input = { amountCents: 60000, effectiveAt: '2026-01-16' };
    engine.submitOperation(id, input);
    const once = engine.exportBackup();
    engine.submitOperation(id, input);
    expect(engine.exportBackup()).toEqual(once);
    engine.confirmOperation(id, input);
    const settled = engine.exportBackup();
    engine.confirmOperation(id, input);
    expect(engine.exportBackup()).toEqual(settled);
    expect(world(engine).executions).toHaveLength(1);
  });

  it('rejects executions dated before the operation or in the future', () => {
    const engine = service();
    engine.createMonthlyPlan('2026-01');
    const id = world(engine).id;
    expect(() => engine.submitOperation(id, { amountCents: 60000, effectiveAt: '2026-01-15' })).toThrow('cannot precede');
    expect(() => engine.confirmOperation(id, { amountCents: 60000, effectiveAt: '2026-01-21' })).toThrow('future');
    expect(world(engine)).toMatchObject({ status: 'PENDING', executedCents: 0, executions: [] });
  });

  it('adds settled corrections as new records without editing prior executions and reopens a remainder', () => {
    const engine = service();
    engine.createMonthlyPlan('2026-01');
    const id = world(engine).id;
    engine.confirmOperation(id, { amountCents: 60000, effectiveAt: '2026-01-16', units: '10', price: 60 });
    const before = world(engine).executions.map(record => ({ ...record }));
    const corrected = engine.confirmOperation(id, { amountCents: -10000, effectiveAt: '2026-01-17', notes: 'broker correction' });
    expect(corrected).toMatchObject({ status: 'PARTIALLY_EXECUTED', executedCents: 50000, remainingCents: 10000 });
    expect(corrected.executions.slice(0, 1)).toEqual(before);
    expect(corrected.executions).toHaveLength(2);
    expect(corrected.executions[1]).toMatchObject({ amountCents: -10000, notes: 'broker correction' });
    const restored = engine.confirmOperation(id, { amountCents: 10000, effectiveAt: '2026-01-18' });
    expect(restored.status).toBe('SETTLED');
    expect(() => engine.confirmOperation(id, { amountCents: 1, effectiveAt: '2026-01-19' })).toThrow('between zero and target');
  });

  it('supports explicit cancellation and failure without discarding partial executions', () => {
    const engine = service();
    engine.createMonthlyPlan('2026-01');
    const id = world(engine).id;
    engine.confirmOperation(id, { amountCents: 10000, effectiveAt: '2026-01-16' });
    const failed = engine.failOperation(id, 'broker rejected remainder');
    expect(failed).toMatchObject({ status: 'FAILED', executedCents: 10000, remainingCents: 50000, failureReason: 'broker rejected remainder' });
    expect(failed.executions).toHaveLength(1);
    expect(() => engine.failOperation(id, 'changed reason')).toThrow();

    const other = service();
    other.createMonthlyPlan('2026-01');
    const otherId = world(other).id;
    other.submitOperation(otherId, { amountCents: 60000, effectiveAt: '2026-01-16' });
    expect(other.cancelOperation(otherId, 'user cancelled')).toMatchObject({ status: 'CANCELLED', failureReason: 'user cancelled', executedCents: 0 });
  });

  it('never supersedes a submitted operation at ledger level', () => {
    const engine = service();
    engine.createMonthlyPlan('2026-01');
    const submitted = engine.submitOperation(world(engine).id, { amountCents: 60000, effectiveAt: '2026-01-16' });
    expect(() => new ExecutionLedger(now).supersede(submitted, 'replacement')).toThrow('Only a PENDING');
  });

  it('keeps PAPER and REAL executions separable by independent state', () => {
    const paper = service();
    const real = service();
    paper.createMonthlyPlan('2026-01');
    paper.confirmOperation(world(paper).id, { amountCents: 60000, effectiveAt: '2026-01-16' });
    expect(world(paper).status).toBe('SETTLED');
    expect(real.exportBackup().operations).toEqual([]);
    expect(real.exportBackup().plans).toEqual([]);
    expect(real.exportBackup().stockReserveCents).toBe(0);
  });
});
