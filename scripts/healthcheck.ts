const target = process.argv[2] ?? 'http://127.0.0.1:8080/health';
try {
  const url = new URL(target);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Expected HTTP(S) health URL');
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok || (await response.json() as { status?: string }).status !== 'ok') throw new Error('Static host unavailable');
  console.log('healthy');
} catch {
  console.error('unhealthy');
  process.exitCode = 1;
}

export {};
