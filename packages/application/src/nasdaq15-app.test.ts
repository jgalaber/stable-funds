import { describe, expect, it } from 'vitest';
import { PortfolioService } from '@stable-funds/application';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { createSyntheticMarketRows } from '@stable-funds/fixtures';

// Synthetic provider-response fixture: integration only, never real quotations.
describe('N15 portfolio application', () => {
  it('creates the frozen engine with configurable DCA and the 85/15 initial allocation', () => {
    const rows = createSyntheticMarketRows({ sessions: 330 }).map(row => ({ ...row, synthetic: false, source: 'SYNTHETIC_N15_APP_ONLY' }));
    const session = rows[255]!.session;
    const repository = new LocalRepository();
    const service = new PortfolioService(repository, { now: () => new Date(`${session}T23:59:59Z`) });
    service.importRows(rows.slice(0, 256));
    const portfolio = service.createPortfolio({ id: 'n15', name: 'N15 test', mode: 'PAPER', startSession: session, strategy: 'V3_N15' });
    expect(portfolio.config).toMatchObject({ strategyId: 'V3_N15_DCA100', strategyVersion: '2.0', contributionRiskCapBps: 10000, monthlyContributionCents: 40000, nasdaqFloorBps: 1500 });
    expect(service.runDaily('n15')).toEqual({ processed: 1, lastSession: session });
    expect(repository.latestSnapshot('n15')!.state.lastTarget).toEqual({ WORLD: 0, SP500: 8500, NASDAQ: 1500, CASH: 0 });
    expect(service.guidance('n15').amountCents).toBe(40000);
    expect(service.guidance('n15').allocation).toEqual({ WORLD: 0, SP500: 34000, NASDAQ: 6000, CASH: 0 });
  });
  it('rejects a fixed core instead of hiding an invalid strategy change', () => {
    const repository = new LocalRepository();
    const service = new PortfolioService(repository);
    expect(() => service.createPortfolio({ id: 'invalid-n15', name: 'Invalid N15', mode: 'MANUAL', strategy: 'V3_N15', corePolicy: 'WORLD' }))
      .toThrow('V3_N15 requires the automatic momentum core');
    expect(repository.listPortfolios()).toEqual([]);
  });
});
