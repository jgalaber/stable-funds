import { NASDAQ15_CONFIG } from '@stable-funds/domain';
import type { Nasdaq15ResearchDataset } from '@stable-funds/infrastructure/market';
import { EXECUTION_MODELS, replay, type SimulationReplayResult } from './simulation.js';

export interface Nasdaq15ParityAudit {
  comparableSessions: number;
  mismatches: readonly { session: string; expected: unknown; actual: unknown }[];
}

/** Replays the same shared engine; frozen targets are used only to audit parity, never to bypass it. */
export function replayNasdaq15Research(data: Nasdaq15ResearchDataset): SimulationReplayResult {
  return replay(data.rows, {
    strategy: 'V3_N15', execution: EXECUTION_MODELS.TRANSIT_4,
    config: NASDAQ15_CONFIG, warmup: 'RESEARCH_PERMISSIVE', frozenTargets: data.expectedTargets,
  });
}

export function auditNasdaq15Parity(result: SimulationReplayResult, expectedTargets: Nasdaq15ResearchDataset['expectedTargets']): Nasdaq15ParityAudit {
  const expected = new Map(expectedTargets.filter(target => target.session >= '2001-01-01').map(target => [target.session, target.weights]));
  const mismatches: Nasdaq15ParityAudit['mismatches'][number][] = [];
  for (const frame of result.frames) {
    const target = expected.get(frame.session);
    if (target && Object.entries(target).some(([asset, weight]) => frame.computedTarget[asset as keyof typeof target] !== weight)) {
      mismatches.push({ session: frame.session, expected: target, actual: frame.computedTarget });
    }
  }
  return { comparableSessions: expected.size, mismatches };
}
