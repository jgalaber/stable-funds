import type { Core, SessionDate, SignalDto, StrategyState, WeightsBps } from '@stable-funds/contracts';

export interface V3SignalDetail {
  session: SessionDate;
  target: WeightsBps;
  reasonCodes: readonly string[];
  volatility: number | null;
  correctionStage: StrategyState['correctionStage'];
  structuralLock: boolean;
  nasdaqWeak?: boolean;
  selectedCore: Core;
  ndxCloseUsd: number;
  ndxSma200Usd: number;
  ndxDrawdown: number;
  strategyId: string;
  configHash: string;
}

/** Operational core output (V3 is the legacy storage key) supplied by the application adapter; core never evaluates the frozen engine. */
export interface V3Evaluation {
  asOf: string | null;
  target: WeightsBps | null;
  signal: SignalDto | null;
  executionNotBefore: string | null;
  nextContributionSession: string | null;
  dataStatus: 'CURRENT' | 'STALE' | 'UNAVAILABLE';
  signalDetail: V3SignalDetail | null;
}
