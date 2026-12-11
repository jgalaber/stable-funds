import { describe, expect, it } from 'vitest';
import { PortfolioService } from '@stable-funds/application';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { createSyntheticMarketRows } from '@stable-funds/fixtures';
import type { MarketRow } from '@stable-funds/contracts';

interface GuidanceFixture {
  repository: LocalRepository; service: PortfolioService; rows: MarketRow[];
  advance(index: number): string; at(session: string): void; readonly session: string;
}
function setup(monthlyContributionCents = 15000): GuidanceFixture {
  // Invented provider-response fixture to exercise STRICT production warmup, never live data.
  const rows = createSyntheticMarketRows({sessions:330}).map(row => ({...row,synthetic:false,source:'SYNTHETIC_GUIDANCE_TEST_ONLY'}));
  let current = rows[255]!.session, time = '23:59:59Z';
  const repository = new LocalRepository();
  const service = new PortfolioService(repository,{now:() => new Date(`${current}T${time}`)});
  service.importRows(rows.slice(0,256));
  service.createPortfolio({id:'personal',name:'Explicit test ledger',mode:'MANUAL',initialCapitalCents:500000,monthlyContributionCents,startSession:current,corePolicy:'SP500'});
  return {repository,service,rows,advance:(index:number) => {current=rows[index]!.session;time='23:59:59Z';service.importRows(rows.slice(0,index+1));return current;},at:(session:string) => {current=session;time='00:00:00Z';},get session() {return current;}};
}
function recordInvestment(service: PortfolioService, session: string) {
  service.recordLedgerEvent('personal',{type:'CONTRIBUTION',idempotencyKey:'capital',effectiveAt:session,amountCents:500000});
  const requested = service.recordLedgerEvent('personal',{type:'TRANSFER_REQUESTED',idempotencyKey:'initial-request',effectiveAt:session,amountCents:500000,from:'CASH',to:'SP500'});
  return service.recordLedgerEvent('personal',{type:'TRANSFER_CONFIRMED',idempotencyKey:'initial-confirmation',effectiveAt:session,amountCents:500000,from:'CASH',to:'SP500',relatedEvent:requested.id});
}

describe('guidance against the real service and local facts', () => {
  it('reports unavailable guidance rather than a server error before production warmup is complete', () => {
    const repository = new LocalRepository();
    const rows = createSyntheticMarketRows({sessions:3}).map(row => ({...row,synthetic:false,source:'SYNTHETIC_INCOMPLETE_WARMUP_TEST_ONLY'}));
    const service = new PortfolioService(repository,{now:() => new Date(`${rows[2]!.session}T23:59:59Z`)});
    service.importRows(rows);
    service.createPortfolio({id:'unwarmed',name:'Incomplete provider-response fixture',mode:'MANUAL',startSession:rows[2]!.session});
    expect(service.guidance('unwarmed')).toMatchObject({kind:'DATA_UNAVAILABLE',amountCents:null,allocation:null,transfers:[],dayZero:{initialInvestmentConfirmed:false,plannedCapitalCents:500000}});
    expect(repository.snapshots('unwarmed')).toEqual([]);
    expect(repository.ledger('unwarmed')).toEqual([]);
  });
  it('uses pre-opening global warmup without creating real balance, ledger or a paper execution', () => {
    const {service,repository,session} = setup();
    const result = service.guidance('personal');
    expect(result).toMatchObject({kind:'INITIAL_INVESTMENT',asOf:session,selectedCore:'SP500',amountCents:500000,allocation:{WORLD:0,SP500:500000,NASDAQ:0,CASH:0},dayZero:{plannedCapitalCents:500000,recordedCapitalCents:null,investmentSession:null,initialInvestmentConfirmed:false}});
    expect(repository.snapshots('personal')).toEqual([]);
    expect(repository.ledger('personal')).toEqual([]);
    expect(repository.result('personal')).toBeNull();
    expect(service.summary('personal').equityCents).toBeNull();
  });
  it('can plan a future manual opening without recording pre-opening investment or failing the daily worker', () => {
    const {service,repository,rows} = setup();
    const opening = rows[260]!.session;
    service.createPortfolio({id:'future',name:'Future personal test book',mode:'MANUAL',startSession:opening,corePolicy:'SP500'});
    expect(service.runDaily('future')).toEqual({processed:0,lastSession:null});
    expect(service.guidance('future')).toMatchObject({kind:'INITIAL_INVESTMENT',executionNotBefore:opening,dueSession:opening,dayZero:{plannedSession:opening,recordedSession:null,initialInvestmentConfirmed:false}});
    expect(repository.snapshots('future')).toEqual([]);
    expect(repository.ledger('future')).toEqual([]);
  });
  it('separates a cash deposit from investment, blocks pending duplicates, then acknowledges the confirmed signal', () => {
    const {service,repository,session} = setup();
    service.recordLedgerEvent('personal',{type:'CONTRIBUTION',idempotencyKey:'capital',effectiveAt:session,amountCents:500000});
    expect(service.guidance('personal')).toMatchObject({kind:'INITIAL_INVESTMENT',dayZero:{recordedCapitalCents:500000,recordedSession:session,investmentSession:null,initialInvestmentConfirmed:false}});
    const requested = service.recordLedgerEvent('personal',{type:'TRANSFER_REQUESTED',idempotencyKey:'request',effectiveAt:session,amountCents:500000,from:'CASH',to:'SP500'});
    const pending = service.guidance('personal');
    expect(pending).toMatchObject({kind:'PENDING',amountCents:null,allocation:null,transfers:[]});
    expect(service.guidance('personal')).toEqual(pending);
    service.recordLedgerEvent('personal',{type:'TRANSFER_CONFIRMED',idempotencyKey:'confirmation',effectiveAt:session,amountCents:500000,from:'CASH',to:'SP500',relatedEvent:requested.id});
    const confirmed = service.guidance('personal');
    expect(confirmed).toMatchObject({kind:'DCA',allocation:{WORLD:0,SP500:11250,NASDAQ:0,CASH:3750},dayZero:{recordedCapitalCents:500000,investmentSession:session,investedAmountCents:500000,initialInvestmentConfirmed:true}});
    const ledger = repository.ledger('personal');
    expect(service.guidance('personal')).toEqual(confirmed);
    expect(repository.ledger('personal')).toEqual(ledger);
  });
  it('recognizes a direct asset contribution as invested capital without a cash transfer', () => {
    const {service,repository,session} = setup();
    service.recordLedgerEvent('personal',{type:'CONTRIBUTION',idempotencyKey:'direct-capital',effectiveAt:session,amountCents:500000,asset:'SP500'});
    expect(service.guidance('personal')).toMatchObject({kind:'DCA',dayZero:{recordedSession:session,recordedCapitalCents:500000,investmentSession:session,investedAmountCents:500000,initialInvestmentConfirmed:true}});
    expect(service.summary('personal')).toMatchObject({contributedCents:500000,equityCents:500000});
    expect(service.allocations('personal').positions).toEqual({WORLD:0,SP500:500000,NASDAQ:0,CASH:0});
    expect(repository.ledger('personal')).toHaveLength(1);
  });
  it('offers a new changed signal after the previous one was confirmed, then does not reissue it', () => {
    const fixture = setup(); const {service,repository} = fixture;
    recordInvestment(service,fixture.session);
    const oldSignal = service.guidance('personal').signalId;
    const session = fixture.advance(299);
    service.recordLedgerEvent('personal',{type:'VALUATION',idempotencyKey:'fresh-sp500',effectiveAt:session,amountCents:500000,asset:'SP500'});
    const rebalance = service.guidance('personal');
    expect(rebalance.kind).toBe('REBALANCE');
    expect(rebalance.signalId).not.toBe(oldSignal);
    expect(rebalance.transfers.length).toBeGreaterThan(0);
    expect(new Set(rebalance.transfers.map(transfer => `${transfer.from}:${transfer.to}`)).size).toBe(rebalance.transfers.length);
    for (const [index,transfer] of rebalance.transfers.entries()) {
      const requested = service.recordLedgerEvent('personal',{type:'TRANSFER_REQUESTED',idempotencyKey:`new-request-${index}`,effectiveAt:session,...transfer});
      service.recordLedgerEvent('personal',{type:'TRANSFER_CONFIRMED',idempotencyKey:`new-confirmation-${index}`,effectiveAt:session,...transfer,relatedEvent:requested.id});
    }
    expect(service.guidance('personal')).toMatchObject({kind:'DCA',signalId:rebalance.signalId,transfers:[]});
    const confirmed = repository.ledger('personal');
    service.guidance('personal');
    expect(repository.ledger('personal')).toEqual(confirmed);
  });
  it('does not create another task from later drift when a target was recorded as fulfilled', () => {
    const fixture = setup(); const {service} = fixture;
    recordInvestment(service,fixture.session);
    const session = fixture.advance(256);
    service.recordLedgerEvent('personal',{type:'VALUATION',idempotencyKey:'drift',effectiveAt:session,amountCents:501234,asset:'SP500'});
    expect(service.guidance('personal').kind).toBe('DCA');
  });
  it('paper day zero and already simulated historical signals are explicitly simulated, not personal pending work', () => {
    const fixture = setup(); const {service} = fixture;
    service.createPortfolio({id:'paper',name:'Paper fixture',mode:'PAPER',initialCapitalCents:500000,startSession:fixture.rows[253]!.session,corePolicy:'SP500'});
    service.runDaily('paper');
    const guidance = service.guidance('paper');
    expect(guidance).toMatchObject({mode:'PAPER',kind:'DCA',dayZero:{recordedSession:fixture.rows[253]!.session,initialInvestmentConfirmed:true,investmentSession:fixture.rows[253]!.session}});
    expect(guidance.instructions.join(' ')).toContain('simulada PAPER');
    expect(service.ledgerEvents('personal')).toEqual([]);
  });
  it('freezes historical snapshots, manual facts and schedules when core and monthly money change', () => {
    const fixture = setup(); const {service,repository} = fixture;
    recordInvestment(service,fixture.session);
    service.runDaily('personal');
    const before = repository.snapshots('personal'), ledger = repository.ledger('personal');
    const updated = service.updateConfig('personal',{corePolicy:'WORLD',monthlyContributionCents:20000});
    expect(updated.config).toMatchObject({corePolicy:'WORLD',strategyVersion:'3.1',monthlyContributionCents:20000});
    expect(repository.snapshots('personal')).toEqual(before);
    expect(repository.ledger('personal')).toEqual(ledger);
    const next = fixture.advance(256);
    service.runDaily('personal');
    expect(repository.snapshots('personal').slice(0,before.length)).toEqual(before);
    expect(repository.latestSnapshot('personal')).toMatchObject({session:next,state:{selectedCore:'WORLD'},configHash:updated.configHash});
    expect(repository.ledger('personal')).toEqual(ledger);
    expect(repository.configurations('personal')).toHaveLength(2);
    expect(repository.configurations('personal')[0]!.config.corePolicy).toBe('SP500');
  });
});

describe('guided step confirmations', () => {
  function confirmCurrent(fixture: GuidanceFixture) {
    const guidance = fixture.service.guidance('personal');
    expect(guidance.executionNotBefore).not.toBeNull();
    fixture.at(guidance.executionNotBefore!);
    return {guidance,result:fixture.service.confirmGuidedSteps('personal',{effectiveAt:guidance.executionNotBefore!})};
  }
  it('records a complete initial investment, exposes the next guide and does not duplicate a retry', () => {
    const fixture = setup(), {service,repository} = fixture;
    const {guidance,result} = confirmCurrent(fixture);
    expect(guidance.kind).toBe('INITIAL_INVESTMENT');
    expect(result).toEqual({kind:'INITIAL_INVESTMENT',recordedEvents:1});
    expect(repository.ledger('personal')).toHaveLength(1);
    expect(repository.ledger('personal')[0]).toMatchObject({type:'CONTRIBUTION',amountCents:500000,asset:'SP500',idempotencyKey:expect.stringMatching(/contribution:SP500$/)});
    expect(repository.ledger('personal').every(event => event.idempotencyKey.length < 200)).toBe(true);
    expect(service.guidance('personal')).toMatchObject({kind:'DCA',dayZero:{initialInvestmentConfirmed:true,recordedCapitalCents:500000,investedAmountCents:500000}});
    const ledger = repository.ledger('personal'), currentGuidance = service.guidance.bind(service);
    service.guidance = id => id === 'personal' ? guidance : currentGuidance(id);
    expect(service.confirmGuidedSteps('personal',{effectiveAt:guidance.executionNotBefore!})).toEqual(result);
    expect(repository.ledger('personal')).toEqual(ledger);
  });
  it('does not duplicate a contribution when initial cash was already recorded', () => {
    const fixture = setup(), {service,repository,session} = fixture;
    service.recordLedgerEvent('personal',{type:'CONTRIBUTION',idempotencyKey:'existing-capital',effectiveAt:session,amountCents:500000});
    const {result} = confirmCurrent(fixture);
    expect(result).toEqual({kind:'INITIAL_INVESTMENT',recordedEvents:2});
    expect(repository.ledger('personal').filter(event => event.type === 'CONTRIBUTION')).toHaveLength(1);
    expect(repository.ledger('personal')).toHaveLength(3);
  });
  it('allows a new DCA guide on the same date as the initial investment', () => {
    const fixture = setup(), {service,repository} = fixture;
    repository.nextContributionSession = lastSession => lastSession;
    const {guidance,result:initial} = confirmCurrent(fixture);
    expect(initial.kind).toBe('INITIAL_INVESTMENT');
    const dca = service.guidance('personal');
    expect(dca).toMatchObject({kind:'DCA',executionNotBefore:guidance.executionNotBefore});
    expect(service.confirmGuidedSteps('personal',{effectiveAt:guidance.executionNotBefore!})).toEqual({kind:'DCA',recordedEvents:2});
    expect(repository.ledger('personal')).toHaveLength(3);
    expect(new Set(repository.ledger('personal').map(event => event.idempotencyKey)).size).toBe(3);
  });
  it.each([15000,100000])('records a DCA contribution of %s cents with its 75/25 cash allocation', monthly => {
    const fixture = setup(monthly), {service,repository,rows} = fixture;
    confirmCurrent(fixture);
    const planned = service.guidance('personal');
    expect(planned.kind).toBe('DCA');
    const executionIndex = rows.findIndex(row => row.session === planned.executionNotBefore);
    expect(executionIndex).toBeGreaterThan(0);
    fixture.advance(executionIndex-1); fixture.at(planned.executionNotBefore!);
    const guidance = service.guidance('personal');
    expect(guidance).toMatchObject({kind:'DCA',amountCents:monthly});
    const result = service.confirmGuidedSteps('personal',{effectiveAt:planned.executionNotBefore!});
    expect(result).toEqual({kind:'DCA',recordedEvents:2});
    expect(guidance.allocation).toEqual({WORLD:0,SP500:monthly*0.75,NASDAQ:0,CASH:monthly*0.25});
    const events = repository.ledger('personal');
    expect(events.filter(event => event.effectiveAt === planned.executionNotBefore)).toEqual([
      expect.objectContaining({type:'CONTRIBUTION',amountCents:monthly*0.75,asset:'SP500',idempotencyKey:expect.stringMatching(/contribution:SP500$/)}),
      expect.objectContaining({type:'CONTRIBUTION',amountCents:monthly*0.25,asset:'CASH',idempotencyKey:expect.stringMatching(/contribution:CASH$/)}),
    ]);
    expect(service.allocations('personal').positions).toEqual({WORLD:0,SP500:500000+monthly*0.75,NASDAQ:0,CASH:monthly*0.25});
    expect(() => service.confirmGuidedSteps('personal',{effectiveAt:planned.executionNotBefore!})).toThrow('before executionNotBefore');
    expect(repository.ledger('personal')).toHaveLength(3);
  });
  it('confirms a multi-transfer rebalance, completes unchanged balances and acknowledges its signal', () => {
    const fixture = setup(), {service,repository} = fixture;
    confirmCurrent(fixture);
    const session = fixture.advance(299);
    for (const [asset,amountCents] of Object.entries({WORLD:200000,SP500:200000,NASDAQ:50000,CASH:50000})) service.recordLedgerEvent('personal',{type:'VALUATION',idempotencyKey:`before-rebalance-${asset}`,effectiveAt:session,amountCents,asset:asset as 'WORLD'|'SP500'|'NASDAQ'|'CASH'});
    const guidance = service.guidance('personal');
    expect(guidance.kind).toBe('REBALANCE');
    expect(guidance.transfers.length).toBeGreaterThan(1);
    fixture.at(guidance.executionNotBefore!);
    const result = service.confirmGuidedSteps('personal',{effectiveAt:guidance.executionNotBefore!});
    expect(result.kind).toBe('REBALANCE');
    expect(result.recordedEvents).toBeGreaterThanOrEqual(guidance.transfers.length*2);
    expect(service.allocations('personal').positions).toEqual(guidance.allocation);
    expect(service.guidance('personal')).toMatchObject({kind:'DCA',signalId:guidance.signalId,transfers:[]});
    expect(service.ledgerEvents('personal').filter(event => event.type === 'TRANSFER_REQUESTED' && event.status === 'PENDING')).toHaveLength(0);
  });
  it('rejects early, future, pending and paper confirmations without writing', () => {
    const fixture = setup(), {service,repository,session} = fixture;
    const guidance = service.guidance('personal');
    expect(() => service.confirmGuidedSteps('personal',{effectiveAt:session})).toThrow('before executionNotBefore');
    expect(() => service.confirmGuidedSteps('personal',{effectiveAt:'2999-01-01'})).toThrow('future dated');
    expect(repository.ledger('personal')).toEqual([]);
    service.recordLedgerEvent('personal',{type:'CONTRIBUTION',idempotencyKey:'pending-capital',effectiveAt:session,amountCents:500000});
    service.recordLedgerEvent('personal',{type:'TRANSFER_REQUESTED',idempotencyKey:'pending-request',effectiveAt:session,amountCents:500000,from:'CASH',to:'SP500'});
    const pending = repository.ledger('personal');
    expect(service.guidance('personal').kind).toBe('PENDING');
    expect(() => service.confirmGuidedSteps('personal',{effectiveAt:session})).toThrow('Only initial investment');
    expect(repository.ledger('personal')).toEqual(pending);
    service.createPortfolio({id:'paper-guided',name:'Paper guided',mode:'PAPER',startSession:session});
    expect(() => service.confirmGuidedSteps('paper-guided',{effectiveAt:session})).toThrow('MANUAL mode');
    expect(repository.ledger('paper-guided')).toEqual([]);
  });
  it('rolls back earlier direct contributions if a later guided write fails', () => {
    const fixture = setup(), {service,repository} = fixture;
    confirmCurrent(fixture);
    repository.nextContributionSession = lastSession => lastSession;
    const guidance = service.guidance('personal');
    expect(guidance.kind).toBe('DCA');
    const before = repository.ledger('personal');
    const save = repository.saveLedger.bind(repository); let writes = 0;
    repository.saveLedger = event => { if (++writes === 2) throw new Error('injected write failure'); save(event); };
    expect(() => service.confirmGuidedSteps('personal',{effectiveAt:guidance.executionNotBefore!})).toThrow('injected write failure');
    expect(repository.ledger('personal')).toEqual(before);
  });
});
