import { ASSETS, type PositionsCents, type WeightsBps, type TransferPlan, type Transfer } from '@stable-funds/contracts';

export function assertMoney(value: number, name = 'amount'): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be nonnegative safe integer cents`);
}

export function validateWeights(weights: WeightsBps): void {
  let sum = 0;
  for (const asset of ASSETS) {
    const weight = weights[asset];
    if (!Number.isInteger(weight) || weight < 0 || weight > 10000) throw new RangeError(`Invalid ${asset} weight`);
    sum += weight;
  }
  if (sum !== 10000) throw new RangeError('Weights must sum to 10000 basis points');
}

export function validatePositions(positions: PositionsCents): number {
  let total = 0;
  for (const asset of ASSETS) {
    assertMoney(positions[asset], asset);
    total += positions[asset];
    assertMoney(total, 'total equity');
  }
  return total;
}

// Integer arithmetic preserves largest-remainder ordering even at MAX_SAFE_INTEGER.
function apportion(total: number, weights: PositionsCents): PositionsCents {
  assertMoney(total);
  const denominator = ASSETS.reduce((sum, asset) => sum + BigInt(weights[asset]), 0n);
  const result = { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 0 };
  if (denominator === 0n) {
    if (total !== 0) throw new RangeError('Cannot allocate to zero weights');
    return result;
  }
  const remainders = ASSETS.map((asset, index) => {
    const product = BigInt(total) * BigInt(weights[asset]);
    result[asset] = Number(product / denominator);
    return { asset, index, remainder: product % denominator };
  });
  let remaining = total - ASSETS.reduce((sum, asset) => sum + result[asset], 0);
  remainders.sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : a.index - b.index);
  for (const entry of remainders) {
    if (remaining === 0) break;
    result[entry.asset]++;
    remaining--;
  }
  return result;
}

export function allocateCents(total: number, weights: WeightsBps): PositionsCents {
  validateWeights(weights);
  return apportion(total, weights);
}

export function calculateContribution(amountCents: number, target: WeightsBps, riskCapBps = 7500): PositionsCents {
  assertMoney(amountCents);
  validateWeights(target);
  if (!Number.isInteger(riskCapBps) || riskCapBps < 0 || riskCapBps > 10000) throw new RangeError('Invalid risk cap');
  const risk = 10000 - target.CASH;
  if (risk <= riskCapBps) return allocateCents(amountCents, target);
  // Common integer denominator avoids premature basis-point rounding of contribution weights.
  const weights = {
    WORLD: target.WORLD * riskCapBps,
    SP500: target.SP500 * riskCapBps,
    NASDAQ: target.NASDAQ * riskCapBps,
    CASH: risk * (10000 - riskCapBps),
  };
  return apportion(amountCents, weights);
}

/** projectedPositions already includes the new contribution in CASH; amount is a spending ceiling. */
export function calculateSmartContribution(amountCents: number, projectedPositions: PositionsCents, target: WeightsBps): PositionsCents {
  assertMoney(amountCents);
  const equity = validatePositions(projectedPositions);
  validateWeights(target);
  if (amountCents > projectedPositions.CASH) throw new RangeError('Contribution must already be included in CASH');
  const desired = allocateCents(equity, target);
  const deficits = {
    WORLD: Math.max(0, desired.WORLD - projectedPositions.WORLD),
    SP500: Math.max(0, desired.SP500 - projectedPositions.SP500),
    NASDAQ: Math.max(0, desired.NASDAQ - projectedPositions.NASDAQ),
    CASH: 0,
  };
  const deficitTotal = deficits.WORLD + deficits.SP500 + deficits.NASDAQ;
  const budget = Math.min(amountCents, Math.max(0, projectedPositions.CASH - desired.CASH), deficitTotal);
  const allocation = apportion(budget, deficits);
  return { ...allocation, CASH: amountCents - budget };
}

export function assertSession(session: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(session) || !Number.isFinite(Date.parse(`${session}T00:00:00Z`)) || new Date(`${session}T00:00:00Z`).toISOString().slice(0, 10) !== session) {
    throw new RangeError('Invalid ISO session date');
  }
}

/** Caller supplies a resolved projected position; unknown pending amounts must be blocked by orchestration. */
export function buildTransferPlan(positions: PositionsCents, target: WeightsBps, valuationAsOf: string): TransferPlan {
  assertSession(valuationAsOf);
  const equity = validatePositions(positions);
  const desired = allocateCents(equity, target);
  const excess = ASSETS.map(asset => ({ asset, amount: Math.max(0, positions[asset] - desired[asset]) }));
  const deficits = ASSETS.map(asset => ({ asset, amount: Math.max(0, desired[asset] - positions[asset]) }));
  const transfers: Transfer[] = [];
  let source = 0;
  let destination = 0;
  while (source < excess.length && destination < deficits.length) {
    const from = excess[source]!;
    const to = deficits[destination]!;
    if (from.amount === 0) { source++; continue; }
    if (to.amount === 0) { destination++; continue; }
    const amountCents = Math.min(from.amount, to.amount);
    transfers.push({ from: from.asset, to: to.asset, amountCents });
    from.amount -= amountCents;
    to.amount -= amountCents;
  }
  return { current: { ...positions }, target: desired, transfers, valuationAsOf, status: 'ESTIMATED' };
}
