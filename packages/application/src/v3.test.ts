import { describe, expect, it } from 'vitest';
import { configHash } from '@stable-funds/backtest';
import { DEFAULT_GLOBAL_CONFIG } from '@stable-funds/global';
import { createSyntheticMarketRows } from '@stable-funds/fixtures';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { PortfolioService } from './index.js';

function market() {
  const rows = createSyntheticMarketRows({ sessions: 330 }).map(row => ({ ...row, synthetic: false, source: 'SYNTHETIC_GLOBAL_ADAPTER_ONLY' }));
  const repository = new LocalRepository();
  const now = () => new Date(`${rows.at(-1)!.session}T23:59:59Z`);
  const service = new PortfolioService(repository, { now });
  service.importRows(rows);
  return { rows, repository, service, now };
}

describe('PortfolioService.evaluateV3', () => {
  it('returns explicit unavailable data without fabricating a target or dates', () => {
    const service = new PortfolioService(new LocalRepository(), { now: () => new Date('2026-12-11T12:00:00Z') });
    expect(service.evaluateV3(DEFAULT_GLOBAL_CONFIG.v3)).toEqual({
      asOf: null, target: null, signal: null, executionNotBefore: null, nextContributionSession: null, dataStatus: 'UNAVAILABLE', signalDetail: null,
    });
  });

  it('reuses the frozen computation and market calendar without legacy portfolio history', () => {
    const { rows, repository, service } = market();
    const evaluation = service.evaluateV3(DEFAULT_GLOBAL_CONFIG.v3);
    const session = rows.at(-1)!.session;
    expect(evaluation.asOf).toBe(session);
    expect(evaluation.dataStatus).toBe('CURRENT');
    expect(evaluation.target).not.toBeNull();
    expect(Object.values(evaluation.target!).reduce((sum, weight) => sum + weight, 0)).toBe(10000);
    expect(evaluation.signal).toMatchObject({ target: evaluation.target, configHash: configHash(DEFAULT_GLOBAL_CONFIG.v3) });
    expect(evaluation.signalDetail).toMatchObject({ session: evaluation.signal!.session, target: evaluation.target!, configHash: configHash(DEFAULT_GLOBAL_CONFIG.v3), strategyId: 'V9_CONGELADA_2026-12-13', selectedCore: 'WORLD' });
    expect(evaluation.signal!.session <= session).toBe(true);
    expect(evaluation.signal!.id).toContain('GLOBAL_PORTFOLIO_V1');
    expect(evaluation.executionNotBefore).toBe(repository.nextSession(evaluation.signal!.session));
    expect(evaluation.nextContributionSession).toBe(repository.nextContributionSession(session));
  });

  it('marks an existing evaluation stale using the shared market status', () => {
    const { rows, repository } = market();
    const later = new Date(`${rows.at(-1)!.session}T00:00:00Z`);
    later.setUTCDate(later.getUTCDate() + 45);
    const stale = new PortfolioService(repository, { now: () => later });
    expect(stale.evaluateV3(DEFAULT_GLOBAL_CONFIG.v3).dataStatus).toBe('STALE');
  });
});

describe('V9 rolling high', () => {
  it('expires the high precisely on the 757th close and resets the stage on the new rolling high', () => {
    const rows = createSyntheticMarketRows({ sessions: 757, flat: true }).map((row, i) => ({
      ...row, synthetic: false, ndxCloseUsd: i === 0 ? 100 : 75,
    }));
    const repo = new LocalRepository();
    const service = new PortfolioService(repo, { now: () => new Date(rows.at(-1)!.session + 'T23:59:59Z') });
    service.importRows(rows.slice(0, 756));
    expect(service.evaluateV3(DEFAULT_GLOBAL_CONFIG.v3).signalDetail).toMatchObject({ ndxDrawdown: .25, correctionStage: 3 });
    service.importRows(rows);
    expect(service.evaluateV3(DEFAULT_GLOBAL_CONFIG.v3).signalDetail).toMatchObject({ ndxDrawdown: 0, correctionStage: 0 });
  });
});
