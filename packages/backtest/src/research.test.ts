import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, initialState } from '@stable-funds/domain';
import { importDatasetJson, type MarketDataset } from '@stable-funds/infrastructure/market';
import { auditReferences, EXECUTION_MODELS, replay } from './index.js';

// The original captured sources are optional local data, never replaced with synthetic prices.
const filename = resolve('data/research-original.json');
describe.skipIf(!existsSync(filename))('auditable original-source research regression', () => {
  let dataset: MarketDataset;
  beforeAll(() => { dataset = importDatasetJson(readFileSync(filename, 'utf8')); });

  it('retains the original 6981 sessions and 333 flows with historical ATH', () => {
    expect(dataset.synthetic).toBe(false);
    expect(dataset.rows).toHaveLength(6981);
    expect(dataset.rows[0]!.session).toBe('1999-03-10');
    expect(dataset.rows.at(-1)!.session).toBe('2026-12-08');
    expect(dataset.sources.every(source => source.rawBody && source.sha256)).toBe(true);
    const result = replay(dataset.rows, {
      strategy: 'V3_SIMPLE_75', execution: EXECUTION_MODELS.IDEAL, config: DEFAULT_CONFIG,
      warmup: 'RESEARCH_PERMISSIVE', initialState: { ...initialState(), athUsd: dataset.initialAthUsd },
    });
    expect(result.sessions).toBe(6981);
    expect(result.contributionCount).toBe(333);
    expect(result.metrics.contributedCents).toBe(5495000);
    const audit = auditReferences(result);
    expect(audit.comparable).toBe(true);
    const terminal = audit.checks.find(check => check.name === 'finalEquityCents')!;
    expect(terminal.expected).toBe(55252100);
    expect(terminal.actual).toBe(result.metrics.finalEquityCents);
    expect(terminal.difference).toBe(result.metrics.finalEquityCents - 55252100);
    // Do not suppress legitimate source/convention differences or tune parameters to match.
    expect(terminal.status).toBe(Math.abs(terminal.difference!) <= 100 ? 'MATCH' : 'DISCREPANCY');
  });

  it.each(['V3_SIMPLE_75', 'V3_SMART'] as const)('reports actual four-session friction discrepancies for %s', strategy => {
    const result = replay(dataset.rows, {
      strategy, execution: EXECUTION_MODELS.TRANSIT_4, config: DEFAULT_CONFIG,
      warmup: 'RESEARCH_PERMISSIVE', initialState: { ...initialState(), athUsd: dataset.initialAthUsd },
    });
    expect(result.totalCostsCents).toBeGreaterThan(0);
    const terminal = auditReferences(result).checks.find(check => check.name === 'finalEquityCents')!;
    const expected = strategy === 'V3_SIMPLE_75' ? 45117900 : 45532500;
    expect(terminal.expected).toBe(expected);
    expect(terminal.difference).toBe(result.metrics.finalEquityCents - expected);
  });
});
