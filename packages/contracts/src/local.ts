import type { MarketRow, Portfolio } from './index.js';
import type { ConfigurationRevision, DatasetAudit, LedgerRecord } from './repository.js';

/** Portable authoritative inputs; PAPER executions and other derived data are rebuilt. */
export interface LocalBackup {
  format: 'stable-funds-local';
  version: 1;
  exportedAt: string;
  portfolios: Portfolio[];
  configurations: { portfolioId: string; revisions: ConfigurationRevision[] }[];
  ledger: LedgerRecord[];
  market: { rows: MarketRow[]; audits: DatasetAudit[] };
}
export type LocalPersonalInputs = Pick<LocalBackup, 'portfolios' | 'configurations' | 'ledger'>;
export type LocalMarketInputs = LocalBackup['market'];
