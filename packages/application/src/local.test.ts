import { describe, expect, it } from 'vitest';
import type { LocalBackup } from '@stable-funds/contracts/local';
import { NASDAQ15_CONFIG, sha256 } from '@stable-funds/domain';
import { configHash } from '@stable-funds/backtest';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { createDataset, crosscheckNdx, parseFred, parseMsci, parseYahoo, type DatasetSource, type MarketDataset } from '@stable-funds/infrastructure/market';
import { PortfolioService } from './index.js';
import { restoreLocalBackup, validateLocalBackup, validateOperationalDataset } from './local.js';

// Invented original provider responses exercise the real provenance parser, never live quotations.
function capturedDataset(): MarketDataset {
  const fetchedAt = '2018-01-03T23:59:59Z', sources: DatasetSource[] = [];
  const capture = (provider: DatasetSource['provider'], rawBody: string): DatasetSource => {
    const hash = sha256(rawBody);
    const source: DatasetSource = { provider, url: `https://example.test/${provider}/${sources.length}`, fetchedAt, sha256: hash, revision: `${provider}:${hash}`, contentType: 'application/json', bytes: new TextEncoder().encode(rawBody).byteLength, attempts: [], rawBody };
    sources.push(source); return source;
  };
  const yahoo = (symbol: '^NDX' | 'SPY' | 'QQQ', value: number) => {
    const raw = JSON.stringify({ chart: { result: [{ meta: { currency: 'USD', symbol }, timestamp: [Date.parse('2018-01-02T14:30:00Z') / 1000], indicators: { quote: [{ close: [value] }], adjclose: [{ adjclose: [value] }] } }] } });
    const provenance = capture('YAHOO', raw);
    return parseYahoo({ body: raw, provenance }, symbol, fetchedAt).observations;
  };
  const msci = (currency: 'EUR' | 'USD', variant: 'NETR' | 'STRD', value: number) => {
    const raw = JSON.stringify({ msci_index_code: '990100', index_variant_type: variant, ISO_currency_symbol: currency, indexes: { INDEX_LEVELS: [{ calc_date: '20180102', level_eod: value }] } });
    const provenance = capture('MSCI', raw);
    return parseMsci({ body: raw, provenance }, currency, variant, fetchedAt).observations;
  };
  const ndx = yahoo('^NDX', 6500), spy = yahoo('SPY', 200), qqq = yahoo('QQQ', 150);
  const net = msci('EUR', 'NETR', 100), eur = msci('EUR', 'STRD', 90), usd = msci('USD', 'STRD', 100);
  const raw = 'observation_date,NASDAQ100\n2018-01-02,6499\n', provenance = capture('FRED', raw);
  const fred = parseFred({ body: raw, provenance }, fetchedAt).observations;
  const dataset = createDataset([...ndx, ...spy, ...qqq, ...net, ...eur, ...usd], sources, { asOf: fetchedAt }, fetchedAt);
  dataset.ndxCrosscheck = crosscheckNdx(ndx, fred);
  return dataset;
}
function capturedBackup(): LocalBackup {
  const dataset = capturedDataset(), { restrictedSessions } = validateOperationalDataset(dataset);
  const repository = new LocalRepository();
  const service = new PortfolioService(repository);
  service.createPortfolio({ id: 'real', name: 'Provider response test only', mode: 'MANUAL', startSession: dataset.rows[0]!.session });
  service.importRows(dataset.rows, { id: sha256(JSON.stringify(dataset)), createdAt: dataset.createdAt, payload: dataset, warnings: dataset.warnings, restrictedSessions, coveredSessions: dataset.rows.map(row => row.session), firstSession: dataset.rows[0]!.session, initialAthUsd: dataset.initialAthUsd });
  return JSON.parse(JSON.stringify(repository.exportBackup())) as LocalBackup;
}

describe('complete local JSON trust boundary', () => {
  it('migrates only current N15 policy and preserves manual facts and pending transfers', () => {
    const repository = new LocalRepository(), service = new PortfolioService(repository);
    service.createPortfolio({ id: 'n15', name: 'N15', mode: 'MANUAL', strategy: 'V3_N15' });
    const before = repository.exportBackup();
    const config = { ...NASDAQ15_CONFIG, initialCapitalCents: before.portfolios[0]!.config.initialCapitalCents, monthlyContributionCents: before.portfolios[0]!.config.monthlyContributionCents };
    const legacyHash = configHash(config);

    service.recordLedgerEvent('n15', { idempotencyKey: 'contribution', type: 'CONTRIBUTION', effectiveAt: '2018-01-02', amountCents: 50000 });
    service.recordLedgerEvent('n15', { idempotencyKey: 'pending', type: 'TRANSFER_REQUESTED', effectiveAt: '2018-01-03', amountCents: 10000, from: 'WORLD', to: 'NASDAQ' });
    const pending = repository.ledger('n15').find(event => event.idempotencyKey === 'pending')!;
    const old = JSON.parse(JSON.stringify(repository.exportBackup())) as LocalBackup;
    old.portfolios[0]!.config = config; old.portfolios[0]!.configHash = legacyHash;
    old.configurations[0]!.revisions[0]!.config = config; old.configurations[0]!.revisions[0]!.configHash = legacyHash;
    old.ledger.forEach(event => { event.configHash = legacyHash; });
    const restored = restoreLocalBackup(old);
    expect(restored.getPortfolio('n15')?.config.strategyId).toBe('V3_N15_DCA100');
    expect(restored.ledger('n15')).toEqual(old.ledger);
    expect(restored.getPortfolio('n15')?.config.initialCapitalCents).toBe(config.initialCapitalCents);
    expect(pending.status).toBe('PENDING');
    expect(restored.configurations('n15')).toHaveLength(1);
    expect(restored.marketInputs()).toEqual(old.market);
  });


  it('accepts a complete original capture while keeping unreconciled production data unavailable', () => {
    const backup = capturedBackup();
    expect(validateLocalBackup(backup)).toEqual(backup);
    const repository = restoreLocalBackup(backup), service = new PortfolioService(repository);
    expect(repository.snapshots('real')).toEqual([]);
    expect(service.guidance('real').kind).toBe('DATA_UNAVAILABLE');
    expect(repository.datasetAudits()[0]!.restrictedSessions).toEqual(['2018-01-02']);
  });
  it('rejects unaudited real rows, stripped raw payloads, modified prices and removed restrictions', () => {
    const mutations: ((backup: LocalBackup) => void)[] = [
      backup => { backup.market.audits = []; },
      backup => { backup.market.audits[0]!.payload = null; },
      backup => { backup.market.rows[0]!.worldEur += 1; },
      backup => { backup.market.audits[0]!.restrictedSessions = []; },
      backup => { (backup.market.audits[0]!.payload as MarketDataset).ndxCrosscheck!.discrepancies = []; },
      backup => { const dataset = backup.market.audits[0]!.payload as MarketDataset; delete dataset.ndxCrosscheck; backup.market.audits[0]!.id = sha256(JSON.stringify(dataset)); backup.market.audits[0]!.restrictedSessions = []; },
      backup => { (backup.market.audits[0]!.payload as MarketDataset).sources[0]!.rawBody += 'tampered'; },
      backup => { backup.market.rows[0]!.monthlyFlowCents = 40000; },
      backup => { backup.market.audits[0]!.payload = { schemaVersion: 'V3_N15_RESEARCH_V1', rows: backup.market.rows }; },
    ];
    for (const mutate of mutations) { const backup = capturedBackup(); mutate(backup); expect(() => validateLocalBackup(backup)).toThrow(); }
  });
  it('rejects a backdated fact that would create a negative intermediate balance even if a later valuation hides it', () => {
    const repository = new LocalRepository(), service = new PortfolioService(repository);
    service.createPortfolio({ id: 'manual', name: 'Chronological balances', mode: 'MANUAL' });
    service.recordLedgerEvent('manual', { type: 'CONTRIBUTION', idempotencyKey: 'capital', effectiveAt: '2018-01-02', amountCents: 50000 });
    const request = service.recordLedgerEvent('manual', { type: 'TRANSFER_REQUESTED', idempotencyKey: 'request', effectiveAt: '2018-01-03', amountCents: 50000, from: 'CASH', to: 'WORLD' });
    service.recordLedgerEvent('manual', { type: 'TRANSFER_CONFIRMED', idempotencyKey: 'confirmed', effectiveAt: '2018-01-03', amountCents: 50000, from: 'CASH', to: 'WORLD', relatedEvent: request.id });
    service.recordLedgerEvent('manual', { type: 'VALUATION', idempotencyKey: 'later', effectiveAt: '2018-01-04', amountCents: 50000, asset: 'CASH' });
    const before = repository.exportBackup();
    expect(() => service.recordLedgerEvent('manual', { type: 'VALUATION', idempotencyKey: 'backdated', effectiveAt: '2018-01-02', amountCents: 0, asset: 'CASH' })).toThrow('negative balance');
    expect(repository.personalInputs()).toEqual({ portfolios: before.portfolios, configurations: before.configurations, ledger: before.ledger });
  });
});
