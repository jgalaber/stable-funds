import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createSyntheticMarketRows } from '@stable-funds/fixtures';
import { CALENDAR_REVISION, exportDatasetCsv, type MarketDataset } from '@stable-funds/infrastructure/market';
import type { LocalBackup } from '@stable-funds/contracts/local';
import { BrowserWorkspace } from './browser.js';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function dataset(sessions = 75): MarketDataset {
  const rows = createSyntheticMarketRows({ sessions, flat: true });
  const asOf = `${rows.at(-1)!.session}T23:59:59Z`;
  return { schemaVersion: 1, createdAt: asOf, asOf, calendarRevision: CALENDAR_REVISION, synthetic: true, fxMethod: 'MSCI_WORLD_PRICE_EUR_DIV_USD', reconstruction: 'NONE', initialAthUsd: 0, sources: [], observations: [], rows, warnings: ['SYNTHETIC test data only'] };
}
function contents(workspace: BrowserWorkspace): Omit<LocalBackup, 'exportedAt'> {
  const { exportedAt, ...inputs } = JSON.parse(workspace.exportJson()) as LocalBackup;
  return inputs;
}
async function personal(workspace: BrowserWorkspace): Promise<void> {
  await workspace.mutate(service => {
    service.createPortfolio({ id: 'manual', name: '=private,"book"', mode: 'MANUAL', synthetic: true, startSession: '2018-01-02' });
    service.recordLedgerEvent('manual', { type: 'CONTRIBUTION', idempotencyKey: 'capital', effectiveAt: '2018-01-02', amountCents: 500000 });
    const request = service.recordLedgerEvent('manual', { type: 'TRANSFER_REQUESTED', idempotencyKey: 'request', effectiveAt: '2018-01-02', amountCents: 24000, from: 'CASH', to: 'WORLD' });
    service.recordLedgerEvent('manual', { type: 'TRANSFER_CONFIRMED', idempotencyKey: 'confirmed', effectiveAt: '2018-01-02', amountCents: 24000, from: 'CASH', to: 'WORLD', relatedEvent: request.id, isin: 'IE00B4L5Y983', units: '2.500000000000000001' });
  });
}

describe('durable browser workspace', () => {
  it('survives reopening, preserves exact facts/configurations/market and rebuilds PAPER without duplicating derived inputs', async () => {
    const workspace = await BrowserWorkspace.open();
    await workspace.importMarket(JSON.stringify(dataset()));
    expect(workspace.marketLastUpdatedAt()).toBe(dataset().asOf);
    await personal(workspace);
    await workspace.mutate(service => {
      service.createPortfolio({ id: 'paper', name: 'Paper fixture', mode: 'PAPER', synthetic: true, startSession: '2018-01-02' });
      service.updateConfig('manual', { corePolicy: 'WORLD', monthlyContributionCents: 100000 });
    });
    const backup = contents(workspace), summary = workspace.service.summary('paper');
    expect(backup.ledger).toHaveLength(3);
    expect(backup.ledger.every(event => event.sourceRevision === 'MANUAL')).toBe(true);
    expect(backup.market.audits[0]!.payload).toMatchObject({ schemaVersion: 1, rows: dataset().rows });
    expect(summary.metrics).not.toBeNull();
    const reopened = await BrowserWorkspace.open();
    expect(contents(reopened)).toEqual(backup);
    expect(reopened.marketLastUpdatedAt()).toBe(dataset().asOf);
    expect(reopened.service.summary('paper')).toMatchObject({ equityCents: summary.equityCents, metrics: summary.metrics, state: summary.state, snapshot: summary.snapshot });
    expect(reopened.service.allocations('manual').positions).toEqual({ WORLD: 24000, SP500: 0, NASDAQ: 0, CASH: 476000 });
    await reopened.importJson(workspace.exportJson());
    expect(contents(reopened)).toEqual(backup);
    expect(reopened.service.summary('paper')).toMatchObject({ equityCents: summary.equityCents, metrics: summary.metrics, state: summary.state, snapshot: summary.snapshot });
    expect(reopened.service.ledgerEvents('manual').find(event => event.idempotencyKey === 'confirmed')!.units).toBe('2.500000000000000001');
    expect(reopened.exportCsv()).toContain(`"'=private,""book"""`);
  });

  it('does not expose mutations outside the durable boundary and serializes concurrent callbacks', async () => {
    const workspace = await BrowserWorkspace.open();
    expect(() => workspace.service.createPortfolio({ id: 'unsafe', name: 'Unsafe', mode: 'MANUAL' })).toThrow('BrowserWorkspace.mutate');
    await Promise.all(['first', 'second'].map(id => workspace.mutate(service => service.createPortfolio({ id, name: id, mode: 'MANUAL' }))));
    expect((await BrowserWorkspace.open()).service.listPortfolios().map(portfolio => portfolio.id)).toEqual(['first', 'second']);
    const previous = contents(workspace);
    await expect(workspace.mutate(service => { service.createPortfolio({ id: 'rollback', name: 'Rollback', mode: 'MANUAL' }); throw new Error('work failed'); })).rejects.toThrow('work failed');
    expect(contents(workspace)).toEqual(previous);
  });

  it('keeps memory and durable facts unchanged when an IndexedDB write aborts, and permits retry', async () => {
    const workspace = await BrowserWorkspace.open(); await personal(workspace);
    const previous = contents(workspace);
    const put = IDBObjectStore.prototype.put;
    const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = put.apply(this, args);
      if (this.name === 'personal') request.onsuccess = () => this.transaction.abort();
      return request;
    });
    await expect(workspace.mutate(service => service.recordLedgerEvent('manual', { type: 'CONTRIBUTION', idempotencyKey: 'aborted', effectiveAt: '2018-01-03', amountCents: 10000 }))).rejects.toThrow();
    expect(contents(workspace)).toEqual(previous);
    expect(contents(await BrowserWorkspace.open())).toEqual(previous);
    await expect(workspace.importJson(JSON.stringify({ ...previous, exportedAt: new Date().toISOString(), portfolios: [] }))).rejects.toThrow();
    expect(contents(workspace)).toEqual(previous);
    failure.mockRestore();
    await workspace.mutate(service => service.recordLedgerEvent('manual', { type: 'CONTRIBUTION', idempotencyKey: 'retry', effectiveAt: '2018-01-03', amountCents: 10000 }));
    expect((await BrowserWorkspace.open()).service.summary('manual').contributedCents).toBe(510000);
  });

  it('rejects a valid replacement on persistence failure without replacing any memory or durable inputs', async () => {
    const workspace = await BrowserWorkspace.open(); await personal(workspace);
    const previous = contents(workspace);
    const replacement = { ...previous, exportedAt: new Date().toISOString(), portfolios: [], configurations: [], ledger: [] };
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = put.apply(this, args); if (this.name === 'personal') request.onsuccess = () => this.transaction.abort(); return request;
    });
    await expect(workspace.importJson(JSON.stringify(replacement))).rejects.toThrow();
    expect(contents(workspace)).toEqual(previous);
    expect(contents(await BrowserWorkspace.open())).toEqual(previous);
  });

  it('detects a stale second tab without a lost update and requires an explicit reload', async () => {
    const first = await BrowserWorkspace.open(), second = await BrowserWorkspace.open();
    await first.mutate(service => service.createPortfolio({ id: 'first', name: 'First', mode: 'MANUAL' }));
    await expect(second.mutate(service => service.createPortfolio({ id: 'second', name: 'Second', mode: 'MANUAL' }))).rejects.toMatchObject({ code: 'WORKSPACE_CONFLICT' });
    expect(second.service.listPortfolios()).toEqual([]);
    expect((await BrowserWorkspace.open()).service.listPortfolios().map(portfolio => portfolio.id)).toEqual(['first']);
    await second.reload();
    await second.mutate(service => service.createPortfolio({ id: 'second', name: 'Second', mode: 'MANUAL' }));
    await first.reload();
    expect(first.service.listPortfolios().map(portfolio => portfolio.id)).toEqual(['first', 'second']);
  });

  it('does not rewrite the market store for personal movements', async () => {
    const workspace = await BrowserWorkspace.open(); await workspace.importMarket(JSON.stringify(dataset()));
    const put = IDBObjectStore.prototype.put, stores: string[] = [];
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) { stores.push(this.name); return put.apply(this, args); });
    await personal(workspace);
    expect(stores).toContain('personal'); expect(stores).toContain('meta'); expect(stores).not.toContain('market');
  });

  it('replaces revised market captures only when no portfolio history exists', async () => {
    const workspace = await BrowserWorkspace.open();
    await workspace.importMarket(JSON.stringify(dataset(2)));
    const replacement = dataset(3); replacement.rows[0]!.worldEur += 1;
    await workspace.importMarket(JSON.stringify(replacement));
    expect(contents(workspace).market.rows).toEqual(replacement.rows);
    expect(contents(workspace).market.audits).toHaveLength(1);
    await personal(workspace);
    const protectedMarket = contents(workspace);
    replacement.rows[0]!.worldEur += 1;
    await expect(workspace.importMarket(JSON.stringify(replacement))).rejects.toMatchObject({ code: 'ADJUSTMENT_REBASE_REQUIRED' });
    expect(contents(workspace)).toEqual(protectedMarket);
  });

  it('explicitly replaces overlapping prices and audits while preserving personal inputs and rebuilding derived state', async () => {
    const workspace = await BrowserWorkspace.open();
    await workspace.importMarket(JSON.stringify(dataset()));
    await personal(workspace);
    await workspace.mutate(service => service.createPortfolio({ id: 'paper', name: 'Paper fixture', mode: 'PAPER', synthetic: true, startSession: '2018-01-02' }));
    const before = contents(workspace), previousSummary = workspace.service.summary('paper');
    const replacement = dataset(); replacement.rows[0]!.worldEur += 1; replacement.rows.at(-1)!.ndxCloseUsd += 1;
    await workspace.replaceMarket(JSON.stringify(replacement));
    const after = contents(workspace);
    expect(after.portfolios).toEqual(before.portfolios);
    expect(after.configurations).toEqual(before.configurations);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.market.rows).toEqual(replacement.rows);
    expect(after.market.audits).toHaveLength(1);
    expect(after.market.audits[0]!.payload).toEqual(replacement);
    expect(after.market.audits[0]!.id).not.toBe(before.market.audits[0]!.id);
    const summary = workspace.service.summary('paper');
    expect(summary).not.toEqual(previousSummary);
    expect(summary.snapshot?.ndxCloseUsd).toBe(replacement.rows.at(-1)!.ndxCloseUsd);
    const reopened = await BrowserWorkspace.open();
    expect(contents(reopened)).toEqual(after);
    const reopenedSummary = reopened.service.summary('paper');
    expect({ ...reopenedSummary, dataStatus: { ...reopenedSummary.dataStatus, lastJob: null } }).toEqual({ ...summary, dataStatus: { ...summary.dataStatus, lastJob: null } });
  });

  it('rejects invalid, research-only or synthetic-mismatched replacements without changing durable inputs', async () => {
    const workspace = await BrowserWorkspace.open();
    await workspace.importMarket(JSON.stringify(dataset()));
    await personal(workspace);
    await workspace.mutate(service => service.createPortfolio({ id: 'real', name: 'Real fixture', mode: 'PAPER', synthetic: false, startSession: '2018-01-02' }));
    const before = contents(workspace);
    const invalid = dataset(3); invalid.rows = [];
    await expect(workspace.replaceMarket(JSON.stringify(invalid))).rejects.toThrow();
    await expect(workspace.replaceMarket(JSON.stringify({ schemaVersion: 'V3_N15_RESEARCH_V1', rows: dataset(3).rows }))).rejects.toMatchObject({ code: 'RESEARCH_ONLY_DATA' });
    const mismatched = dataset(3); mismatched.rows[0]!.worldEur += 1;
    await expect(workspace.replaceMarket(JSON.stringify(mismatched))).rejects.toMatchObject({ code: 'MIXED_DATA' });
    expect(contents(workspace)).toEqual(before);
    expect(contents(await BrowserWorkspace.open())).toEqual(before);
  });

  it('rolls back an explicit market replacement when persistence fails', async () => {
    const workspace = await BrowserWorkspace.open();
    await workspace.importMarket(JSON.stringify(dataset()));
    await personal(workspace);
    const before = contents(workspace), replacement = dataset(76);
    replacement.rows[0]!.worldEur += 1;
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = put.apply(this, args); if (this.name === 'market') request.onsuccess = () => this.transaction.abort(); return request;
    });
    await expect(workspace.replaceMarket(JSON.stringify(replacement))).rejects.toThrow();
    expect(contents(workspace)).toEqual(before);
    expect(contents(await BrowserWorkspace.open())).toEqual(before);
  });

  it('accepts standard provenance CSV, keeps matching overlap and rejects a rebased or frozen N15 market atomically', async () => {
    const workspace = await BrowserWorkspace.open(); await personal(workspace);
    await workspace.importMarket(exportDatasetCsv(dataset(2)));
    const before = contents(workspace);
    const next = dataset(3); next.rows = next.rows.slice(1).map(row => ({ ...row, sourceRevision: 'same-prices-new-fetch' }));
    await workspace.importMarket(JSON.stringify(next));
    expect(contents(workspace).market.rows[1]!.sourceRevision).toBe(before.market.rows[1]!.sourceRevision);
    expect(contents(workspace).ledger).toEqual(before.ledger);
    const stable = contents(workspace), rebased = dataset(4); rebased.rows[0]!.worldEur += 1;
    await expect(workspace.importMarket(JSON.stringify(rebased))).rejects.toMatchObject({ code: 'ADJUSTMENT_REBASE_REQUIRED' });
    await expect(workspace.importMarket(JSON.stringify({ schemaVersion: 'V3_N15_RESEARCH_V1', rows: next.rows }))).rejects.toMatchObject({ code: 'RESEARCH_ONLY_DATA' });
    expect(contents(workspace)).toEqual(stable);
  });

  it('rejects unknown or financially incoherent JSON before committing anything', async () => {
    const workspace = await BrowserWorkspace.open(); await personal(workspace);
    const before = contents(workspace);
    const invalid: ((value: LocalBackup) => void)[] = [
      value => { value.version = 2 as 1; },
      value => { value.portfolios[0]!.config.monthlyContributionCents = 1.5; },
      value => { value.portfolios[0]!.config.balancedVolatilityTrigger = 0.21 as 0.2; },
      value => { value.portfolios.push(value.portfolios[0]!); },
      value => { value.configurations[0]!.portfolioId = 'missing'; },
      value => { value.ledger[0]!.amountCents = -1; },
      value => { value.ledger[0]!.effectiveAt = '2018-02-30'; },
      value => { value.ledger[0]!.id = value.ledger[1]!.id; },
      value => { value.ledger[1]!.idempotencyKey = value.ledger[0]!.idempotencyKey; },
      value => { value.ledger[2]!.relatedEvent = 'missing'; },
      value => { value.ledger[2]!.amountCents = 500001; },
      value => { value.ledger[2]!.configHash = 'unknown'; },
      value => { value.ledger[2]!.portfolioId = 'missing'; },
      value => { Object.assign(value.portfolios[0]!, { ownerUserId: 'legacy' }); },
      value => { value.market.audits.push({ id: 'credential', createdAt: value.exportedAt, payload: { passwordHash: 'secret' }, warnings: [], restrictedSessions: [] }); },
    ];
    for (const corrupt of invalid) {
      const value = JSON.parse(workspace.exportJson()) as LocalBackup; corrupt(value);
      await expect(workspace.importJson(JSON.stringify(value))).rejects.toThrow();
      expect(contents(workspace)).toEqual(before);
    }
    await expect(workspace.importJson('{')).rejects.toThrow();
    expect(contents(await BrowserWorkspace.open())).toEqual(before);
  });

  it('surfaces an unavailable IndexedDB instead of silently falling back to memory', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await expect(BrowserWorkspace.open()).rejects.toThrow('IndexedDB');
  });
});
