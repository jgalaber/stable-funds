import { describe, expect, it } from 'vitest';
import { PortfolioService } from '@stable-funds/application';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { restoreLocalBackup } from './local.js';
import { createSyntheticMarketRows } from '@stable-funds/fixtures';
import type { LedgerRecord, StoredRun } from '@stable-funds/contracts/repository';
function setup(Repository = LocalRepository) {
  const repository = new Repository();
  const service = new PortfolioService(repository,{now:() => new Date('2026-12-09T23:59:59Z')});
  return {repository,service};
}
function demo(service: PortfolioService, sessions = 95) {
  const rows = createSyntheticMarketRows({sessions,flat:true});
  service.createPortfolio({id:'demo',name:'Explicit synthetic fixture',mode:'PAPER',synthetic:true,startSession:rows[0]!.session});
  service.importRows(rows);
  return rows;
}
describe('Local portfolio lifecycle',() => {
  it('initializes without fabricated equity or returns and validates integer cents',() => {
    const {service} = setup();
    const portfolio = service.createPortfolio({id:'paper',name:'Paper',mode:'PAPER',monthlyContributionCents:100000});
    expect(portfolio.startSession).toBe('2026-12-08');
    expect(service.summary('paper')).toMatchObject({equityCents:null,metrics:null,state:null,dataStatus:{status:'UNAVAILABLE'}});
    expect(service.contributionPreview('paper')).toMatchObject({available:false,allocation:null,amountCents:100000});
    expect(() => service.updateConfig('paper',{monthlyContributionCents:150.5})).toThrow('integer cents');
    expect(() => service.runDaily('paper')).toThrow('No complete market data');
  });
  it('refuses stale production inputs without committing state or flows',() => {
    const {service,repository} = setup();
    // Deliberately non-demo input exercises production rejection, never live-price fallback.
    const rows = createSyntheticMarketRows({sessions:3,flat:true}).map(row => ({
      ...row,synthetic:false,source:'SYNTHETIC_PRODUCTION_REJECTION_FIXTURE',
    }));
    service.createPortfolio({id:'stale',name:'Stale-input rejection fixture',mode:'PAPER',startSession:rows[0]!.session});
    service.importRows(rows);
    expect(() => service.runDaily('stale')).toThrow('latest complete common market session');
    expect(repository.snapshots('stale')).toEqual([]);
    expect(repository.ledger('stale')).toEqual([]);
    expect(repository.lastJob()).toMatchObject({status:'FAILED'});
  });
  it('accepts a reconciled revision without erasing its earlier restriction audit',() => {
    const {repository} = setup();
    // Explicit provider-response fixture exercises the production gate, not real quotations.
    const rows = createSyntheticMarketRows({sessions:300,flat:true}).map(row => ({
      ...row,synthetic:false,source:'SYNTHETIC_PROVENANCE_RECOVERY_FIXTURE',
    }));
    const session = rows.at(-1)!.session, now = `${session}T23:59:59Z`;
    const service = new PortfolioService(repository,{now:() => new Date(now)});
    service.createPortfolio({id:'reconciled',name:'Source recovery fixture',mode:'PAPER',startSession:session});
    const audit = {id:'z-unresolved',createdAt:now,payload:{fixture:true},warnings:['Unresolved source disagreement'],restrictedSessions:[session]};
    service.importRows(rows,audit);
    expect(() => service.runDaily('reconciled')).toThrow('unreconciled NDX');
    expect(repository.snapshots('reconciled')).toEqual([]);
    // Same prices can become reconciled when the secondary source is corrected.
    service.importRows(rows,{...audit,id:'a-reconciled',warnings:[],restrictedSessions:[]});
    expect(service.runDaily('reconciled')).toEqual({processed:1,lastSession:session});
    expect(service.summary('reconciled').equityCents).toBe(500000);
    expect(service.marketStatus()).toMatchObject({status:'CURRENT',errors:[],warnings:['Unresolved source disagreement']});
    expect(repository.datasetAudits().map(item => item.id)).toEqual(['z-unresolved','a-reconciled']);
  });
  it('persists shared simulation state, monthly uniqueness and restart idempotence',() => {
    const {repository,service} = setup(); demo(service);
    expect(service.runDaily('demo').processed).toBe(95);
    const snapshots = repository.snapshots('demo'), ledger = repository.ledger('demo');
    expect(snapshots.at(-1)!.simulationState).toHaveProperty('units.WORLD');
    const simulationState = snapshots.at(-1)!.simulationState;
    expect(simulationState && typeof simulationState === 'object' && 'units' in simulationState && simulationState.units && typeof simulationState.units === 'object' && 'WORLD' in simulationState.units && typeof simulationState.units.WORLD === 'string').toBe(true);
    const contributions = ledger.filter(event => event.type === 'CONTRIBUTION');
    expect(contributions[0]!.amountCents).toBe(500000);
    expect(new Set(contributions.map(event => event.idempotencyKey)).size).toBe(contributions.length);
    expect(service.summary('demo').equityCents).toBe(contributions.reduce((sum,event) => sum+event.amountCents,0));
    const reopened = restoreLocalBackup(repository.exportBackup());
    const restarted = new PortfolioService(reopened);
    expect(restarted.runDaily('demo').processed).toBe(0);
    expect(reopened.snapshots('demo')).toEqual(snapshots);
    expect(reopened.ledger('demo')).toEqual(ledger);
  });
  it('rolls back state, NAV and ledger together and records failure separately',() => {
    class InterruptedRepository extends LocalRepository {
      override commitRun(id: string, run: StoredRun, replace: boolean): void { super.commitRun(id,run,replace); throw new Error('injected interruption before commit'); }
    }
    const {service,repository} = setup(InterruptedRepository); demo(service);
    expect(() => service.runDaily('demo')).toThrow('injected interruption');
    expect(repository.snapshots('demo')).toEqual([]);
    expect(repository.ledger('demo')).toEqual([]);
  });

  it('keeps manual event configuration hashes when settings change twice before market advances', () => {
    const now = () => new Date('2026-12-09T23:59:59Z');
    const repository = new LocalRepository();
    const service = new PortfolioService(repository, { now });
    service.createPortfolio({ id: 'manual', name: 'Manual', mode: 'MANUAL', startSession: '2026-12-09' });
    const first = service.updateConfig('manual', { monthlyContributionCents: 100000 });
    service.recordLedgerEvent('manual', { type: 'CONTRIBUTION', idempotencyKey: 'same-day-contribution', effectiveAt: '2026-12-09', amountCents: 10000, asset: 'WORLD' });
    const second = service.updateConfig('manual', { monthlyContributionCents: 110000 });
    const revisions = repository.configurations('manual');
    expect(revisions.at(-2)?.configHash).toBe(first.configHash);
    expect(revisions.at(-1)?.configHash).toBe(second.configHash);
    expect(revisions.at(-2)!.effectiveSession < revisions.at(-1)!.effectiveSession).toBe(true);
    expect(restoreLocalBackup(repository.exportBackup()).ledger('manual')).toHaveLength(1);
  });
  it('versions 150 to 1000 EUR prospectively and preserves historical cash flows on replay',() => {
    const {service,repository} = setup(); demo(service,35); service.runDaily('demo');
    const old = repository.snapshots('demo'), oldHash = service.listPortfolios()[0]!.configHash;
    expect(service.updateConfig('demo',{monthlyContributionCents:100000}).configHash).not.toBe(oldHash);
    service.importRows(createSyntheticMarketRows({sessions:100,flat:true}));
    service.runDaily('demo');
    expect(repository.snapshots('demo').slice(0,old.length)).toEqual(old);
    const contributions = repository.ledger('demo').filter(event => event.idempotencyKey.startsWith('monthly:'));
    expect(contributions.some(event => event.amountCents === 15000)).toBe(true);
    expect(contributions.some(event => event.amountCents === 100000)).toBe(true);
    const history = repository.ledger('demo');
    service.replay('demo');
    expect(repository.ledger('demo')).toEqual(history);
  });
  it('rejects historical price revisions until explicit replay',() => {
    const {service,repository} = setup(); const rows = demo(service); service.runDaily('demo');
    const before = repository.snapshots('demo');
    service.importRows(rows.map((row,index) => index === 10 ? {...row,worldEur:101,sourceRevision:'synthetic-correction-v2'} : row));
    expect(() => service.runDaily('demo')).toThrow('explicit replay');
    expect(repository.snapshots('demo')).toEqual(before);
    service.replay('demo');
    expect(repository.snapshots('demo')).not.toEqual(before);
  });
  it('provider failure changes jobs only and leaves a recoverable consistent JSON backup',() => {
    const {service,repository} = setup(); demo(service); service.runDaily('demo');
    const before = repository.snapshots('demo'), ledger = repository.ledger('demo');
    service.recordJobFailure('provider-outage','Upstream data unavailable');
    expect(repository.snapshots('demo')).toEqual(before);
    expect(repository.ledger('demo')).toEqual(ledger);
    const restored = restoreLocalBackup(repository.exportBackup());
    expect(restored.snapshots('demo')).toEqual(before);
    expect(new PortfolioService(restored).runDaily('demo').processed).toBe(0);
  });
  it('opens only at the explicit prospective date and first contributes in the following month',() => {
    const {service,repository} = setup(); const rows = createSyntheticMarketRows({sessions:100,flat:true});
    const startSession = rows[50]!.session;
    service.createPortfolio({id:'later',name:'Later opening',mode:'PAPER',synthetic:true,startSession});
    service.importRows(rows); service.runDaily('later');
    expect(repository.snapshots('later')[0]!.session).toBe(startSession);
    expect(repository.snapshots('later')[0]!.nav!.equityCents).toBe(500000);
    const contributions = repository.ledger('later').filter(event => event.type === 'CONTRIBUTION');
    expect(contributions[0]!.effectiveAt).toBe(startSession);
    expect(contributions[1]!.effectiveAt.slice(0,7) > startSession.slice(0,7)).toBe(true);
    expect(service.contributionPreview('later').nextSession).toMatch(/^2018-/);
  });
  it('keeps MANUAL confirmations separate, exact, idempotent and pending-blocked',() => {
    const {service,repository} = setup(); const rows = createSyntheticMarketRows({sessions:75,flat:true});
    service.createPortfolio({id:'manual',name:'Manual',mode:'MANUAL',synthetic:true,startSession:rows[0]!.session});
    const contribution = {idempotencyKey:'cash1',type:'CONTRIBUTION' as const,effectiveAt:'2018-01-02',amountCents:100000};
    expect(service.recordLedgerEvent('manual',contribution).duplicate).toBe(false);
    expect(service.recordLedgerEvent('manual',{...contribution}).duplicate).toBe(true);
    expect(() => service.recordLedgerEvent('manual',{...contribution,amountCents:100001})).toThrow('different payload');
    const request = service.recordLedgerEvent('manual',{idempotencyKey:'request1',type:'TRANSFER_REQUESTED',effectiveAt:'2018-01-02',amountCents:25000,from:'CASH'});
    service.importRows(rows); service.runDaily('manual');
    expect(service.transferPlans('manual').some(plan => plan.status === 'BLOCKED_PENDING')).toBe(true);
    expect(service.transferPlans('manual').filter(plan => !plan.superseded).every(plan => plan.target === null && plan.transfers.length === 0)).toBe(true);
    expect(repository.ledger('manual').filter(event => event.type === 'CONTRIBUTION')).toHaveLength(1);
    const confirmation = {idempotencyKey:'confirm1',type:'TRANSFER_CONFIRMED' as const,effectiveAt:'2018-01-03',amountCents:24000,from:'CASH' as const,to:'WORLD' as const,isin:'IE00B4L5Y983',units:'2.500000000000000001',relatedEvent:request.id};
    service.recordLedgerEvent('manual',confirmation);
    expect(repository.ledger('manual').find(event => event.idempotencyKey === 'confirm1')!.units).toBe('2.500000000000000001');
    expect(() => service.recordLedgerEvent('manual',{...confirmation,idempotencyKey:'duplicate-confirm'})).toThrow('already confirmed');
    expect(service.allocations('manual').positions).toEqual({WORLD:24000,SP500:0,NASDAQ:0,CASH:76000});
    expect(repository.ledger('manual').find(event => event.id === request.id)!.amountCents).toBe(25000);
    expect(service.ledgerEvents('manual').find(event => event.id === request.id)).toMatchObject({amountCents:25000,status:'CONFIRMED'});
    expect(service.ledgerEvents('manual').filter(event => event.type === 'TRANSFER_REQUESTED' && event.status === 'PENDING')).toEqual([]);
    expect(service.performance('manual')).toMatchObject({nav:[],metrics:null});
    service.replay('manual');
    expect(repository.ledger('manual').find(event => event.idempotencyKey === 'confirm1')!.status).toBe('CONFIRMED');
  });
  it('does not mix manual valuation dates and restores availability only at a common date',() => {
    const {service} = setup();
    const rows = createSyntheticMarketRows({sessions:3,flat:true});
    service.createPortfolio({id:'manual',name:'Dated balances',mode:'MANUAL',synthetic:true,startSession:rows[0]!.session});
    service.importRows(rows); service.runDaily('manual');
    service.recordLedgerEvent('manual',{idempotencyKey:'world-a',type:'VALUATION',asset:'WORLD',effectiveAt:rows[0]!.session,amountCents:10000});
    service.recordLedgerEvent('manual',{idempotencyKey:'ndx-b',type:'VALUATION',asset:'NASDAQ',effectiveAt:rows[1]!.session,amountCents:20000});
    expect(service.allocations('manual')).toMatchObject({positions:null,valuationAsOf:null});
    expect(service.transferPlans('manual').filter(plan => !plan.superseded).every(plan => plan.status === 'DATA_UNAVAILABLE')).toBe(true);
    expect(service.transferPlans('manual').filter(plan => !plan.superseded).every(plan => plan.current === null && plan.target === null && plan.transfers.length === 0)).toBe(true);
    service.recordLedgerEvent('manual',{idempotencyKey:'world-c',type:'VALUATION',asset:'WORLD',effectiveAt:rows[2]!.session,amountCents:10000});
    service.recordLedgerEvent('manual',{idempotencyKey:'ndx-c',type:'VALUATION',asset:'NASDAQ',effectiveAt:rows[2]!.session,amountCents:20000});
    expect(service.allocations('manual')).toMatchObject({positions:{WORLD:10000,NASDAQ:20000,CASH:0,SP500:0},valuationAsOf:rows[2]!.session});
    expect(service.transferPlans('manual').filter(plan => !plan.superseded).every(plan => plan.status === 'ESTIMATED')).toBe(true);
  });
  it('returns eight continuously simulated comparators with consistently rebased period NAV',() => {
    const {service,repository} = setup();
    demo(service,100); service.runDaily('demo');
    const start = repository.snapshots('demo')[30]!.session, end = repository.snapshots('demo')[85]!.session;
    const full = service.performance('demo'), period = service.performance('demo',{start,end});
    expect(period.comparators.map(result => result.strategy)).toEqual(['V3_SIMPLE_75','V3_SMART','V3_NO_FLOWS','V3_N15','CONTROL_50_50','WORLD_BH','SP500_BH','NASDAQ_BH']);
    expect(period.nav[0]!.nav).toBe(1);
    for (const result of period.comparators) {
      expect(result.nav[0]!.nav).toBe(1);
      expect(result.nav[0]!.equityCents).toBe(full.comparators.find(item => item.strategy === result.strategy)!.nav.find(point => point.session === start)!.equityCents);
    }
  });
  it('rounds current weights by largest remainder without negative cash',() => {
    const {service} = setup();
    service.createPortfolio({id:'manual',name:'Rounding',mode:'MANUAL'});
    for (const asset of ['WORLD','SP500','NASDAQ'] as const) service.recordLedgerEvent('manual',{idempotencyKey:asset,type:'VALUATION',asset,effectiveAt:'2026-12-08',amountCents:1});
    const weights = service.allocations('manual').currentWeights!;
    expect(Object.values(weights).reduce((a,b) => a+b,0)).toBe(10000);
    expect(weights).toEqual({WORLD:3334,SP500:3333,NASDAQ:3333,CASH:0});
  });
});

describe('Manual ledger editing',() => {
  function transferBook(service: PortfolioService) {
    service.createPortfolio({id:'manual',name:'Editable manual book',mode:'MANUAL'});
    const contribution = service.recordLedgerEvent('manual',{idempotencyKey:'capital',type:'CONTRIBUTION',effectiveAt:'2026-12-01',amountCents:100000});
    const request = service.recordLedgerEvent('manual',{idempotencyKey:'request',type:'TRANSFER_REQUESTED',effectiveAt:'2026-12-02',amountCents:40000,from:'CASH',to:'WORLD'});
    const confirmation = service.recordLedgerEvent('manual',{idempotencyKey:'confirmation',type:'TRANSFER_CONFIRMED',effectiveAt:'2026-12-03',amountCents:24000,from:'CASH',to:'WORLD',relatedEvent:request.id,isin:'IE00B4L5Y983',units:'2.500000000000000001'});
    return {contribution,request,confirmation};
  }
  const immutable = (event: LedgerRecord) => {
    const {effectiveAt,amountCents,...rest} = event;
    return rest;
  };
  it('edits contribution and transfer date and amount, recalculates balances and preserves links and keys',() => {
    const {service,repository} = setup(), ids = transferBook(service), before = repository.ledger('manual');
    expect(service.updateLedgerEvent('manual',ids.contribution.id,{effectiveAt:'2026-11-30',amountCents:120000})).toEqual({id:ids.contribution.id});
    expect(service.updateLedgerEvent('manual',ids.confirmation.id,{effectiveAt:'2026-12-02',amountCents:30000})).toEqual({id:ids.confirmation.id});
    const after = repository.ledger('manual');
    expect(immutable(after.find(event => event.id === ids.contribution.id)!)).toEqual(immutable(before.find(event => event.id === ids.contribution.id)!));
    expect(immutable(after.find(event => event.id === ids.confirmation.id)!)).toEqual(immutable(before.find(event => event.id === ids.confirmation.id)!));
    expect(after.find(event => event.id === ids.request.id)).toEqual(before.find(event => event.id === ids.request.id));
    expect(after.find(event => event.id === ids.confirmation.id)).toMatchObject({effectiveAt:'2026-12-02',amountCents:30000,relatedEvent:ids.request.id,idempotencyKey:'confirmation',isin:'IE00B4L5Y983',units:'2.500000000000000001'});
    expect(service.summary('manual').contributedCents).toBe(120000);
    expect(service.allocations('manual').positions).toEqual({WORLD:30000,SP500:0,NASDAQ:0,CASH:90000});
  });
  it('rejects moving a request after its confirmation and rolls back the complete book',() => {
    const {service,repository} = setup(), ids = transferBook(service), before = repository.ledger('manual');
    expect(() => service.updateLedgerEvent('manual',ids.request.id,{effectiveAt:'2026-12-04',amountCents:40000})).toThrow('Requested transfer');
    expect(repository.ledger('manual')).toEqual(before);
  });
  it('rejects an edit that makes a later source balance insufficient and rolls back',() => {
    const {service,repository} = setup(), ids = transferBook(service), before = repository.ledger('manual');
    expect(() => service.updateLedgerEvent('manual',ids.contribution.id,{effectiveAt:'2026-12-01',amountCents:20000})).toThrow('negative balance');
    expect(repository.ledger('manual')).toEqual(before);
  });
  it('accepts a zero valuation',() => {
    const {service} = setup();
    service.createPortfolio({id:'manual',name:'Zero valuation',mode:'MANUAL'});
    const valuation = service.recordLedgerEvent('manual',{idempotencyKey:'valuation',type:'VALUATION',asset:'WORLD',effectiveAt:'2026-12-01',amountCents:10000});
    service.updateLedgerEvent('manual',valuation.id,{effectiveAt:'2026-12-02',amountCents:0});
    expect(service.allocations('manual')).toMatchObject({positions:{WORLD:0,SP500:0,NASDAQ:0,CASH:0},valuationAsOf:'2026-12-02'});
  });
  it('keeps direct contribution assets through editing and backup restore while defaulting legacy contributions to cash',() => {
    const {service,repository} = setup();
    service.createPortfolio({id:'manual',name:'Direct contributions',mode:'MANUAL'});
    const direct = service.recordLedgerEvent('manual',{idempotencyKey:'world',type:'CONTRIBUTION',asset:'WORLD',effectiveAt:'2026-12-01',amountCents:40000});
    service.recordLedgerEvent('manual',{idempotencyKey:'sp500',type:'CONTRIBUTION',asset:'SP500',effectiveAt:'2026-12-01',amountCents:30000});
    service.recordLedgerEvent('manual',{idempotencyKey:'nasdaq',type:'CONTRIBUTION',asset:'NASDAQ',effectiveAt:'2026-12-01',amountCents:20000});
    service.recordLedgerEvent('manual',{idempotencyKey:'legacy-cash',type:'CONTRIBUTION',effectiveAt:'2026-12-01',amountCents:10000});
    expect(service.summary('manual').contributedCents).toBe(100000);
    expect(service.allocations('manual').positions).toEqual({WORLD:40000,SP500:30000,NASDAQ:20000,CASH:10000});
    const before = repository.ledger('manual').find(event => event.id === direct.id)!;
    service.updateLedgerEvent('manual',direct.id,{effectiveAt:'2026-12-01',amountCents:45000});
    const edited = repository.ledger('manual').find(event => event.id === direct.id)!;
    expect(immutable(edited)).toEqual(immutable(before));
    expect(edited).toMatchObject({asset:'WORLD',amountCents:45000});
    expect(service.allocations('manual').positions).toEqual({WORLD:45000,SP500:30000,NASDAQ:20000,CASH:10000});
    const restored = restoreLocalBackup(repository.exportBackup(),{now:() => new Date('2026-12-09T23:59:59Z')});
    expect(restored.ledger('manual')).toEqual(repository.ledger('manual'));
    expect(new PortfolioService(restored).allocations('manual').positions).toEqual(service.allocations('manual').positions);
  });
  it('rejects PAPER, missing and future edits without changing the original',() => {
    const {service,repository} = setup();
    service.createPortfolio({id:'paper',name:'Paper',mode:'PAPER'});
    service.createPortfolio({id:'manual',name:'Manual',mode:'MANUAL'});
    const contribution = service.recordLedgerEvent('manual',{idempotencyKey:'capital',type:'CONTRIBUTION',effectiveAt:'2026-12-01',amountCents:10000});
    const before = repository.ledger('manual');
    expect(() => service.updateLedgerEvent('paper','missing',{effectiveAt:'2026-12-01',amountCents:10000})).toThrow('MANUAL mode');
    expect(() => service.updateLedgerEvent('manual','missing',{effectiveAt:'2026-12-01',amountCents:10000})).toThrow('not found');
    expect(() => service.updateLedgerEvent('manual',contribution.id,{effectiveAt:'2026-12-10',amountCents:10000})).toThrow('future dated');
    expect(() => service.updateLedgerEvent('manual',contribution.id,{effectiveAt:'2026-12-01',amountCents:0})).toThrow('positive integer');
    expect(repository.ledger('manual')).toEqual(before);
  });
  it('round-trips edited facts through backup validation and restore',() => {
    const {service,repository} = setup(), ids = transferBook(service);
    service.updateLedgerEvent('manual',ids.contribution.id,{effectiveAt:'2026-11-30',amountCents:120000});
    service.updateLedgerEvent('manual',ids.confirmation.id,{effectiveAt:'2026-12-02',amountCents:30000});
    const restored = restoreLocalBackup(repository.exportBackup(),{now:() => new Date('2026-12-09T23:59:59Z')});
    expect(restored.ledger('manual')).toEqual(repository.ledger('manual'));
    expect(new PortfolioService(restored).allocations('manual').positions).toEqual(service.allocations('manual').positions);
  });
  it('restores the original book when persistence fails after replacement',() => {
    class InterruptedRepository extends LocalRepository {
      override replaceLedger(id: string, events: readonly LedgerRecord[]): void { super.replaceLedger(id,events); throw new Error('injected ledger interruption'); }
    }
    const {service,repository} = setup(InterruptedRepository), ids = transferBook(service), before = repository.ledger('manual');
    expect(() => service.updateLedgerEvent('manual',ids.contribution.id,{effectiveAt:'2026-11-30',amountCents:120000})).toThrow('injected ledger interruption');
    expect(repository.ledger('manual')).toEqual(before);
    expect(service.summary('manual').contributedCents).toBe(100000);
  });
});
