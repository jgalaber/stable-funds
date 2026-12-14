import { ASSETS, NASDAQ15_DCA100_STRATEGY_ID, NASDAQ15_STRATEGY_ID, type AllocationDto, type ContributionPreviewDto, type CorePolicy, type DataStatus, type GuidanceDto, type GuidedConfirmationInput, type GuidedConfirmationResult, type LedgerEditInput, type LedgerInput, type MarketRow, type NavPoint, type Page, type PerformanceDto, type PlanDto, type Portfolio, type PortfolioConfigInput, type PositionsCents, type SignalDto, type StrategyConfig, type SummaryDto, type WeightsBps, type StrategyEngine } from '@stable-funds/contracts';
import { DEFAULT_CONFIG, createStrategyConfig, isNasdaq15Config, isNasdaq15Dca100Config, allocateCents, calculateContribution, buildTransferPlan, calculateMetrics, decide, initialState, buildGuidance, sha256 } from '@stable-funds/domain';
import { replay as simulate, configHash } from '@stable-funds/backtest';
import type { ConfigurationRevision, DatasetAudit, LedgerRecord, Repository, StoredRun, StoredSnapshot } from '@stable-funds/contracts/repository';
import { GLOBAL_PORTFOLIO_ID } from '@stable-funds/global';
import { ApplicationError } from './errors.js';
import type { V3Evaluation } from './v3.js';
export { ApplicationError } from './errors.js';
export type { V3Evaluation } from './v3.js';
export type * from '@stable-funds/contracts/repository';
const hash = (value: unknown): string => {
  const normalize = (item: unknown): unknown => Array.isArray(item) ? item.map(normalize) : item !== null && typeof item === 'object' ? Object.fromEntries(Object.entries(item).sort(([a],[b]) => a.localeCompare(b)).map(([key,entry]) => [key,normalize(entry)])) : item;
  return sha256(JSON.stringify(normalize(value)));
};
const emptyPositions = (): Record<typeof ASSETS[number], number> => ({WORLD:0,SP500:0,NASDAQ:0,CASH:0});
function money(value: number): void { if (!Number.isSafeInteger(value) || value < 0) throw new ApplicationError('INVALID_AMOUNT','Amount must be non-negative integer cents'); }
function date(value: string): void { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) throw new ApplicationError('INVALID_DATE','Expected a real ISO date YYYY-MM-DD'); }

export interface DailyRunResult { processed: number; lastSession: string | null }
interface GlobalStrategy { stored: StoredSnapshot | null; signal: SignalDto | null }

export class PortfolioService {
  private readonly now: () => Date;
  private readonly globalStrategies = new Map<string, { rows: MarketRow[]; revisions: ConfigurationRevision[]; audits: DatasetAudit[]; expectedSession: string | null; result: GlobalStrategy }>();
  constructor(private readonly repository: Repository, options: {now?: () => Date} = {}) { this.now = options.now ?? (() => new Date()); }
  listPortfolios(): Portfolio[] { return this.repository.listPortfolios(); }
  private portfolio(id: string): Portfolio {
    const portfolio = this.repository.getPortfolio(id);
    if (!portfolio) throw new ApplicationError('PORTFOLIO_NOT_FOUND',`Portfolio ${id} not found`,404);
    return portfolio;
  }
  createPortfolio(input: {id:string;name:string;mode:'PAPER'|'MANUAL';initialCapitalCents?:number;monthlyContributionCents?:number;corePolicy?:CorePolicy;strategy?:StrategyEngine;synthetic?:boolean;startSession?:string}): Portfolio {
    if (!input || typeof input.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(input.id) || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200 || !['PAPER','MANUAL'].includes(input.mode)) throw new ApplicationError('INVALID_PORTFOLIO','Valid id, name and PAPER/MANUAL mode required');
    if (input.synthetic !== undefined && typeof input.synthetic !== 'boolean') throw new ApplicationError('INVALID_PORTFOLIO','synthetic must be a boolean');
    const engine = input.strategy ?? 'V3_BALANCED';
    const amount = input.monthlyContributionCents ?? (engine === 'V3_N15' ? 40000 : 15000); money(amount);
    const capital = input.initialCapitalCents ?? DEFAULT_CONFIG.initialCapitalCents; money(capital);
    const startSession = input.startSession ?? '2026-12-08'; date(startSession);
    if (this.repository.latestExpectedSession(`${startSession}T23:59:59.999Z`) !== startSession) throw new ApplicationError('INVALID_SESSION','La apertura debe ser una sesión válida del calendario de mercado');
    const policy = input.corePolicy ?? 'AUTO';
    if (!['AUTO','WORLD','SP500'].includes(policy)) throw new ApplicationError('INVALID_CORE_POLICY','Choose AUTO, WORLD or SP500');
    if (engine === 'V3_N15' && policy !== 'AUTO') throw new ApplicationError('INVALID_CORE_POLICY','V3_N15 requires the automatic momentum core',400);
    const config = createStrategyConfig(engine, capital, amount, policy);
    const portfolio: Portfolio = {id:input.id,name:input.name.trim(),mode:input.mode,config,configHash:configHash(config),createdAt:this.now().toISOString(),synthetic:input.synthetic ?? false,startSession};
    return this.repository.transaction(() => {
      if (this.repository.getPortfolio(input.id)) throw new ApplicationError('PORTFOLIO_EXISTS','Portfolio already exists',409);
      this.repository.savePortfolio(portfolio,{config,configHash:portfolio.configHash,effectiveSession:'0000-01-01',createdAt:portfolio.createdAt});
      return portfolio;
    });
  }
  updateConfig(id: string, input: PortfolioConfigInput): Portfolio {
    if (!input || Object.keys(input).some(key => !['monthlyContributionCents','corePolicy','strategy'].includes(key)) || input.monthlyContributionCents === undefined && input.corePolicy === undefined && input.strategy === undefined) throw new ApplicationError('INVALID_CONFIG','Provide contribution, core policy and/or strategy');
    if (input.monthlyContributionCents !== undefined) money(input.monthlyContributionCents);
    if (input.corePolicy !== undefined && !['AUTO','WORLD','SP500'].includes(input.corePolicy)) throw new ApplicationError('INVALID_CORE_POLICY','Choose AUTO, WORLD or SP500');
    if (input.strategy !== undefined && !['V3_BALANCED','V3_N15'].includes(input.strategy)) throw new ApplicationError('INVALID_STRATEGY','Choose V3_BALANCED or V3_N15');
    return this.repository.transaction(() => {
      const portfolio = this.portfolio(id);
      const engine = input.strategy ?? (isNasdaq15Config(portfolio.config) ? 'V3_N15' : 'V3_BALANCED');
      const policy = engine === 'V3_N15' ? 'AUTO' : input.corePolicy ?? portfolio.config.corePolicy ?? 'AUTO';
      const config = createStrategyConfig(engine, portfolio.config.initialCapitalCents, input.monthlyContributionCents ?? portfolio.config.monthlyContributionCents, policy);
      const updated = {...portfolio,config,configHash:configHash(config)};
      const timestamp = this.now().toISOString();
      const lastSnapshot = this.repository.latestSnapshot(id)?.session;
      const latestExpected = lastSnapshot ? null : this.repository.latestExpectedSession(timestamp);
      const latestConfiguration = this.repository.configurations(id).at(-1)?.effectiveSession;
      const effectiveFrom = [lastSnapshot, latestExpected, latestConfiguration]
        .filter((session): session is string => !!session && session !== '0000-01-01')
        .sort().at(-1) ?? timestamp.slice(0, 10);
      const effectiveSession = this.repository.nextSession(effectiveFrom);
      this.repository.savePortfolio(updated,{config,configHash:updated.configHash,effectiveSession,createdAt:timestamp});
      return updated;
    });
  }
  marketStatus(): DataStatus {
    const rows = this.repository.marketRows().filter(row => row.complete && row.session <= (this.repository.latestExpectedSession(this.now().toISOString()) ?? this.now().toISOString().slice(0,10)));
    const last = rows.at(-1);
    const job = this.repository.lastJob();
    const error = job && typeof job === 'object' && 'status' in job && job.status === 'FAILED' && 'error' in job ? String(job.error) : null;
    const expected = this.repository.latestExpectedSession(this.now().toISOString());
    return {status:!last ? 'UNAVAILABLE' : last.synthetic ? 'SYNTHETIC' : last.session < (expected ?? last.session) || error ? 'STALE' : 'CURRENT',lastSession:last?.session ?? null,sources:[...new Set(rows.map(row => row.source))],errors:error ? [error] : [],warnings:[...new Set(this.repository.datasetAudits().flatMap(audit => audit.warnings))],lastJob:job};
  }
  evaluateV3(config: StrategyConfig): V3Evaluation {
    const portfolio: Portfolio = { id: GLOBAL_PORTFOLIO_ID, name: 'Global portfolio V9', mode: 'MANUAL', config, configHash: configHash(config), createdAt: this.now().toISOString(), synthetic: false };
    const { stored, signal } = this.computeGlobalStrategy(portfolio, config);
    const status = this.marketStatus().status;
    return {
      asOf: stored?.session ?? null,
      target: stored?.state.lastTarget ?? null,
      signal,
      executionNotBefore: stored ? this.repository.nextSession(signal?.session ?? stored.session) : null,
      nextContributionSession: stored ? this.repository.nextContributionSession(stored.session) : null,
      dataStatus: !stored || status === 'UNAVAILABLE' || status === 'SYNTHETIC' ? 'UNAVAILABLE' : status,
      signalDetail: stored && signal ? {
        session: signal.session,
        target: signal.target,
        reasonCodes: signal.reasonCodes,
        volatility: stored.estimatedVolatility,
        correctionStage: stored.state.correctionStage,
        structuralLock: stored.state.structuralLock,
        nasdaqWeak: stored.state.nasdaqWeak ?? false,
        selectedCore: stored.state.selectedCore,
        ndxCloseUsd: stored.snapshot.ndxCloseUsd,
        ndxSma200Usd: stored.snapshot.ndxSma200Usd,
        ndxDrawdown: stored.state.athUsd > 0 ? Math.max(0, 1 - stored.snapshot.ndxCloseUsd / stored.state.athUsd) : 0,
        strategyId: config.strategyId,
        configHash: signal.configHash,
      } : null,
    };
  }
  summary(id: string): SummaryDto {
    const portfolio = this.portfolio(id), stored = this.repository.latestSnapshot(id), result = this.repository.result(id);
    const manual = portfolio.mode === 'MANUAL' ? this.manualPosition(id) : null;
    const equity = manual ? manual.positions ? Object.values(manual.positions).reduce((a,b) => a+b,0) : null : stored?.nav?.equityCents ?? null;
    const contributed = manual ? manual.contributed : result?.metrics.contributedCents ?? null;
    return {portfolio,dataStatus:this.marketStatus(),valuationAsOf:manual?.asOf ?? (manual ? null : stored?.session ?? null),equityCents:equity,contributedCents:contributed,profitCents:equity !== null && contributed !== null ? equity-contributed : null,metrics:portfolio.mode === 'PAPER' ? result?.metrics ?? null : null,state:stored?.state ?? null,snapshot:stored?.snapshot ?? null,estimatedVolatility:stored?.estimatedVolatility ?? null,lastSignalSession:this.repository.signals(id)[0]?.session ?? null,ndxDrawdown:stored && stored.state.athUsd > 0 ? Math.max(0,1-stored.snapshot.ndxCloseUsd/stored.state.athUsd) : null};
  }
  allocations(id: string): AllocationDto {
    const portfolio = this.portfolio(id), stored = this.repository.latestSnapshot(id);
    const manual = portfolio.mode === 'MANUAL' ? this.manualPosition(id) : null;
    const positions = manual ? manual.positions : stored?.nav?.positions ?? null;
    const target = stored?.state.lastTarget ?? null;
    const total = positions ? Object.values(positions).reduce((a,b) => a+b,0) : 0;
    const weights = positions && total > 0 ? emptyPositions() : null;
    if (weights && positions) {
      const ranked = ASSETS.map((asset,index) => { const raw = positions[asset]/total*10000; weights[asset]=Math.floor(raw); return {asset,index,remainder:raw-weights[asset]}; }).sort((a,b) => b.remainder-a.remainder || a.index-b.index);
      for (let rest=10000-Object.values(weights).reduce((a,b) => a+b,0),index=0; rest>0;rest--,index++) weights[ranked[index]!.asset]++;
    }
    const targetCents = positions && target ? allocateCents(total,target) : null;
    return {positions,target,currentWeights:weights,driftBps:weights && target ? Object.fromEntries(ASSETS.map(asset => [asset,weights[asset]-target[asset]])) as WeightsBps : null,driftCents:positions && targetCents ? Object.fromEntries(ASSETS.map(asset => [asset,positions[asset]-targetCents[asset]])) as PositionsCents : null,transitCents:manual?.transit ?? stored?.nav?.transitCents ?? 0,valuationAsOf:manual?.asOf ?? (manual ? null : stored?.session ?? null)};
  }
  contributionPreview(id: string): ContributionPreviewDto {
    const portfolio = this.portfolio(id), target = this.repository.latestSnapshot(id)?.state.lastTarget ?? null;
    const manual = portfolio.mode === 'MANUAL' ? this.manualPosition(id) : null;
    const available = !!target && (!manual || !!manual.positions && manual.asOf === this.repository.latestSnapshot(id)?.session && !manual.pending);
    return {amountCents:portfolio.config.monthlyContributionCents,allocation:available ? calculateContribution(portfolio.config.monthlyContributionCents,target!,portfolio.config.contributionRiskCapBps) : null,target,policy:isNasdaq15Dca100Config(portfolio.config) ? 'DCA100' : 'DCA_SIMPLE_75',available,reason:available ? null : 'No complete valuation and strategy target available',nextSession:this.repository.latestSnapshot(id) ? this.repository.nextContributionSession(this.repository.latestSnapshot(id)!.session) : null};
  }
  private globalStrategy(portfolio: Portfolio): GlobalStrategy {
    const rows = this.repository.marketRows(), revisions = this.repository.configurations(portfolio.id), audits = this.repository.datasetAudits();
    const expectedSession = this.repository.latestExpectedSession(this.now().toISOString());
    const cached = this.globalStrategies.get(portfolio.id);
    if (cached && cached.rows === rows && cached.revisions === revisions && cached.audits === audits && cached.expectedSession === expectedSession) return cached.result;
    const result = this.computeGlobalStrategy(portfolio);
    this.globalStrategies.set(portfolio.id, { rows, revisions, audits, expectedSession, result });
    return result;
  }
  private computeGlobalStrategy(portfolio: Portfolio, injectedConfig?: StrategyConfig): GlobalStrategy {
    const now = this.now().toISOString();
    const injectedRevision = injectedConfig ? { config: injectedConfig, configHash: portfolio.configHash } : null;
    const rows = this.repository.marketRows();
    if (!rows.length || rows.some(row => row.synthetic !== portfolio.synthetic)) return {stored:null,signal:null};
    const expectedSession = this.repository.latestExpectedSession(now);
    if (!expectedSession || !portfolio.synthetic && rows.filter(row => row.complete && row.session <= expectedSession).length < 253) return {stored:null,signal:null};
    const evaluated = this.repository.marketSnapshots(now,portfolio.synthetic ? 'RESEARCH_PERMISSIVE' : 'STRICT');
    if (!evaluated.length) return {stored:null,signal:null};
    const first = evaluated[0]!.session;
    const preceding = portfolio.synthetic ? [] : this.repository.marketSnapshots(now,'RESEARCH_PERMISSIVE').filter(snapshot => snapshot.session < first);
    const configurations = injectedRevision ? [] : this.repository.configurations(portfolio.id);
    let state = {...initialState(),athUsd:Math.max(0,...this.repository.datasetAudits().filter(audit => audit.firstSession === rows[0]!.session).map(audit => audit.initialAthUsd ?? 0))};
    let stored: StoredSnapshot | null = null, signal: SignalDto | null = null;
    for (const snapshot of [...preceding,...evaluated]) {
      const revision = injectedRevision ?? configurations.filter(item => item.effectiveSession <= snapshot.session).at(-1) ?? configurations[0]!;
      const decision = decide(state,snapshot,revision.config); state = decision.state;
      if (snapshot.session < first) continue;
      stored = {portfolioId:portfolio.id,session:snapshot.session,configHash:revision.configHash,sourceRevision:snapshot.sourceRevision,state,snapshot,estimatedVolatility:decision.estimatedVolatility,simulationState:{mode:'MANUAL'},nav:null};
      if (decision.changed || !signal) signal = {id:`${revision.config.strategyVersion}:${portfolio.id}:${snapshot.session}:${hash(decision.target)}`,session:snapshot.session,target:decision.target,reasonCodes:decision.reasonCodes,configHash:revision.configHash};
    }
    return {stored,signal};
  }
  guidance(id: string): GuidanceDto {
    const portfolio = this.portfolio(id);
    const global = portfolio.mode === 'MANUAL' ? this.globalStrategy(portfolio) : null;
    const stored = global?.stored ?? (portfolio.mode === 'PAPER' ? this.repository.latestSnapshot(id) : null);
    const signal = global?.signal ?? (portfolio.mode === 'PAPER' ? this.repository.signals(id)[0] ?? null : null);
    const events = this.repository.ledger(id).filter(event => event.status === 'CONFIRMED' && event.effectiveAt <= this.now().toISOString().slice(0,10));
    const deposits = events.filter(event => event.type === 'CONTRIBUTION');
    const invested = events.find(event => event.amountCents > 0 && (event.type === 'CONTRIBUTION' && event.asset && event.asset !== 'CASH' || event.type === 'TRANSFER_CONFIRMED' && event.to && event.to !== 'CASH' || event.type === 'VALUATION' && event.asset && event.asset !== 'CASH'));
    const simulatedInvestment = portfolio.mode === 'PAPER' ? this.repository.snapshots(id).find(snapshot => snapshot.nav && ASSETS.some(asset => asset !== 'CASH' && snapshot.nav!.positions[asset] > 0))?.nav : null;
    const investmentSession = simulatedInvestment?.session ?? invested?.effectiveAt ?? null;
    const investmentBalances = simulatedInvestment?.positions ?? (investmentSession ? this.manualPosition(id,investmentSession).balances : null);
    const dayZero: GuidanceDto['dayZero'] = {plannedSession:portfolio.startSession ?? null,plannedCapitalCents:portfolio.config.initialCapitalCents,recordedSession:deposits[0]?.effectiveAt ?? null,recordedCapitalCents:deposits.length ? deposits.filter(event => event.effectiveAt === deposits[0]!.effectiveAt).reduce((sum,event) => sum+event.amountCents,0) : null,initialInvestmentConfirmed:investmentSession !== null,investmentSession,investedAmountCents:investmentBalances ? ASSETS.reduce((sum,asset) => sum+(asset === 'CASH' ? 0 : investmentBalances[asset]),0) : null};
    const manual = portfolio.mode === 'MANUAL' ? this.manualPosition(id) : null;
    const positions = manual ? manual.positions : stored?.nav?.positions ?? null;
    const target = stored?.state.lastTarget ?? null;
    const status = this.marketStatus();
    const restricted = new Set<string>();
    for (const audit of this.repository.datasetAudits()) for (const session of audit.coveredSessions ?? audit.restrictedSessions) {
      if (audit.restrictedSessions.includes(session)) restricted.add(session); else restricted.delete(session);
    }
    const dataAvailable = !!stored && (portfolio.synthetic ? status.status === 'SYNTHETIC' : status.status === 'CURRENT' && !restricted.has(stored.session)) && stored.session === status.lastSession;
    const signalExecution = signal ? this.repository.nextSession(signal.session) : null;
    let signalHandled = portfolio.mode === 'PAPER' && !!signal && !!stored && signalExecution !== null && signalExecution <= stored.session;
    if (manual && signal && target && signalExecution) {
      // A dated recorded target acknowledges the signal once; later price drift is not a new task.
      for (const session of [...new Set(events.filter(event => event.effectiveAt >= signalExecution && (event.type === 'VALUATION' || event.type === 'TRANSFER_CONFIRMED' || event.type === 'CONTRIBUTION' && event.asset && event.asset !== 'CASH')).map(event => event.effectiveAt))]) {
        const fact = this.manualPosition(id,session);
        if (!fact.positions || fact.pending || !fact.asOf) continue;
        const total = Object.values(fact.positions).reduce((a,b) => a+b,0);
        const expected = allocateCents(total,target);
        if (total > 0 && ASSETS.every(asset => Math.abs(fact.positions![asset]-expected[asset]) <= 1)) { signalHandled=true; break; }
      }
    }
    const opening = portfolio.startSession ?? stored?.session ?? null;
    const lastDeposit = deposits.filter(event => !opening || event.effectiveAt >= opening).at(-1)?.effectiveAt;
    const dueSession = opening ? this.repository.nextContributionSession(lastDeposit && lastDeposit > opening ? lastDeposit : opening) : null;
    return buildGuidance({portfolio,asOf:stored?.session ?? null,target,state:stored?.state ?? null,dataAvailable,positions,valuationCurrent:!!stored && (manual ? manual.asOf === stored.session : true),pending:manual?.pending ?? false,signal,signalHandled,executionNotBefore:stored ? this.repository.nextSession(stored.session) : null,dueSession,dayZero});
  }
  confirmGuidedSteps(id: string, input: GuidedConfirmationInput): GuidedConfirmationResult {
    if (!input || typeof input.effectiveAt !== 'string') throw new ApplicationError('INVALID_DATE','Expected a real ISO date YYYY-MM-DD');
    date(input.effectiveAt);
    const effectiveAt = input.effectiveAt;
    if (effectiveAt > this.now().toISOString().slice(0,10)) throw new ApplicationError('FUTURE_CONFIRMATION','A manual confirmation cannot be future dated');
    return this.repository.transaction(() => {
      const portfolio = this.portfolio(id);
      if (portfolio.mode !== 'MANUAL') throw new ApplicationError('MANUAL_ONLY','Guided confirmations are available only in MANUAL mode',409);
      const guidance = this.guidance(id), kind = guidance.kind;
      if (kind !== 'INITIAL_INVESTMENT' && kind !== 'REBALANCE' && kind !== 'DCA') throw new ApplicationError('GUIDANCE_NOT_CONFIRMABLE','Only initial investment, rebalance or DCA guidance can be confirmed',409);
      if (!guidance.executionNotBefore || effectiveAt < guidance.executionNotBefore) throw new ApplicationError('EXECUTION_TOO_EARLY','Guided steps cannot be confirmed before executionNotBefore',409);
      if (guidance.amountCents === null) throw new ApplicationError('GUIDANCE_NOT_CONFIRMABLE','Guidance has no confirmable amount',409);
      const operationPrefix = `guided:${id}:${effectiveAt}:${kind}:${hash({portfolio:id,kind,signal:guidance.signalId,asOf:guidance.asOf,execution:guidance.executionNotBefore,amount:guidance.amountCents,allocation:guidance.allocation,transfers:guidance.transfers,effectiveAt})}:`;
      const previous = this.repository.ledger(id).filter(event => event.idempotencyKey.startsWith(operationPrefix));
      if (previous.length) return {kind,recordedEvents:previous.length};
      let recordedEvents = 0;
      const save = (event: LedgerInput): string => {
        const saved = this.recordLedgerEvent(id,event);
        if (!saved.duplicate) recordedEvents++;
        return saved.id;
      };
      const directContribution = kind === 'DCA' || kind === 'INITIAL_INVESTMENT' && !guidance.dayZero.recordedSession;
      if (directContribution) for (const asset of ASSETS) {
        const amountCents = guidance.allocation?.[asset] ?? 0;
        if (amountCents > 0) save({idempotencyKey:`${operationPrefix}contribution:${asset}`,type:'CONTRIBUTION',effectiveAt,amountCents,asset});
      }
      const transfers = directContribution ? [] : guidance.transfers.length ? guidance.transfers : guidance.allocation ? ASSETS.filter(asset => asset !== 'CASH' && guidance.allocation![asset] > 0).map(asset => ({from:'CASH' as const,to:asset,amountCents:guidance.allocation![asset]})) : [];
      const opening = kind === 'REBALANCE' ? this.manualPosition(id) : null;
      const finalBalances = opening ? {...opening.balances} : null;
      const touched = new Set<string>();
      for (const [index,transfer] of transfers.entries()) {
        const requestId = save({idempotencyKey:`${operationPrefix}request:${index}`,type:'TRANSFER_REQUESTED',effectiveAt,amountCents:transfer.amountCents,from:transfer.from,to:transfer.to});
        save({idempotencyKey:`${operationPrefix}confirmation:${index}`,type:'TRANSFER_CONFIRMED',effectiveAt,amountCents:transfer.amountCents,from:transfer.from,to:transfer.to,relatedEvent:requestId});
        touched.add(transfer.from); touched.add(transfer.to);
        if (finalBalances) { finalBalances[transfer.from] -= transfer.amountCents; finalBalances[transfer.to] += transfer.amountCents; }
      }
      if (opening && finalBalances && this.manualPosition(id).positions === null) {
        for (const asset of ASSETS) if (!touched.has(asset) && finalBalances[asset] > 0) save({idempotencyKey:`${operationPrefix}valuation:${asset}`,type:'VALUATION',effectiveAt,amountCents:finalBalances[asset],asset});
      }
      return {kind,recordedEvents};
    });
  }
  signals(id: string, pagination: {offset:number;limit:number}): Page<SignalDto> {
    this.portfolio(id);
    if (!Number.isSafeInteger(pagination.offset) || pagination.offset < 0 || !Number.isSafeInteger(pagination.limit) || pagination.limit < 1 || pagination.limit > 500) throw new ApplicationError('INVALID_PAGE','offset >= 0 and limit 1..500 required');
    const signals = this.repository.signals(id);
    return {items:signals.slice(pagination.offset,pagination.offset+pagination.limit),total:signals.length,...pagination};
  }
  transferPlans(id: string): PlanDto[] {
    const portfolio = this.portfolio(id), plans = this.repository.plans(id);
    if (portfolio.mode === 'PAPER') return plans;
    const manual = this.manualPosition(id);
    return plans.map(plan => {
      if (plan.superseded) return plan;
      if (manual.pending) return {...plan,current:manual.positions,target:null,transfers:[],status:'BLOCKED_PENDING',blockedReason:'A requested transfer has no complete confirmation or final destination/amount; current balances are not a projected executable position. Confirmed movements cannot be cancelled automatically'};
      if (!manual.positions || manual.asOf !== this.repository.latestSnapshot(id)?.session) return {...plan,current:null,target:null,transfers:[],status:'DATA_UNAVAILABLE',blockedReason:'Consistent balances for the strategy valuation date are missing or stale'};
      return {...buildTransferPlan(manual.positions,this.repository.signals(id).find(signal => signal.id === plan.signalId)!.target,manual.asOf!),id:plan.id,signalId:plan.signalId,superseded:false};
    });
  }
  performance(id: string, range: {start?:string;end?:string;scope?:'PORTFOLIO'|'RESEARCH'} = {}): PerformanceDto {
    const portfolio = this.portfolio(id);
    if (range.start) date(range.start); if (range.end) date(range.end);
    if (range.start && range.end && range.start > range.end) throw new ApplicationError('INVALID_RANGE','start must be <= end');
    if (range.scope !== undefined && !['PORTFOLIO','RESEARCH'].includes(range.scope)) throw new ApplicationError('INVALID_SCOPE','Use PORTFOLIO or RESEARCH');
    if (range.scope === 'RESEARCH') {
      const rows = this.repository.marketRows().filter(row => row.complete && row.session <= (this.repository.latestExpectedSession(this.now().toISOString()) ?? this.now().toISOString().slice(0,10)));
      const warnings = ['Backtest de investigación con capital, aportación y configuración actuales sobre todo el histórico descargado. No representa inversión personal anterior al día cero ni ejecución real.',...this.repository.datasetAudits().flatMap(audit => audit.warnings),...(rows.some(row => row.synthetic) ? ['SYNTHETIC: datos sintéticos, no inversión real ni cotización en vivo.'] : [])];
      if (!rows.length) return {scope:'RESEARCH',nav:[],metrics:null,comparators:[],warnings:[...warnings,'No complete performance history available']};
      if (portfolio.config.initialCapitalCents === 0) return {scope:'RESEARCH',nav:[],metrics:null,comparators:[],warnings:[...warnings,'El capital inicial es cero: no hay base positiva para normalizar un backtest de inversión.']};
      const seed = {...initialState(),athUsd:Math.max(0,...this.repository.datasetAudits().filter(audit => audit.firstSession === rows[0]!.session).map(audit => audit.initialAthUsd ?? 0))};
      const run = (strategy: 'V3_SIMPLE_75' | PerformanceDto['comparators'][number]['strategy']) => {
        const n15 = isNasdaq15Config(portfolio.config);
        const result = simulate(rows,{strategy:n15 && portfolio.config.strategyId === NASDAQ15_DCA100_STRATEGY_ID && strategy === 'V3_N15' ? 'V3_N15_FROZEN_20261210' : strategy,execution:n15 ? {additionalTransitSessions:4,feeBps:10} : {additionalTransitSessions:0,feeBps:0},config:portfolio.config,warmup:'RESEARCH_PERMISSIVE',initialState:seed});
        const nav = this.windowNav(result.nav,range);
        return {strategy,nav,metrics:calculateMetrics(nav)};
      };
      const primary = run(isNasdaq15Config(portfolio.config) ? 'V3_N15' : 'V3_SIMPLE_75');
      return {scope:'RESEARCH',nav:primary.nav,metrics:primary.nav.length ? primary.metrics : null,comparators:(['V3_SIMPLE_75','V3_SMART','V3_NO_FLOWS','CONTROL_50_50','WORLD_BH','SP500_BH','NASDAQ_BH'] as const).map(run),warnings};
    }
    const fullNav = this.repository.snapshots(id).flatMap(snapshot => snapshot.nav ? [snapshot.nav] : []);
    const nav = this.windowNav(fullNav,range);
    const available = portfolio.mode === 'PAPER' && nav.length > 0;
    const comparators = available ? this.comparatorHistory(portfolio,fullNav[0]!.session,fullNav.at(-1)!.session).map(result => {
      const series = this.windowNav(result.nav,range);
      return {...result,nav:series,metrics:calculateMetrics(series)};
    }) : [];
    return {scope:'PORTFOLIO',nav:available ? nav : [],metrics:available ? calculateMetrics(nav) : null,comparators,warnings:[...(portfolio.synthetic ? ['SYNTHETIC data; not a historical or live investment result'] : []),...(!available ? ['No complete performance history available'] : [])]};
  }
  private windowNav(points: readonly NavPoint[], range: {start?:string;end?:string}): NavPoint[] {
    const selected = points.filter(point => (!range.start || point.session >= range.start) && (!range.end || point.session <= range.end));
    const base = selected[0]?.nav;
    return base ? selected.map(point => ({...point,nav:point.nav/base})) : [];
  }
  private comparatorHistory(portfolio: Portfolio, start: string, end: string): PerformanceDto['comparators'] {
    const history = this.repository.configurations(portfolio.id);
    const rows = this.repository.marketRows().filter(row => row.complete && row.session <= end);
    const seed = {...initialState(),athUsd:Math.max(0,...this.repository.datasetAudits().filter(audit => audit.firstSession === rows[0]!.session).map(audit => audit.initialAthUsd ?? 0))};
    return (['V3_SIMPLE_75','V3_SMART','V3_NO_FLOWS','V3_N15','CONTROL_50_50','WORLD_BH','SP500_BH','NASDAQ_BH'] as const).map(strategy => {
      const n15 = strategy === 'V3_N15';
      const result = simulate(rows,{strategy,execution:{additionalTransitSessions:0,feeBps:0},config:n15 ? createStrategyConfig('V3_N15',history[0]!.config.initialCapitalCents,history[0]!.config.monthlyContributionCents) : history[0]!.config,configSchedule:history.map(revision => ({effectiveSession:revision.effectiveSession,config:n15 ? createStrategyConfig('V3_N15',revision.config.initialCapitalCents,revision.config.monthlyContributionCents) : revision.config})),start,end,warmup:portfolio.synthetic ? 'RESEARCH_PERMISSIVE' : 'STRICT',initialState:seed});
      return {strategy,nav:result.nav,metrics:result.metrics};
    });
  }
  ledgerEvents(id: string): LedgerRecord[] {
    this.portfolio(id);
    const events = this.repository.ledger(id);
    const confirmedRequests = new Set(events.filter(event => event.type === 'TRANSFER_CONFIRMED').map(event => event.relatedEvent));
    return events.map(event => event.type === 'TRANSFER_REQUESTED' && confirmedRequests.has(event.id)
      ? {...event,status:'CONFIRMED'} : event);
  }
  updateLedgerEvent(id: string, eventId: string, input: LedgerEditInput): {id:string} {
    if (!input || typeof input.effectiveAt !== 'string') throw new ApplicationError('INVALID_DATE','Expected a real ISO date YYYY-MM-DD');
    date(input.effectiveAt); money(input.amountCents);
    if (input.effectiveAt > this.now().toISOString().slice(0,10)) throw new ApplicationError('FUTURE_CONFIRMATION','A manual confirmation cannot be future dated');
    return this.repository.transaction(() => {
      const portfolio = this.portfolio(id);
      if (portfolio.mode !== 'MANUAL') throw new ApplicationError('MANUAL_ONLY','Ledger editing is available only in MANUAL mode',409);
      const events = this.repository.ledger(id), current = events.find(event => event.id === eventId);
      if (!current) throw new ApplicationError('EVENT_NOT_FOUND',`Ledger event ${eventId} not found`,404);
      if (current.type !== 'VALUATION' && input.amountCents === 0) throw new ApplicationError('INVALID_AMOUNT','Contributions and transfers require a positive integer amount');
      const updated = events.map(event => event.id === eventId ? {...event,effectiveAt:input.effectiveAt,amountCents:input.amountCents} : event);
      this.validateLedgerHistory(updated);
      this.repository.replaceLedger(id,updated);
      return {id:current.id};
    });
  }
  private validateLedgerHistory(events: readonly LedgerRecord[]): void {
    const ordered = [...events].sort((a,b) => a.effectiveAt.localeCompare(b.effectiveAt));
    const requests = new Map<string,LedgerRecord>(), confirmed = new Set<string>(), balances = emptyPositions();
    for (const event of ordered) {
      money(event.amountCents);
      if (event.type !== 'VALUATION' && event.amountCents === 0) throw new ApplicationError('INVALID_AMOUNT','Contributions and transfers require a positive integer amount');
      if (event.type === 'TRANSFER_REQUESTED') requests.set(event.id,event);
      if (event.type === 'TRANSFER_CONFIRMED') {
        const requested = event.relatedEvent ? requests.get(event.relatedEvent) : undefined;
        if (!requested || requested.from !== event.from || requested.to && requested.to !== event.to || requested.effectiveAt > event.effectiveAt || confirmed.has(event.relatedEvent!)) throw new ApplicationError('INVALID_CONFIRMATION','Requested transfer missing, incompatible, posterior, or already confirmed',409);
        confirmed.add(event.relatedEvent!);
      }
      if (event.status === 'PENDING') continue;
      if (event.type === 'CONTRIBUTION') balances[event.asset ?? 'CASH'] += event.amountCents;
      if (event.type === 'VALUATION' && event.asset) balances[event.asset] = event.amountCents;
      if (event.type === 'TRANSFER_CONFIRMED' && event.from && event.to) { balances[event.from] -= event.amountCents; balances[event.to] += event.amountCents; }
      if (!ASSETS.every(asset => Number.isSafeInteger(balances[asset]) && balances[asset] >= 0) || !Number.isSafeInteger(Object.values(balances).reduce((a,b) => a+b,0))) throw new ApplicationError('INVALID_BALANCE','Ledger would create an unsafe or negative balance',409);
    }
  }
  private manualPosition(id: string, effectiveAt?: string): {positions:PositionsCents|null;balances:PositionsCents;asOf:string|null;contributed:number|null;pending:boolean;transit:number} {
    const events = this.repository.ledger(id).filter(event => !effectiveAt || event.effectiveAt <= effectiveAt), positions = emptyPositions();
    const valuationDates: Partial<Record<typeof ASSETS[number],string>> = {};
    let asOf: string | null = null, contributed = 0, transit = 0;
    const confirmed = new Set(events.filter(event => event.type === 'TRANSFER_CONFIRMED').map(event => event.relatedEvent));
    for (const event of events) {
      if (event.status === 'PENDING') continue;
      asOf = event.effectiveAt > (asOf ?? '') ? event.effectiveAt : asOf;
      if (event.type === 'CONTRIBUTION') { const asset = event.asset ?? 'CASH'; positions[asset] += event.amountCents; contributed += event.amountCents; valuationDates[asset]=event.effectiveAt; }
      if (event.type === 'VALUATION' && event.asset) { positions[event.asset] = event.amountCents; valuationDates[event.asset]=event.effectiveAt; }
      if (event.type === 'TRANSFER_CONFIRMED' && event.from && event.to) { positions[event.from] -= event.amountCents; positions[event.to] += event.amountCents; valuationDates[event.from]=event.effectiveAt; valuationDates[event.to]=event.effectiveAt; }
    }
    const pending = events.some(event => event.type === 'TRANSFER_REQUESTED' && !confirmed.has(event.id));
    const valid = asOf !== null && ASSETS.every(asset => Number.isSafeInteger(positions[asset]) && positions[asset] >= 0 && (positions[asset] === 0 || valuationDates[asset] === asOf));
    return {positions:valid ? positions : null,balances:positions,asOf:valid ? asOf : null,contributed:events.some(event => event.type === 'CONTRIBUTION') ? contributed : null,pending,transit};
  }
  recordLedgerEvent(id: string, event: LedgerInput): {id:string;duplicate:boolean} {
    const portfolio = this.portfolio(id);
    if (portfolio.mode !== 'MANUAL') throw new ApplicationError('MANUAL_ONLY','Ledger confirmations are available only in MANUAL mode',409);
    if (!event || !['CONTRIBUTION','VALUATION','TRANSFER_REQUESTED','TRANSFER_CONFIRMED'].includes(event.type) || !event.idempotencyKey?.trim() || event.idempotencyKey.length > 200) throw new ApplicationError('INVALID_EVENT','Valid event type and idempotencyKey required');
    money(event.amountCents); date(event.effectiveAt);
    if (event.effectiveAt > this.now().toISOString().slice(0,10)) throw new ApplicationError('FUTURE_CONFIRMATION','A manual confirmation cannot be future dated');
    for (const asset of [event.asset,event.from,event.to]) if (asset && !ASSETS.includes(asset)) throw new ApplicationError('INVALID_ASSET','Unknown asset');
    if (event.units !== undefined && !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(event.units)) throw new ApplicationError('INVALID_UNITS','Units must be a non-negative exact decimal string');
    if (event.isin !== undefined && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(event.isin)) throw new ApplicationError('INVALID_ISIN','ISIN format is invalid');
    if (event.units !== undefined && !event.isin) throw new ApplicationError('ISIN_REQUIRED','Unit confirmations require the fund ISIN');
    if (event.type === 'VALUATION' && !event.asset) throw new ApplicationError('ASSET_REQUIRED','A valuation needs an asset and dated balance');
    if (event.type.startsWith('TRANSFER') && (!event.from || event.from === event.to)) throw new ApplicationError('INVALID_TRANSFER','Transfer requires a source distinct from destination');
    if (event.type === 'TRANSFER_CONFIRMED' && (!event.to || !event.relatedEvent)) throw new ApplicationError('CONFIRMATION_REQUIRED','Confirmed transfer needs destination and requested event id');
    return this.repository.transaction(() => {
      const events = this.repository.ledger(id), duplicate = events.find(item => item.idempotencyKey === event.idempotencyKey);
      if (duplicate) {
        const {id:ignored,portfolioId,status,configHash:ignoredHash,sourceRevision,...original} = duplicate;
        if (hash(original) !== hash(event)) throw new ApplicationError('IDEMPOTENCY_CONFLICT','Idempotency key already has a different payload',409);
        return {id:duplicate.id,duplicate:true};
      }
      if (event.type === 'TRANSFER_CONFIRMED') {
        const requested = events.find(item => item.id === event.relatedEvent && item.type === 'TRANSFER_REQUESTED');
        if (!requested || requested.from !== event.from || requested.to && requested.to !== event.to || requested.effectiveAt > event.effectiveAt || events.some(item => item.relatedEvent === event.relatedEvent && item.type === 'TRANSFER_CONFIRMED')) throw new ApplicationError('INVALID_CONFIRMATION','Requested transfer missing, incompatible, or already confirmed',409);
        const position = this.manualPosition(id,event.effectiveAt).balances;
        if (!Number.isSafeInteger(position[event.from!]) || position[event.from!] < event.amountCents) throw new ApplicationError('INSUFFICIENT_BALANCE','Confirmed source balance is missing or insufficient',409);
      }
      const record: LedgerRecord = {...event,id:globalThis.crypto.randomUUID(),portfolioId:id,status:event.type === 'TRANSFER_REQUESTED' ? 'PENDING' : 'CONFIRMED',configHash:portfolio.configHash,sourceRevision:'MANUAL'};
      this.repository.saveLedger(record);
      const balances = emptyPositions();
      for (const fact of this.repository.ledger(id)) {
        if (fact.status === 'PENDING') continue;
        if (fact.type === 'CONTRIBUTION') balances[fact.asset ?? 'CASH'] += fact.amountCents;
        if (fact.type === 'VALUATION' && fact.asset) balances[fact.asset] = fact.amountCents;
        if (fact.type === 'TRANSFER_CONFIRMED' && fact.from && fact.to) { balances[fact.from] -= fact.amountCents; balances[fact.to] += fact.amountCents; }
        if (!ASSETS.every(asset => Number.isSafeInteger(balances[asset]) && balances[asset] >= 0) || !Number.isSafeInteger(Object.values(balances).reduce((a,b) => a+b,0))) throw new ApplicationError('INVALID_BALANCE','Ledger would create an unsafe or negative balance',409);
      }
      return {id:record.id,duplicate:false};
    });
  }
  importRows(rows: readonly MarketRow[], audit?: DatasetAudit): {imported:number} {
    if (!Array.isArray(rows) || rows.length === 0) throw new ApplicationError('EMPTY_DATASET','Dataset must contain market rows');
    const sessions = new Set<string>();
    for (const row of rows) {
      date(row.session);
      if (this.repository.latestExpectedSession(`${row.session}T23:59:59.999Z`) !== row.session) throw new ApplicationError('INVALID_SESSION',`Not a complete NYSE session date: ${row.session}`);
      if (sessions.has(row.session)) throw new ApplicationError('DUPLICATE_SESSION',`Duplicate session ${row.session}`); sessions.add(row.session);
      if (![row.ndxCloseUsd,row.worldEur,row.sp500Eur,row.nasdaqEur,...(row.worldTrendEur === undefined ? [] : [row.worldTrendEur]),...(row.cashIndexEur === undefined ? [] : [row.cashIndexEur])].every(value => Number.isFinite(value) && value > 0) || (row.monthlyFlowCents !== undefined && (!Number.isSafeInteger(row.monthlyFlowCents) || row.monthlyFlowCents < 0)) || !row.source || !row.sourceRevision || !Number.isFinite(Date.parse(row.fetchedAt)) || typeof row.complete !== 'boolean' || typeof row.synthetic !== 'boolean') throw new ApplicationError('INVALID_MARKET_ROW',`Invalid market row ${row.session}`);
    }
    return this.repository.transaction(() => {
      if (audit) this.repository.saveDatasetAudit({...audit,coveredSessions:rows.map(row => row.session)});
      return {imported:this.repository.saveMarketRows(rows)};
    });
  }
  runDaily(id: string, options: {replay?:boolean} = {}): DailyRunResult {
    try { return this.repository.transaction(() => this.process(id,options.replay ?? false)); }
    catch (error) { this.recordJobFailure(`daily:${id}:${this.now().toISOString()}`,error instanceof Error ? error.message : 'Daily job failed'); throw error; }
  }
  replay(id: string): DailyRunResult { return this.runDaily(id,{replay:true}); }
  private process(id: string, replacing: boolean): DailyRunResult {
    const portfolio = this.portfolio(id), now = this.now().toISOString();
    const rows = this.repository.marketRows().filter(row => row.complete && row.session <= (this.repository.latestExpectedSession(now) ?? now.slice(0,10)));
    const rowsBySession = new Map(rows.map(row => [row.session,row]));
    if (!rows.length) throw new ApplicationError('DATA_UNAVAILABLE','No complete market data; import or download a verified dataset',409);
    if (!portfolio.synthetic && rows.some(row => row.synthetic)) throw new ApplicationError('SYNTHETIC_DATA','Synthetic data cannot run a real PAPER/MANUAL portfolio',409);
    if (portfolio.synthetic && rows.some(row => !row.synthetic)) throw new ApplicationError('MIXED_DATA','Demo portfolios require a separately labelled synthetic dataset',409);
    const restrictedSessions = new Set<string>();
    for (const audit of this.repository.datasetAudits()) {
      const restricted = new Set(audit.restrictedSessions);
      for (const session of audit.coveredSessions ?? audit.restrictedSessions) {
        if (restricted.has(session)) restrictedSessions.add(session);
        else restrictedSessions.delete(session);
      }
    }
    if (!portfolio.synthetic && [...restrictedSessions].some(session => session >= (portfolio.startSession ?? '0000-01-01') && session <= rows.at(-1)!.session)) throw new ApplicationError('RESEARCH_ONLY_DATA','A requested production session uses unreconciled NDX or reconstructed historical data; use the explicit research backtest instead',409);
    if (!portfolio.synthetic && !replacing && rows.at(-1)!.session !== this.repository.latestExpectedSession(now)) {
      throw new ApplicationError('STALE_MARKET_DATA','The latest complete common market session is missing; no state or signals were changed',409);
    }
    const previous = this.repository.snapshots(id), last = replacing ? null : previous.at(-1)?.session ?? null;
    if (!replacing && previous.some(snapshot => rowsBySession.get(snapshot.session)?.sourceRevision !== snapshot.sourceRevision)) throw new ApplicationError('REPLAY_REQUIRED','Historical data revision changed; explicit replay is required',409);
    const run: StoredRun = {snapshots:[],ledger:[],signals:[],plans:[],result:null};
    let snapshots: StoredSnapshot[];
    const seed = {...initialState(),athUsd:Math.max(0,...this.repository.datasetAudits().filter(audit => audit.firstSession === rows[0]!.session).map(audit => audit.initialAthUsd ?? 0))};
    if (portfolio.mode === 'PAPER') {
      const history = this.repository.configurations(id);
      const result = simulate(rows,{strategy:isNasdaq15Config(history.at(-1)!.config) ? 'V3_N15' : 'V3_SIMPLE_75',execution:{additionalTransitSessions:0,feeBps:0},config:history[0]!.config,configSchedule:history.map(revision => ({effectiveSession:revision.effectiveSession,config:revision.config})),start:portfolio.startSession,warmup:portfolio.synthetic ? 'RESEARCH_PERMISSIVE' : 'STRICT',initialState:seed});
      run.result = result;
      snapshots = result.frames.map((frame,index) => ({portfolioId:id,session:frame.session,configHash:frame.configHash,sourceRevision:rowsBySession.get(frame.session)!.sourceRevision,state:frame.decision.state,snapshot:frame.snapshot,estimatedVolatility:frame.decision.estimatedVolatility,simulationState:frame.simulationState,nav:result.nav[index]!}));
      if (!snapshots.length) throw new ApplicationError('DATA_UNAVAILABLE','No eligible session at or after portfolio opening date with sufficient warmup',409);
    } else {
      let state = seed;
      const manual = this.manualPosition(id);
      snapshots = [];
      const evaluated = this.repository.marketSnapshots(now,portfolio.synthetic ? 'RESEARCH_PERMISSIVE' : 'STRICT');
      const preceding = portfolio.synthetic || !evaluated.length ? [] : this.repository.marketSnapshots(now,'RESEARCH_PERMISSIVE').filter(snapshot => snapshot.session < evaluated[0]!.session);
      const configurations = this.repository.configurations(id);
      for (const snapshot of [...preceding,...evaluated]) {
        const revision = configurations.filter(item => item.effectiveSession <= snapshot.session).at(-1)!;
        const decision = decide(state,snapshot,revision.config); state = decision.state;
        if (snapshot.session < (portfolio.startSession ?? '0000-01-01')) continue;
        snapshots.push({portfolioId:id,session:snapshot.session,configHash:revision.configHash,sourceRevision:rowsBySession.get(snapshot.session)!.sourceRevision,state,snapshot,estimatedVolatility:decision.estimatedVolatility,simulationState:{mode:'MANUAL',valuationAsOf:manual.asOf,pending:manual.pending},nav:null});
      }
      if (!snapshots.length && evaluated.length && portfolio.startSession && portfolio.startSession > evaluated.at(-1)!.session) {
        this.repository.saveJob({id:`daily:${id}:${now}`,portfolioId:id,status:'SUCCESS',error:null,at:now});
        return {processed:0,lastSession:null};
      }
    }
    if (!snapshots.length) throw new ApplicationError('DATA_UNAVAILABLE','No eligible session at or after portfolio opening date',409);
    const snapshotsBySession = new Map(snapshots.map(snapshot => [snapshot.session,snapshot]));
    if (!replacing && portfolio.mode === 'PAPER' && previous.some(old => {
      const current = snapshotsBySession.get(old.session);
      return !current || hash(old.state) !== hash(current.state) || hash(old.nav) !== hash(current.nav);
    })) throw new ApplicationError('REPLAY_REQUIRED','Historical inputs changed the recorded state or NAV; explicit replay is required',409);
    const fresh = snapshots.filter(snapshot => !last || snapshot.session > last);
    if (portfolio.mode === 'PAPER') run.result!.executions.forEach((execution,index) => {
      if (last && execution.session <= last || !execution.kind.startsWith('BUY:') && !execution.kind.startsWith('SELL:')) return;
      const asset = execution.kind.split(':')[1] as typeof ASSETS[number];
      const snapshot = snapshotsBySession.get(execution.session)!;
      const bought = execution.kind.startsWith('BUY:');
      (run.ledger as LedgerRecord[]).push({id:`${id}:execution:${index}`,portfolioId:id,idempotencyKey:`execution:${index}`,type:'TRANSFER_CONFIRMED',effectiveAt:execution.session,asset,from:bought ? 'CASH' : asset,to:bought ? asset : 'CASH',amountCents:execution.amountCents,relatedEvent:execution.signalSession ?? undefined,status:'CONFIRMED',configHash:snapshot.configHash,sourceRevision:snapshot.sourceRevision});
    });
    (run.snapshots as StoredSnapshot[]).push(...fresh);
    let priorTarget = last ? previous.at(-1)?.state.lastTarget : null;
    for (const snapshot of fresh) {
      const target = snapshot.state.lastTarget!;
      const signalId = `${portfolio.config.strategyVersion}:${id}:${snapshot.session}:${hash(target)}`;
      const changed = portfolio.mode === 'PAPER' ? run.result!.signals.some(signal => signal.session === snapshot.session) : !priorTarget || hash(priorTarget) !== hash(target);
      const reasonCodes = portfolio.mode === 'PAPER' ? run.result!.signals.find(signal => signal.session === snapshot.session)?.reasonCodes ?? [] : ['MANUAL_STRATEGY_TARGET'];
      if (changed) {
        const signal: SignalDto = {id:signalId,session:snapshot.session,target,reasonCodes,configHash:snapshot.configHash};
        (run.signals as SignalDto[]).push(signal);
        const manual = portfolio.mode === 'MANUAL' ? this.manualPosition(id) : null;
        const blocked = manual && (manual.pending || !manual.positions || manual.asOf !== snapshot.session);
        const plan: PlanDto = manual && blocked
          ? {id:`plan:${signalId}`,signalId,superseded:false,current:manual.pending ? manual.positions : null,target:null,transfers:[],valuationAsOf:snapshot.session,status:manual.pending ? 'BLOCKED_PENDING' : 'DATA_UNAVAILABLE',blockedReason:manual.pending ? 'Requested transfer has no final confirmation; destination/amount may be unknown, no executable transfers calculated and no cancellation presumed' : 'Missing consistent balances at the strategy valuation date'}
          : {...buildTransferPlan(manual?.positions ?? snapshot.nav!.positions,target,manual?.asOf ?? snapshot.session),id:`plan:${signalId}`,signalId,superseded:false};
        (run.plans as PlanDto[]).push(plan);
      }
      if (portfolio.mode === 'PAPER' && (snapshot.nav!.externalFlowCents > 0 || snapshot.session === snapshots[0]!.session)) {
        const initial = snapshot.session === snapshots[0]!.session;
        const amountCents = initial ? this.repository.configurations(id)[0]!.config.initialCapitalCents : snapshot.nav!.externalFlowCents;
        const key = initial ? 'initial-capital' : `monthly:${snapshot.session.slice(0,7)}`;
        (run.ledger as LedgerRecord[]).push({id:`${id}:${key}`,portfolioId:id,idempotencyKey:key,type:'CONTRIBUTION',effectiveAt:snapshot.session,amountCents,status:'CONFIRMED',configHash:snapshot.configHash,sourceRevision:snapshot.sourceRevision});
      }
      priorTarget = target;
    }
    if (fresh.length || replacing) {
      for (const plan of run.plans) plan.superseded = plan.signalId !== run.signals.at(-1)?.id;
      for (const plan of this.repository.plans(id)) if (!plan.superseded && fresh.some(snapshot => snapshot.session > plan.valuationAsOf) && run.signals.length) this.repository.savePlan(id,{...plan,superseded:true},portfolio.configHash,rows.at(-1)!.sourceRevision);
      this.repository.commitRun(id,run,replacing);
    }
    this.repository.saveJob({id:`daily:${id}:${now}`,portfolioId:id,session:snapshots.at(-1)?.session,status:'SUCCESS',error:null,at:now});
    return {processed:fresh.length,lastSession:snapshots.at(-1)?.session ?? last};
  }
  recordJobFailure(jobId: string, error: string): void { this.repository.saveJob({id:jobId,status:'FAILED',error,at:this.now().toISOString()}); }
}
