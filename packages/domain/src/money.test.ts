import { describe, expect, it } from 'vitest';
import { ASSETS, type PositionsCents, type WeightsBps } from '@stable-funds/contracts';
import { allocateCents, calculateContribution, calculateSmartContribution, buildTransferPlan, validateWeights, initialState, decide } from './index.js';

// SYNTHETIC allocation fixtures; no market history or investment performance claim.
const weights = (WORLD = 0, SP500 = 0, NASDAQ = 0, CASH = 10000 - WORLD - SP500 - NASDAQ): WeightsBps => ({ WORLD, SP500, NASDAQ, CASH });
const total = (positions: PositionsCents) => ASSETS.reduce((sum, asset) => sum + positions[asset], 0);
function generator(seed: number): () => number {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 0x100000000; };
}

it.each([
  [weights(10000), { WORLD: 11250, SP500: 0, NASDAQ: 0, CASH: 3750 }],
  [weights(0, 10000), { WORLD: 0, SP500: 11250, NASDAQ: 0, CASH: 3750 }],
  [weights(3750, 0, 3750), { WORLD: 5625, SP500: 0, NASDAQ: 5625, CASH: 3750 }],
  [weights(0, 0, 10000), { WORLD: 0, SP500: 0, NASDAQ: 11250, CASH: 3750 }],
  [weights(0, 0, 5000), { WORLD: 0, SP500: 0, NASDAQ: 7500, CASH: 7500 }],
  [weights(), { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 15000 }],
])('150 EUR simple75 respects objective and defenses %j', (target, expected) => {
  expect(calculateContribution(15000, target)).toEqual(expected);
});

it('1000 EUR =>750/250 in normal market, without imposing a portfolio cash reserve', () => {
  expect(calculateContribution(100000, weights(10000))).toEqual({ WORLD: 75000, SP500: 0, NASDAQ: 0, CASH: 25000 });
});

it('largest remainders uses exact WORLD,SP500,NASDAQ,CASH tie ordering', () => {
  expect(allocateCents(2, weights(2500, 2500, 2500))).toEqual({ WORLD: 1, SP500: 1, NASDAQ: 0, CASH: 0 });
  expect(allocateCents(3, weights(2500, 2500, 2500))).toEqual({ WORLD: 1, SP500: 1, NASDAQ: 1, CASH: 0 });
  expect(calculateContribution(1, weights(10000))).toEqual({ WORLD: 1, SP500: 0, NASDAQ: 0, CASH: 0 });
});

it('accepts safe integer maximum without intermediate overflow or rounding remainder errors', () => {
  const allocation = allocateCents(Number.MAX_SAFE_INTEGER, weights(2500, 2500, 2500));
  const quotient = Number(BigInt(Number.MAX_SAFE_INTEGER) / 4n);
  expect(allocation).toEqual({ WORLD: quotient + 1, SP500: quotient + 1, NASDAQ: quotient + 1, CASH: quotient });
  expect(total(allocation)).toBe(Number.MAX_SAFE_INTEGER);
  expect(total(calculateContribution(Number.MAX_SAFE_INTEGER, weights(1234, 4321, 4445)))).toBe(Number.MAX_SAFE_INTEGER);
});

it('rejects invalid cents, unsafe equity sums and invalid weights at every monetary boundary', () => {
  for (const amount of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => allocateCents(amount, weights(10000))).toThrow();
    expect(() => calculateContribution(amount, weights(10000))).toThrow();
    expect(() => calculateSmartContribution(amount, weights(), weights(10000))).toThrow();
  }
  for (const target of [weights(-1), weights(10001), weights(0.5), weights(NaN), weights(5000, 0, 0, 0)]) expect(() => validateWeights(target)).toThrow();
  expect(() => calculateContribution(1, weights(10000), 10001)).toThrow();
  expect(() => buildTransferPlan({ WORLD: Number.MAX_SAFE_INTEGER, SP500: 1, NASDAQ: 0, CASH: 0 }, weights(), '2026-01-01')).toThrow();
});

it('smart contributions buy only deficits and retain the cash target, using POST-flow positions', () => {
  expect(calculateSmartContribution(15000, { WORLD: 50000, SP500: 0, NASDAQ: 0, CASH: 15000 }, weights(5000, 0, 2500))).toEqual({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 15000 });
  expect(calculateSmartContribution(15000, { WORLD: 50000, SP500: 0, NASDAQ: 0, CASH: 65000 }, weights(5000, 0, 5000))).toEqual({ WORLD: 1731, SP500: 0, NASDAQ: 13269, CASH: 0 });
  expect(calculateSmartContribution(15000, { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 15000 }, weights())).toEqual({ WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 15000 });
  expect(() => calculateSmartContribution(15000, { WORLD: 0, SP500: 0, NASDAQ: 0, CASH: 14999 }, weights())).toThrow();
});

it('section15.4 transfer fixture conserves principal and uses one WORLD->NASDAQ movement', () => {
  const current = { WORLD: 187500, SP500: 0, NASDAQ: 187500, CASH: 125000 };
  const plan = buildTransferPlan(current, weights(1875, 0, 5625), '2026-01-30');
  expect(plan.target).toEqual({ WORLD: 93750, SP500: 0, NASDAQ: 281250, CASH: 125000 });
  expect(plan.transfers).toEqual([{ from: 'WORLD', to: 'NASDAQ', amountCents: 93750 }]);
  expect(plan.status).toBe('ESTIMATED');
  expect(plan.current).not.toBe(current);
});

it('coincident contribution is included once in CASH and one full-target transfer plan', () => {
  const projected = { WORLD: 187500, SP500: 0, NASDAQ: 187500, CASH: 140000 };
  const plan = buildTransferPlan(projected, weights(1875, 0, 5625), '2026-01-30');
  expect(total(plan.target)).toBe(515000);
  expect(plan.target).toEqual(allocateCents(515000, weights(1875, 0, 5625)));
});

describe('deterministic generative invariants, seed 0x75dca', () => {
  it('1000 scenarios conserve every cent, have no negative positions and reconcile transfer origins', () => {
    const random = generator(0x75dca);
    for (let iteration = 0; iteration < 1000; iteration++) {
      const cuts = [0, ...Array.from({ length: 3 }, () => Math.floor(random() * 10001)), 10000].sort((a, b) => a - b);
      const target = weights(cuts[1]! - cuts[0]!, cuts[2]! - cuts[1]!, cuts[3]! - cuts[2]!, cuts[4]! - cuts[3]!);
      const amount = Math.floor(random() * 10000000);
      const allocation = calculateContribution(amount, target);
      expect(total(allocation)).toBe(amount);
      expect(ASSETS.every(asset => Number.isSafeInteger(allocation[asset]) && allocation[asset] >= 0)).toBe(true);
      const positions = { WORLD: Math.floor(random() * 1000000), SP500: Math.floor(random() * 1000000), NASDAQ: Math.floor(random() * 1000000), CASH: amount + Math.floor(random() * 1000000) };
      const smart = calculateSmartContribution(amount, positions, target);
      expect(total(smart)).toBe(amount);
      expect(ASSETS.every(asset => smart[asset] >= 0)).toBe(true);
      const plan = buildTransferPlan(positions, target, '2026-01-30');
      const executed = { ...positions };
      for (const transfer of plan.transfers) {
        expect(transfer.from).not.toBe(transfer.to);
        expect(transfer.amountCents).toBeGreaterThan(0);
        expect(executed[transfer.from]).toBeGreaterThanOrEqual(transfer.amountCents);
        executed[transfer.from] -= transfer.amountCents;
        executed[transfer.to] += transfer.amountCents;
      }
      expect(executed).toEqual(plan.target);
      expect(total(executed)).toBe(total(positions));
    }
  });
  it('500 synthetic sessions preserve stage/weights/state deterministically', () => {
    const random = generator(0x75dca);
    let state = initialState();
    for (let iteration = 0; iteration < 500; iteration++) {
      const sigma = random() * 0.5;
      const snap = {
        session: new Date(Date.UTC(2026, 0, iteration + 1)).toISOString().slice(0, 10),
        isCompleteMonthEnd: iteration % 20 === 0, ndxCloseUsd: 50 + random() * 100,
        ndxSma200Usd: 95, coreCloseEur: { WORLD: 50 + random() * 100, SP500: 50 + random() * 100 },
        coreSma200Eur: { WORLD: 100, SP500: 100 }, momentum126: { WORLD: random() * 0.2, SP500: random() * 0.2 },
        covariance63Annualized: Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => sigma ** 2)),
        sourceRevision: 'SYNTHETIC-generative-v1',
      };
      const before = JSON.stringify(state);
      const result = decide(state, snap);
      expect(JSON.stringify(state)).toBe(before);
      expect(result).toEqual(decide(state, snap));
      validateWeights(result.target);
      expect(result.state.athUsd).toBeGreaterThanOrEqual(snap.ndxCloseUsd);
      if (snap.ndxCloseUsd < state.athUsd) expect(result.state.correctionStage).toBeGreaterThanOrEqual(state.correctionStage);
      state = result.state;
    }
  });
});
