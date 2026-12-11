import type { SignalDto, WeightsBps } from '@stable-funds/contracts';

/** Operational V3 output supplied by the application adapter; core never evaluates the frozen engine. */
export interface V3Evaluation {
  asOf: string | null;
  target: WeightsBps | null;
  signal: SignalDto | null;
  executionNotBefore: string | null;
  nextContributionSession: string | null;
  dataStatus: 'CURRENT' | 'STALE' | 'UNAVAILABLE';
}
