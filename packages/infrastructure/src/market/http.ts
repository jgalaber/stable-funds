import { sha256 } from '@stable-funds/domain';

export interface HttpAttempt { url: string; attempt: number; startedAt: string; status: number | null; error: string | null }
export interface SourceProvenance {
  provider: 'YAHOO' | 'FRED' | 'MSCI'; url: string; fetchedAt: string; sha256: string;
  revision: string; contentType: string; bytes: number; attempts: readonly HttpAttempt[];
}
export interface HttpDocument { body: string; provenance: SourceProvenance }
export interface HttpOptions {
  fetch?: typeof globalThis.fetch; timeoutMs?: number; retries?: number;
  now?: () => Date; sleep?: (milliseconds: number) => Promise<void>;
  onAttempt?: (attempt: HttpAttempt) => void;
  cache?: Map<string, HttpDocument>;
}
export class MarketHttpError extends Error {
  constructor(message: string, public readonly attempts: readonly HttpAttempt[]) { super(message); this.name = 'MarketHttpError'; }
}
export { sha256 };
export async function fetchDocument(url: string, provider: SourceProvenance['provider'], options: HttpOptions = {}): Promise<HttpDocument> {
  const retries = options.retries ?? 2, timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isInteger(retries) || retries < 0 || retries > 3 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('HTTP retries must be 0–3 and timeout positive');
  const cached = options.cache?.get(url); if (cached) return cached;
  const fetcher = options.fetch ?? globalThis.fetch, now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => { const { promise, resolve } = Promise.withResolvers<void>(); setTimeout(resolve, ms); return promise; });
  const attempts: HttpAttempt[] = [];
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = now().toISOString(); let status: number | null = null; let retryable = true;
    try {
      const timedRequest = async () => {
        const response = await fetcher(url, { signal: controller.signal, headers: { Accept: 'application/json,text/csv,text/plain', 'User-Agent': 'stable-funds-research/3.2' } });
        status = response.status;
        retryable = response.ok || response.status === 429 || response.status >= 500;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { body: await response.text(), contentType: response.headers.get('content-type') ?? '' };
      };
      const deadline = Promise.withResolvers<never>();
      timer = setTimeout(() => { controller.abort(); deadline.reject(new Error(`Timeout after ${timeoutMs}ms`)); }, timeoutMs);
      const result = await Promise.race([timedRequest(), deadline.promise]);
      const record = { url, attempt, startedAt, status, error: null }; attempts.push(record); options.onAttempt?.(record);
      const hash = sha256(result.body);
      const document: HttpDocument = { body: result.body, provenance: { provider, url, fetchedAt: now().toISOString(), sha256: hash, revision: `${provider}:${hash}`, contentType: result.contentType, bytes: new TextEncoder().encode(result.body).byteLength, attempts } };
      options.cache?.set(url, document); return document;
    } catch (error) {
      const record = { url, attempt, startedAt, status, error: error instanceof Error ? error.message : String(error) };
      attempts.push(record); options.onAttempt?.(record);
      if (!retryable || attempt > retries) throw new MarketHttpError(`${provider} request failed: ${record.error}`, attempts);
    } finally { clearTimeout(timer); }
    await sleep(Math.min(250 * 2 ** (attempt - 1), 2_000));
  }
  throw new MarketHttpError(`${provider} request exhausted`, attempts);
}
