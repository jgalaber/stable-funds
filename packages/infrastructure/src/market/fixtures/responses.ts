// SYNTHETIC TEST RESPONSES — not observations, never a production fallback.
export const FIXTURE_NOTICE = 'SYNTHETIC_TEST_RESPONSE_NOT_HISTORICAL';
const timestamps = ['2026-12-01T14:30:00Z', '2026-12-02T14:30:00Z'].map((instant) => Date.parse(instant) / 1_000);
export const YAHOO_SPY_FIXTURE = JSON.stringify({ fixture: FIXTURE_NOTICE, chart: { error: null, result: [{ meta: { symbol: 'SPY', currency: 'USD' }, timestamp: timestamps, indicators: { quote: [{ close: [110, 112] }], adjclose: [{ adjclose: [100, 102] }] } }] } });
export const YAHOO_NDX_FIXTURE = JSON.stringify({ fixture: FIXTURE_NOTICE, chart: { error: null, result: [{ meta: { symbol: '^NDX', currency: 'USD' }, timestamp: timestamps, indicators: { quote: [{ close: [1000, 1010] }], adjclose: [{ adjclose: [900, 905] }] } }] } });
export const FRED_FIXTURE = 'observation_date,NASDAQ100\n2026-12-01,1000\n2026-12-02,.\n2026-12-03,1010\n';
export const MSCI_EUR_NET_FIXTURE = JSON.stringify({ fixture: FIXTURE_NOTICE, msci_index_code: '990100', index_variant_type: 'NETR', ISO_currency_symbol: 'EUR', indexes: { INDEX_LEVELS: [{ calc_date: 20261201, level_eod: 100 }, { calc_date: 20261202, level_eod: 101 }] } });
