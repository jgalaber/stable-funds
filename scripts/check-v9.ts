// Offline comparison against a separately verified, local frozen package.
// The reference CSVs and downloaded market data must never be published.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { MarketRow } from '@stable-funds/contracts';
import { decide, initialState, V9_CONFIG } from '../packages/domain/src/index.js';
import { computeIndicators } from '../packages/infrastructure/src/market/snapshots.js';

const dir = process.argv[2];
if (!dir) throw new Error('Provide the path to the frozen V9 pruebas directory');
const csv = (name: string) => gunzipSync(readFileSync(join(dir, name + '.csv.gz'))).toString('utf8')
  .trim().split(/\r?\n/).slice(1).map(line => line.split(','));
for (const name of ['auditoria', 'completa']) {
  const input = csv(name);
  const reference = csv(name + '_objetivos');
  assert.equal(input.length, name === 'auditoria' ? 6955 : 10226);
  assert.equal(input.length, reference.length);
  const ends = new Set(input.filter(row => row[6] === 'True').map(row => row[0]));
  const rows: MarketRow[] = input.map(([session, world, nasdaq, sp, ndx]) => ({
    session, worldEur: +world, nasdaqEur: +nasdaq, sp500Eur: +sp, ndxCloseUsd: +ndx,
    synthetic: true, source: 'offline', sourceRevision: 'reference', fetchedAt: '2026-12-13T00:00:00Z', complete: true,
  }));
  // The reference starts before the live NYSE calendar and has its own monthly markers.
  const snapshots = computeIndicators(rows, 'RESEARCH_PERMISSIVE', session => ends.has(session));
  let state = initialState();
  for (const [i, snapshot] of snapshots.entries()) {
    const { target, state: next } = decide(state, snapshot, V9_CONFIG);
    state = next;
    const [date, ...weights] = reference[i];
    assert.equal(snapshot.session, date);
    assert.deepEqual([target.WORLD, target.NASDAQ, target.SP500, target.CASH],
      weights.map(v => Math.round(+v * 10000) || 0), name + ' ' + date);
  }
  console.log(name, snapshots.length, 'sessions match V9');
}
