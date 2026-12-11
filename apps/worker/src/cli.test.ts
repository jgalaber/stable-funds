import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe('offline tools command boundary', () => {
  it('documents only static-cutover tools and does not open DATABASE_PATH', async () => {
    const { stdout } = await execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', '--help'], {
      env: { ...process.env, DATABASE_PATH: '/unavailable/private/database.sqlite' },
    });
    expect(stdout).toContain('pnpm worker download');
    expect(stdout).toContain('pnpm worker n15-import');
    expect(stdout).toContain('pnpm worker backtest');
    expect(stdout).toContain('no publica nada');
    expect(stdout).not.toContain('pnpm worker schedule');
  });

  it('rejects removed daemon/auth commands instead of retaining compatibility routes', async () => {
    await expect(execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', 'schedule'])).rejects.toMatchObject({ code: 1 });
    await expect(execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', 'user', 'list'])).rejects.toMatchObject({ code: 1 });
  });

  it('allows skipping the NDX crosscheck only with FRED as the explicit primary', async () => {
    await expect(execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', 'download', '--start', '2026-12-09', '--end', '2026-12-10', '--output', '/tmp/unused-market.json', '--no-crosscheck'])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining('--no-crosscheck requires --ndx-provider FRED'),
    });
    const { stdout } = await execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', '--help']);
    expect(stdout).toContain('--no-crosscheck exige FRED');
    expect(stdout).toContain('--previous conserva capturas anteriores');
    await expect(execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', 'download', '--start', '2026-12-09', '--end', '2026-12-10', '--output', '/tmp/unused-market.json', '--previous', '/tmp/unused-previous.json'])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining('--previous requires --ndx-provider FRED --no-crosscheck'),
    });
  });

  it('rejects bare real rows and unverified frozen archives before producing reports', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stable-funds-cli-'));
    directories.push(directory);
    const file = join(directory, 'untrusted.json');
    await writeFile(file, JSON.stringify([{ synthetic: false, source: 'UNVERIFIED_INPUT' }]));
    await expect(execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', 'backtest', '--file', file, '--strategy', 'V3_SIMPLE_75', '--output', join(directory, 'reports')])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining('provenance-bearing'),
    });
    const archive = join(directory, 'unverified.zip');
    await writeFile(archive, 'not a frozen archive');
    await expect(execute(process.execPath, ['--import', 'tsx', 'apps/worker/src/main.ts', 'n15-import', '--file', archive, '--output', join(directory, 'n15.json')])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining('archive hash'),
    });
  });
});
