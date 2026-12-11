import { describe, expect, it } from 'vitest';
import { isNyseSession } from '@stable-funds/infrastructure/market';
import { createSyntheticMarketRows, SYNTHETIC_DATA_NOTICE, SYNTHETIC_SOURCE } from './index.js';

describe('labeled synthetic development history', () => {
  it('is deterministic with enough warmup, a severe crash and a new high recovery', () => {
    const rows = createSyntheticMarketRows();
    expect(rows).toEqual(createSyntheticMarketRows());
    expect(rows.length).toBeGreaterThan(300);
    expect(rows.every(row => row.synthetic && row.complete && row.source === SYNTHETIC_SOURCE && isNyseSession(row.session))).toBe(true);
    const peak = Math.max(...rows.slice(0, 270).map(row => row.ndxCloseUsd));
    const trough = Math.min(...rows.slice(270, 350).map(row => row.ndxCloseUsd));
    expect(trough / peak - 1).toBeLessThan(-0.35);
    expect(rows.at(-1)!.ndxCloseUsd).toBeGreaterThan(peak);
    expect(SYNTHETIC_DATA_NOTICE).toContain('not historical market data');
  });

  it('offers constant prices for flow-neutral accounting without disguising them as market observations', () => {
    const rows = createSyntheticMarketRows({ flat: true, sessions: 350 });
    expect(rows.every(row => row.worldEur === 100 && row.sp500Eur === 100 && row.nasdaqEur === 100 && row.ndxCloseUsd === 100 && row.synthetic)).toBe(true);
    expect(rows[0]!.sourceRevision).toContain('flat');
  });

  it('rejects invalid counts and dates', () => {
    expect(() => createSyntheticMarketRows({ sessions: 0 })).toThrow();
    expect(() => createSyntheticMarketRows({ sessions: 1.5 })).toThrow();
    expect(() => createSyntheticMarketRows({ start: '2024-02-31' })).toThrow();
  });
});
