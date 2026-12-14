import { V9_CONFIG } from '@stable-funds/domain';
import { GLOBAL_PORTFOLIO_ID, type GlobalBlock, type GlobalConfig, type GlobalState, type Instrument } from './types.js';

// V3 and config.v3 are stable storage keys for the frozen V9 core, not engine selectors.
export const GLOBAL_WEIGHTS_V1_BPS: Readonly<Record<GlobalBlock, number>> = Object.freeze({ V3: 6000, STOCK: 1800, HEALTHCARE: 1000, GOLD: 1000, EUROPE: 0, EMERGING_MARKETS: 0, BITCOIN: 200 });
export const GLOBAL_WEIGHTS_BPS: Readonly<Record<GlobalBlock, number>> = Object.freeze({ V3: 6000, STOCK: 1300, HEALTHCARE: 500, GOLD: 1000, EUROPE: 500, EMERGING_MARKETS: 500, BITCOIN: 200 });
export const GLOBAL_ALLOCATION_OPTIONS = Object.freeze([
  Object.freeze({ version: 'V1' as const, label: 'Original', description: 'Mantiene la distribución anterior entre núcleo, stock picking, salud, oro y bitcoin.', weightsBps: GLOBAL_WEIGHTS_V1_BPS }),
  Object.freeze({ version: 'V2' as const, label: 'Diversificación geográfica', description: 'Reduce stock picking y salud; añade asignaciones separadas a Europa y mercados emergentes sin cambiar V9.', weightsBps: GLOBAL_WEIGHTS_BPS }),
]);
export const GLOBAL_BLOCK_NAMES: Readonly<Record<GlobalBlock, string>> = Object.freeze({ V3: 'Núcleo V9', STOCK: 'Stock picking', HEALTHCARE: 'Salud', GOLD: 'Oro', EUROPE: 'MSCI Europe', EMERGING_MARKETS: 'Mercados emergentes', BITCOIN: 'Bitcoin' });
export const DEFAULT_GLOBAL_CONFIG: GlobalConfig = Object.freeze({
  id: GLOBAL_PORTFOLIO_ID,
  allocationVersion: 'V2',
  monthlyTotalCents: 100000,
  weightsBps: GLOBAL_WEIGHTS_BPS,
  v3: Object.freeze({ ...V9_CONFIG, monthlyContributionCents: 60000 }),
});
export const DEFAULT_INSTRUMENTS: readonly Instrument[] = Object.freeze([
  { id: 'world-myinvestor', asset: 'WORLD', name: 'iShares Developed World', isin: 'IE000ZYRH0Q7', entity: 'MyInvestor', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null },
  { id: 'nasdaq-myinvestor', asset: 'NASDAQ', name: 'MyInvestor Nasdaq 100', isin: 'ES0165265002', entity: 'MyInvestor', currency: 'EUR', kind: 'FUND', taxDeferred: true, costBps: null },
  { id: 'gold-etc', asset: 'GOLD', name: 'iShares Physical Gold ETC', isin: 'IE00B4ND3602', entity: 'Trade Republic', currency: 'EUR', kind: 'ETC', taxDeferred: false, costBps: null },
  { id: 'bitcoin-etp', asset: 'BITCOIN', name: 'Xtrackers Galaxy Physical Bitcoin', isin: 'CH1315732250', entity: 'Trade Republic', currency: 'EUR', kind: 'ETP', taxDeferred: false, costBps: null },
]);
export const initialGlobalState = (): GlobalState => ({
  schemaVersion: 1,
  config: structuredClone(DEFAULT_GLOBAL_CONFIG),
  instruments: structuredClone(DEFAULT_INSTRUMENTS),
  plans: [], operations: [], valuations: [], holdingRecords: [], stockReserveCents: 0,
  projection: { pessimistic: null, median: null, optimistic: null },
});
