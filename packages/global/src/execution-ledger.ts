import type { ExecutionInput, ExecutionRecord, GlobalOperation } from './types.js';
import { assertCents, assertDate } from './utils.js';

function normalized(input: ExecutionInput, correction = false): ExecutionInput {
  if (!input || typeof input !== 'object') throw new TypeError('Execution input required');
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents === 0 || (!correction && input.amountCents < 0)) {
    throw new RangeError('Execution amount must be a non-zero safe integer in cents');
  }
  assertDate(input.effectiveAt, 'effectiveAt');
  if (input.units !== undefined && (!input.units.trim() || !Number.isFinite(Number(input.units)) || Number(input.units) === 0)) {
    throw new RangeError('units must be a non-zero finite decimal string');
  }
  if (input.price !== undefined && (!Number.isFinite(input.price) || input.price <= 0)) throw new RangeError('price must be positive and finite');
  if (input.feesCents !== undefined) assertCents(input.feesCents, 'feesCents');
  if (input.notes !== undefined && input.notes.length > 2000) throw new RangeError('notes must contain at most 2000 characters');
  return {
    amountCents: input.amountCents,
    effectiveAt: input.effectiveAt,
    ...(input.units !== undefined ? { units: input.units.trim() } : {}),
    ...(input.price !== undefined ? { price: input.price } : {}),
    ...(input.feesCents !== undefined ? { feesCents: input.feesCents } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
  };
}

function assertExecutionDate(operation: GlobalOperation, input: ExecutionInput, now: () => Date): void {
  if (input.effectiveAt > now().toISOString().slice(0, 10)) throw new RangeError('Execution cannot be future dated');
  if (input.effectiveAt < operation.notBefore) throw new RangeError('Execution cannot precede operation.notBefore');
}

function sameExecution(record: ExecutionRecord, input: ExecutionInput): boolean {
  return record.amountCents === input.amountCents && record.effectiveAt === input.effectiveAt &&
    record.units === input.units && record.price === input.price && record.feesCents === input.feesCents && record.notes === input.notes;
}

export class ExecutionLedger {
  constructor(private readonly now: () => Date = () => new Date()) {}

  submit(operation: GlobalOperation, input: ExecutionInput): GlobalOperation {
    const value = normalized(input);
    assertExecutionDate(operation, value, this.now);
    if (operation.instrumentId === null) throw new Error('Cannot submit without a configured instrument and confirmed ISIN');
    if (operation.status === 'SUBMITTED' && operation.targetCents === value.amountCents && operation.settlementDue === value.effectiveAt) return operation;
    if (operation.status !== 'PENDING') throw new Error(`Cannot submit operation in ${operation.status}`);
    if (operation.executedCents !== 0) throw new Error('An executed operation cannot be submitted again');
    return {
      ...operation,
      status: 'SUBMITTED',
      targetCents: value.amountCents,
      remainingCents: value.amountCents,
      settlementDue: value.effectiveAt,
      updatedAt: this.now().toISOString(),
    };
  }

  confirm(operation: GlobalOperation, input: ExecutionInput): GlobalOperation {
    const correction = operation.status === 'SETTLED';
    const value = normalized(input, correction);
    assertExecutionDate(operation, value, this.now);
    if (operation.executions.some(record => sameExecution(record, value))) return operation;
    if (!['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED', 'SETTLED'].includes(operation.status)) {
      throw new Error(`Cannot confirm operation in ${operation.status}`);
    }
    if (operation.instrumentId === null && operation.status !== 'SETTLED') throw new Error('Cannot confirm without a configured instrument and confirmed ISIN');
    const executedCents = operation.executedCents + value.amountCents;
    if (!Number.isSafeInteger(executedCents) || executedCents < 0 || executedCents > operation.targetCents) {
      throw new RangeError('Execution or correction must keep executed cents between zero and target');
    }
    const record: ExecutionRecord = {
      ...value,
      id: `${operation.id}:execution:${operation.executions.length + 1}`,
      createdAt: this.now().toISOString(),
    };
    const remainingCents = operation.targetCents - executedCents;
    return {
      ...operation,
      status: remainingCents === 0 ? 'SETTLED' : 'PARTIALLY_EXECUTED',
      executedCents,
      remainingCents,
      settlementDue: remainingCents === 0 ? null : operation.settlementDue ?? value.effectiveAt,
      executions: [...operation.executions, record],
      updatedAt: this.now().toISOString(),
    };
  }

  cancel(operation: GlobalOperation, reason: string): GlobalOperation {
    return this.stop(operation, 'CANCELLED', reason);
  }

  fail(operation: GlobalOperation, reason: string): GlobalOperation {
    return this.stop(operation, 'FAILED', reason);
  }

  supersede(operation: GlobalOperation, replacementId: string | null): GlobalOperation {
    if (operation.status !== 'PENDING') throw new Error(`Only a PENDING operation can be superseded, not ${operation.status}`);
    if (replacementId === operation.id) throw new Error('A distinct replacement ID is required');
    return { ...operation, status: 'SUPERSEDED', supersededBy: replacementId, updatedAt: this.now().toISOString() };
  }

  private stop(operation: GlobalOperation, status: 'CANCELLED' | 'FAILED', reason: string): GlobalOperation {
    const text = reason.trim();
    if (!text) throw new RangeError('A reason is required');
    if (operation.status === status && operation.failureReason === text) return operation;
    if (!['PENDING', 'SUBMITTED', 'PARTIALLY_EXECUTED'].includes(operation.status)) {
      throw new Error(`Cannot ${status === 'CANCELLED' ? 'cancel' : 'fail'} operation in ${operation.status}`);
    }
    return {
      ...operation,
      status,
      failureReason: text,
      settlementDue: null,
      updatedAt: this.now().toISOString(),
    };
  }
}
