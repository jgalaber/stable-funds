import { describe, expect, it } from 'vitest';
import type { Portfolio, StrategyState } from '@stable-funds/contracts';
import { DEFAULT_CONFIG, initialState } from './index.js';
import { buildGuidance, type GuidanceFacts } from './guidance.js';

// Explicit synthetic decision facts, never provider data or live balances.
const portfolio: Portfolio = {id:'manual',name:'Synthetic facts',mode:'MANUAL',config:DEFAULT_CONFIG,configHash:'fixture',createdAt:'2026-12-09T12:00:00Z',synthetic:true,startSession:'2026-12-08'};
const target = {WORLD:0,SP500:10000,NASDAQ:0,CASH:0};
function facts(overrides: Partial<GuidanceFacts> = {}): GuidanceFacts {
  return {portfolio,asOf:'2026-12-08',target,state:{...initialState(),selectedCore:'SP500'} as StrategyState,dataAvailable:true,positions:null,valuationCurrent:false,pending:false,signal:{id:'s1',session:'2026-12-08',target,reasonCodes:['TARGET_CHANGED'],configHash:'fixture'},signalHandled:false,executionNotBefore:'2026-12-09',dueSession:'2027-01-04',dayZero:{plannedSession:'2026-12-08',plannedCapitalCents:500000,recordedSession:null,recordedCapitalCents:null,initialInvestmentConfirmed:false,investmentSession:null,investedAmountCents:null},...overrides};
}
const invested = {...facts().dayZero,recordedSession:'2026-12-08',recordedCapitalCents:500000,initialInvestmentConfirmed:true,investmentSession:'2026-12-09',investedAmountCents:500000};

describe('guided operations priorities and honest money', () => {
  it('blocks executable amounts without verified data, even with a pending transfer', () => {
    const result = buildGuidance(facts({dataAvailable:false,pending:true}));
    expect(result).toMatchObject({kind:'DATA_UNAVAILABLE',amountCents:null,allocation:null,transfers:[],dayZero:{plannedCapitalCents:500000,recordedCapitalCents:null,initialInvestmentConfirmed:false}});
  });
  it('pending beats initial investment and a new signal without duplicating transfers', () => {
    expect(buildGuidance(facts({pending:true}))).toMatchObject({kind:'PENDING',amountCents:null,allocation:null,transfers:[]});
  });
  it('allocates the entire planned initial capital, not a 75 percent initial cap', () => {
    expect(buildGuidance(facts())).toMatchObject({kind:'INITIAL_INVESTMENT',amountCents:500000,allocation:{WORLD:0,SP500:500000,NASDAQ:0,CASH:0},executionNotBefore:'2026-12-09',dayZero:{recordedCapitalCents:null,initialInvestmentConfirmed:false}});
  });
  it('zero capital does not invent an initial investment or substitute a monthly contribution', () => {
    expect(buildGuidance(facts({dayZero:{...facts().dayZero,plannedCapitalCents:0}}))).toMatchObject({kind:'WAIT',amountCents:null,allocation:null,transfers:[]});
  });
  it('a CASH deposit is still initial money, not a confirmed fund investment', () => {
    const dayZero = {...facts().dayZero,recordedSession:'2026-12-08',recordedCapitalCents:12345};
    expect(buildGuidance(facts({positions:{WORLD:0,SP500:0,NASDAQ:0,CASH:12345},valuationCurrent:true,dayZero}))).toMatchObject({kind:'INITIAL_INVESTMENT',amountCents:12345,allocation:{WORLD:0,SP500:12345,NASDAQ:0,CASH:0},transfers:[{from:'CASH',to:'SP500',amountCents:12345}],dayZero:{initialInvestmentConfirmed:false}});
  });
  it('an unhandled new target rebalances the whole actual estate with unique transfers', () => {
    const result = buildGuidance(facts({positions:{WORLD:300000,SP500:0,NASDAQ:0,CASH:200000},valuationCurrent:true,dayZero:invested}));
    expect(result).toMatchObject({kind:'REBALANCE',amountCents:500000,allocation:{WORLD:0,SP500:500000,NASDAQ:0,CASH:0}});
    expect(result.transfers).toEqual([{from:'WORLD',to:'SP500',amountCents:300000},{from:'CASH',to:'SP500',amountCents:200000}]);
  });
  it('handled signals and drift alone produce DCA in the selected SP500 core', () => {
    expect(buildGuidance(facts({dayZero:invested,signalHandled:true,positions:{WORLD:0,SP500:450000,NASDAQ:0,CASH:50000}}))).toMatchObject({kind:'DCA',amountCents:15000,allocation:{WORLD:0,SP500:11250,NASDAQ:0,CASH:3750},transfers:[],dueSession:'2027-01-04'});
  });
  it.each([
    [{WORLD:0,SP500:0,NASDAQ:0,CASH:10000},{WORLD:0,SP500:0,NASDAQ:0,CASH:15000}],
    [{WORLD:0,SP500:1875,NASDAQ:5625,CASH:2500},{WORLD:0,SP500:2813,NASDAQ:8437,CASH:3750}],
    [{WORLD:0,SP500:0,NASDAQ:5000,CASH:5000},{WORLD:0,SP500:0,NASDAQ:7500,CASH:7500}],
  ])('monthly money respects the full defensive target %j', (target, allocation) => {
    expect(buildGuidance(facts({dayZero:invested,signalHandled:true,target})).allocation).toEqual(allocation);
  });
  it('paper execution is never described as a personal task or real order', () => {
    const result = buildGuidance(facts({portfolio:{...portfolio,mode:'PAPER'},dayZero:invested,signalHandled:true}));
    expect(result.kind).toBe('DCA');
    expect(result.instructions.join(' ')).toContain('simulada PAPER');
  });
});
