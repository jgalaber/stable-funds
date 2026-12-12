import { ASSETS, NASDAQ15_STRATEGY_ID, type Portfolio, type StrategyConfig } from '@stable-funds/contracts';
import type { LocalBackup } from '@stable-funds/contracts/local';
import type { LedgerRecord, Repository } from '@stable-funds/contracts/repository';
import { NASDAQ15_DCA100_CONFIG, validateConfig, sha256 } from '@stable-funds/domain';
import { configHash } from '@stable-funds/backtest';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { isNyseSession, parseAsOf, parseSession, validateMarketRows, validateDataset, crosscheckNdx, parseFred, parseYahoo, type MarketDataset } from '@stable-funds/infrastructure/market';
import { PortfolioService } from './index.js';

function object(value: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new Error('Se esperaba un objeto JSON');
  const record = value as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(record, key)) || Object.keys(record).some(key => !required.includes(key) && !optional.includes(key))) throw new Error('Campos JSON ausentes o desconocidos');
  return record;
}
function text(value: unknown, label: string, maximum = 1000): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error(`Texto inválido: ${label}`);
}
function array(value: unknown, label: string): asserts value is unknown[] { if (!Array.isArray(value)) throw new Error(`Lista inválida: ${label}`); }
function instant(value: unknown): asserts value is string {
  text(value, 'fecha');
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) throw new Error('Se esperaba un instante ISO con zona horaria');
  parseAsOf(value);
  const day = value.slice(0, 10);
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) throw new Error('Fecha inexistente');
}
function session(value: unknown): asserts value is string { text(value, 'sesión'); parseSession(value); }
function identifier(value: unknown): asserts value is string { text(value, 'id', 80); if (!/^[a-zA-Z0-9_-]+$/.test(value)) throw new Error('ID de cartera inválido'); }
function unique(seen: Set<string>, key: string): void { if (seen.has(key)) throw new Error(`ID o referencia duplicada: ${key}`); seen.add(key); }
function json(value: unknown): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) { value.forEach(json); return; }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [key, child] of Object.entries(value)) {
      if (/^(?:__proto__|constructor|prototype|ownerUserId|users|sessions|password(?:Hash)?|password_hash|sessionToken|accessToken|refreshToken|authorization|cookie)$/i.test(key)) throw new Error('El backup no puede contener credenciales, usuarios ni sesiones');
      json(child);
    }
    return;
  }
  throw new Error('El backup debe contener únicamente valores JSON finitos');
}
function configuration(value: unknown, expectedHash: unknown): StrategyConfig {
  text(expectedHash, 'configHash', 64);
  const config = validateConfig(value as StrategyConfig);
  if (configHash(config) !== expectedHash) throw new Error('El hash de configuración no coincide');
  return config;
}

/** Reconcile the standard dataset, raw source crosscheck and operational restrictions at every trust boundary. */
export function validateOperationalDataset(value: unknown): { dataset: MarketDataset; restrictedSessions: string[] } {
  json(value);
  if (value && typeof value === 'object' && ('expectedTargets' in value || 'frozenTargets' in value || 'schemaVersion' in value && value.schemaVersion === 'V3_N15_RESEARCH_V1')) throw new Error('El JSON N15 congelado es solo investigación, no mercado operativo');
  const data = object(value, ['schemaVersion', 'createdAt', 'asOf', 'calendarRevision', 'synthetic', 'fxMethod', 'reconstruction', 'initialAthUsd', 'sources', 'observations', 'rows', 'warnings'], ['ndxCrosscheck']);
  array(data.rows, 'rows'); array(data.sources, 'sources'); array(data.observations, 'observations');
  instant(data.createdAt); instant(data.asOf);
  for (const value of data.rows) {
    const row = object(value, ['session', 'ndxCloseUsd', 'worldEur', 'sp500Eur', 'nasdaqEur', 'source', 'sourceRevision', 'fetchedAt', 'complete', 'synthetic'], ['worldTrendEur']);
    instant(row.fetchedAt);
  }
  const revisions = new Set<string>();
  for (const value of data.sources) {
    const source = object(value, ['provider', 'url', 'fetchedAt', 'sha256', 'revision', 'contentType', 'bytes', 'attempts'], ['rawBody']);
    text(source.url, 'source.url', 10000); const url = new URL(source.url);
    if (url.protocol !== 'https:' || url.username || url.password || [...url.searchParams.keys()].some(key => /^(?:api[_-]?key|token|password|authorization)$/i.test(key))) throw new Error('La procedencia no puede contener credenciales');
    text(source.revision, 'source.revision'); unique(revisions, source.revision); instant(source.fetchedAt);
    if (typeof source.contentType !== 'string' || source.rawBody !== undefined && typeof source.rawBody !== 'string') throw new Error('Respuesta original inválida');
    array(source.attempts, 'attempts');
    for (const value of source.attempts) {
      const attempt = object(value, ['url', 'attempt', 'startedAt', 'status', 'error']);
      text(attempt.url, 'attempt.url', 10000); instant(attempt.startedAt);
      if (!Number.isSafeInteger(attempt.attempt) || (attempt.attempt as number) < 1 || attempt.status !== null && (!Number.isSafeInteger(attempt.status) || (attempt.status as number) < 100 || (attempt.status as number) > 599) || attempt.error !== null && typeof attempt.error !== 'string') throw new Error('Intento de descarga inválido');
    }
  }
  for (const value of data.observations) {
    const observation = object(value, ['series', 'session', 'value', 'currency', 'priceType', 'source', 'fetchedAt', 'revision', 'complete']);
    session(observation.session); instant(observation.fetchedAt); text(observation.source, 'observation.source'); text(observation.revision, 'observation.revision');
    if (!['NDX_USD', 'SPY_ADJ_USD', 'QQQ_ADJ_USD', 'WORLD_NET_EUR', 'WORLD_PRICE_EUR', 'WORLD_PRICE_USD'].includes(String(observation.series)) || !['EUR', 'USD'].includes(String(observation.currency)) || !['PRICE', 'ADJUSTED', 'NET_RETURN'].includes(String(observation.priceType)) || typeof observation.value !== 'number' || observation.value <= 0 || typeof observation.complete !== 'boolean') throw new Error('Observación de mercado inválida');
  }
  const dataset = validateDataset(value);
  const yahoo = dataset.sources.filter(source => source.provider === 'YAHOO' && source.rawBody && JSON.parse(source.rawBody)?.chart?.result?.[0]?.meta?.symbol === '^NDX').flatMap(source => parseYahoo({ body: source.rawBody!, provenance: source }, '^NDX', dataset.asOf).observations);
  const fred = dataset.sources.filter(source => source.provider === 'FRED' && source.rawBody).flatMap(source => parseFred({ body: source.rawBody!, provenance: source }, dataset.asOf).observations);
  const crosscheck = yahoo.length && fred.length ? crosscheckNdx(yahoo, fred) : null;
  if (dataset.ndxCrosscheck !== undefined) {
    const reported = object(dataset.ndxCrosscheck, ['commonSessions', 'discrepancies', 'toleranceUsd']); array(reported.discrepancies, 'discrepancies');
    for (const value of reported.discrepancies) { const discrepancy = object(value, ['session', 'yahoo', 'fred', 'difference']); session(discrepancy.session); }
    if (!crosscheck || reported.commonSessions !== crosscheck.commonSessions || reported.toleranceUsd !== crosscheck.toleranceUsd || reported.discrepancies.length !== crosscheck.discrepancies.length || reported.discrepancies.some((item, index) => {
      const discrepancy = item as Record<string, unknown>, expected = crosscheck.discrepancies[index]!;
      return discrepancy.session !== expected.session || discrepancy.yahoo !== expected.yahoo || discrepancy.fred !== expected.fred || discrepancy.difference !== expected.difference;
    })) throw new Error('El contraste NDX no coincide con las respuestas originales');
  }
  return { dataset, restrictedSessions: [...new Set([...(crosscheck?.discrepancies.map(item => item.session) ?? []), ...dataset.rows.filter(row => row.source.includes('WORLD_PRE2001_APPROXIMATION')).map(row => row.session)])] };
}

/** Rebuild only eligible portfolios; unavailable/restricted markets never become fabricated balances. */
export function rebuildLocalRepository(repository: LocalRepository, options: { now?: () => Date } = {}): void {
  repository.clearDerived();
  const service = new PortfolioService(repository, options);
  const now = (options.now?.() ?? new Date()).toISOString();
  const rows = repository.marketRows().filter(row => row.complete && row.session <= repository.latestExpectedSession(now));
  if (!rows.length) return;
  const restricted = new Set<string>();
  for (const audit of repository.datasetAudits()) for (const day of audit.coveredSessions ?? audit.restrictedSessions) {
    if (audit.restrictedSessions.includes(day)) restricted.add(day); else restricted.delete(day);
  }
  let strictSessions: string[] | undefined;
  for (const portfolio of repository.listPortfolios()) {
    if (rows.some(row => row.synthetic !== portfolio.synthetic) || portfolio.startSession && portfolio.startSession > rows.at(-1)!.session) continue;
    if (!portfolio.synthetic && [...restricted].some(day => day >= (portfolio.startSession ?? '0000-01-01') && day <= rows.at(-1)!.session)) continue;
    if (!portfolio.synthetic) {
      strictSessions ??= repository.marketSnapshots(now, 'STRICT').map(snapshot => snapshot.session);
      if (!strictSessions.some(day => day >= (portfolio.startSession ?? '0000-01-01'))) continue;
    }
    service.replay(portfolio.id);
    for (const snapshot of repository.snapshots(portfolio.id)) {
      if (!Number.isFinite(snapshot.estimatedVolatility) || !Number.isFinite(snapshot.state.athUsd)) throw new Error('Estado financiero no reconstruible');
      if (snapshot.nav && (!Number.isFinite(snapshot.nav.nav) || snapshot.nav.nav < 0 || ![snapshot.nav.equityCents, snapshot.nav.externalFlowCents, snapshot.nav.transitCents, ...Object.values(snapshot.nav.positions)].every(value => Number.isSafeInteger(value) && value >= 0))) throw new Error('Valoración financiera no reconstruible');
    }
    const result = repository.result(portfolio.id);
    if (result) {
      json(result.metrics);
      if (![result.metrics.initialCapitalCents, result.metrics.contributedCents, result.metrics.finalEquityCents].every(value => Number.isSafeInteger(value) && value >= 0) || !Number.isSafeInteger(result.metrics.profitCents)) throw new Error('Importes de métricas fuera del rango seguro');
    }
  }
}

/** Validate every input and replay manual facts before exposing or committing any imported state. */
export function restoreLocalBackup(value: unknown, options: { now?: () => Date } = {}): LocalRepository {
  json(value);
  const root = object(value, ['format', 'version', 'exportedAt', 'portfolios', 'configurations', 'ledger', 'market']);
  if (root.format !== 'stable-funds-local' || root.version !== 1) throw new Error('Formato o versión de backup no compatible');
  instant(root.exportedAt);
  array(root.portfolios, 'portfolios'); array(root.configurations, 'configurations'); array(root.ledger, 'ledger');
  const market = object(root.market, ['rows', 'audits']); array(market.rows, 'market.rows'); array(market.audits, 'market.audits');
  const ids = new Set<string>(), portfolios = new Map<string, Portfolio>();
  for (const value of root.portfolios) {
    const item = object(value, ['id', 'name', 'mode', 'config', 'configHash', 'createdAt', 'synthetic'], ['startSession']);
    identifier(item.id); unique(ids, item.id); text(item.name, 'nombre', 200); instant(item.createdAt);
    if (!['PAPER', 'MANUAL'].includes(String(item.mode)) || typeof item.synthetic !== 'boolean') throw new Error('Cartera inválida');
    if (item.startSession !== undefined) { session(item.startSession); if (!isNyseSession(item.startSession)) throw new Error('Apertura fuera del calendario de mercado'); }
    configuration(item.config, item.configHash);
    portfolios.set(item.id, value as Portfolio);
  }
  const configured = new Set<string>(), hashes = new Map<string, Set<string>>();
  for (const value of root.configurations) {
    const item = object(value, ['portfolioId', 'revisions']); identifier(item.portfolioId); unique(configured, item.portfolioId);
    const portfolio = portfolios.get(item.portfolioId); if (!portfolio) throw new Error('Configuración sin cartera');
    array(item.revisions, 'revisions'); if (!item.revisions.length) throw new Error('Cartera sin historial de configuración');
    let previous = ''; const accepted = new Set<string>();
    for (const [index, value] of item.revisions.entries()) {
      const revision = object(value, ['configHash', 'config', 'effectiveSession', 'createdAt']); instant(revision.createdAt);
      const config = configuration(revision.config, revision.configHash);
      const isCurrent = index === item.revisions.length - 1;
      accepted.add(revision.configHash as string);
      if (config.strategyId === NASDAQ15_STRATEGY_ID && isCurrent) {
        const nextConfig = { ...NASDAQ15_DCA100_CONFIG, initialCapitalCents: config.initialCapitalCents, monthlyContributionCents: config.monthlyContributionCents };
        revision.config = nextConfig; revision.configHash = configHash(nextConfig);
      }
      const currentConfig = revision.config as StrategyConfig;
      if (currentConfig.initialCapitalCents !== portfolio.config.initialCapitalCents) throw new Error('El capital inicial no puede cambiar entre configuraciones');
      if (index === 0) { if (revision.effectiveSession !== '0000-01-01') throw new Error('Falta configuración inicial'); }
      else { session(revision.effectiveSession); if (!isNyseSession(revision.effectiveSession) || revision.effectiveSession <= previous) throw new Error('Revisiones desordenadas o duplicadas'); }
      previous = revision.effectiveSession as string; accepted.add(revision.configHash as string);
    }
    const last = item.revisions.at(-1) as Record<string, unknown>;
    if (last.configHash !== portfolio.configHash) {
      const config = portfolio.config.strategyId === NASDAQ15_STRATEGY_ID ? { ...NASDAQ15_DCA100_CONFIG, initialCapitalCents: portfolio.config.initialCapitalCents, monthlyContributionCents: portfolio.config.monthlyContributionCents } : null;
      if (!config || last.configHash !== configHash(config)) throw new Error('La configuración actual no coincide con la última revisión');
      portfolio.config = config; portfolio.configHash = configHash(config);
    }
    hashes.set(item.portfolioId, accepted);
  }
  if (configured.size !== portfolios.size) throw new Error('Falta historial de configuración de una cartera');
  for (const value of market.rows) object(value, ['session', 'ndxCloseUsd', 'worldEur', 'sp500Eur', 'nasdaqEur', 'source', 'sourceRevision', 'fetchedAt', 'complete', 'synthetic'], ['worldTrendEur']);
  if (market.rows.length) validateMarketRows(market.rows as LocalBackup['market']['rows']);
  const audits = new Set<string>();
  const realRows = new Map((market.rows as LocalBackup['market']['rows']).filter(row => !row.synthetic).map(row => [row.session, row]));
  const verified = new Set<string>();
  for (const value of market.audits) {
    const audit = object(value, ['id', 'createdAt', 'payload', 'warnings', 'restrictedSessions'], ['coveredSessions', 'firstSession', 'initialAthUsd']);
    text(audit.id, 'audit id'); unique(audits, audit.id); instant(audit.createdAt); array(audit.warnings, 'warnings');
    if (audit.warnings.some(warning => typeof warning !== 'string')) throw new Error('Aviso de mercado inválido');
    for (const key of ['restrictedSessions', 'coveredSessions'] as const) if (audit[key] !== undefined) {
      array(audit[key], key); const dates = new Set<string>(); for (const day of audit[key]) { session(day); if (!isNyseSession(day)) throw new Error('Auditoría fuera del calendario'); unique(dates, day); }
    }
    if (audit.firstSession !== undefined) session(audit.firstSession);
    if (audit.initialAthUsd !== undefined && (typeof audit.initialAthUsd !== 'number' || !Number.isFinite(audit.initialAthUsd) || audit.initialAthUsd < 0)) throw new Error('ATH inicial inválido');
    if (audit.payload && typeof audit.payload === 'object' && 'schemaVersion' in audit.payload || realRows.size) {
      const { dataset, restrictedSessions } = validateOperationalDataset(audit.payload);
      if (audit.id !== sha256(JSON.stringify(dataset)) || audit.firstSession !== dataset.rows[0]!.session || audit.initialAthUsd !== dataset.initialAthUsd || JSON.stringify(audit.warnings) !== JSON.stringify(dataset.warnings) || JSON.stringify(audit.coveredSessions) !== JSON.stringify(dataset.rows.map(row => row.session)) || JSON.stringify([...(audit.restrictedSessions as string[])].sort()) !== JSON.stringify([...restrictedSessions].sort())) throw new Error('La auditoría no coincide con el dataset y sus restricciones verificadas');
      for (const row of dataset.rows) {
        const current = realRows.get(row.session);
        if (current && row.synthetic) throw new Error('Una auditoría sintética no puede rehabilitar mercado real');
        if (current && (Object.keys(current) as (keyof typeof current)[]).every(key => current[key] === row[key])) verified.add(row.session);
      }
    }
  }
  if ([...realRows.keys()].some(day => !verified.has(day))) throw new Error('El mercado real requiere captura original verificable para cada fila');
  const backup = value as LocalBackup;
  const validation = new LocalRepository({ portfolios: backup.portfolios, configurations: backup.configurations, ledger: [], market: { rows: [], audits: [] } });
  const service = new PortfolioService(validation, options), eventIds = new Set<string>(), keys = new Map<string, Set<string>>(), translatedIds = new Map<string, string>();
  for (const value of [...backup.ledger].sort((a, b) => String(a?.effectiveAt).localeCompare(String(b?.effectiveAt)))) {
    const event = object(value, ['id', 'portfolioId', 'idempotencyKey', 'type', 'effectiveAt', 'amountCents', 'status', 'configHash', 'sourceRevision'], ['asset', 'from', 'to', 'isin', 'units', 'relatedEvent']);
    text(event.id, 'event id'); unique(eventIds, event.id); identifier(event.portfolioId);
    text(event.type, 'event.type'); text(event.effectiveAt, 'event.effectiveAt');
    const portfolio = portfolios.get(event.portfolioId); if (!portfolio || portfolio.mode !== 'MANUAL' || event.sourceRevision !== 'MANUAL') throw new Error('El backup solo acepta hechos MANUAL; PAPER se reconstruye');
    if (!hashes.get(event.portfolioId)!.has(String(event.configHash))) throw new Error('Evento con configuración desconocida');
    if (event.status !== (event.type === 'TRANSFER_REQUESTED' ? 'PENDING' : 'CONFIRMED')) throw new Error('Estado de evento incoherente');
    text(event.idempotencyKey, 'idempotencyKey', 200); const portfolioKeys = keys.get(event.portfolioId) ?? new Set<string>(); unique(portfolioKeys, event.idempotencyKey); keys.set(event.portfolioId, portfolioKeys);
    for (const key of ['asset', 'from', 'to'] as const) if (event[key] !== undefined && !ASSETS.includes(event[key] as typeof ASSETS[number])) throw new Error('Activo desconocido');
    for (const key of ['isin', 'units', 'relatedEvent'] as const) if (event[key] !== undefined) text(event[key], key);
    const { id, portfolioId, status, configHash: ignoredHash, sourceRevision, ...input } = value as LedgerRecord;
    if (input.relatedEvent) { const translated = translatedIds.get(input.relatedEvent); if (!translated) throw new Error('Referencia a evento inexistente o posterior'); input.relatedEvent = translated; }
    const recorded = service.recordLedgerEvent(portfolioId, input); translatedIds.set(id, recorded.id);
  }
  const repository = new LocalRepository({ portfolios: backup.portfolios, configurations: backup.configurations, ledger: backup.ledger, market: backup.market });
  rebuildLocalRepository(repository, options);
  const allEventIds = new Set<string>();
  for (const portfolio of repository.listPortfolios()) for (const event of repository.ledger(portfolio.id)) unique(allEventIds, event.id);
  return repository;
}

export function validateLocalBackup(value: unknown): LocalBackup {
  const repository = restoreLocalBackup(value);
  return repository.exportBackup((value as LocalBackup).exportedAt);
}

export function exportLedgerCsv(repository: Repository): string {
  const columns = ['cartera_id', 'cartera_nombre', 'modo', 'tipo', 'fecha', 'activo', 'origen', 'destino', 'importe_cents', 'ISIN', 'unidades', 'clave_idempotencia', 'configHash', 'sourceRevision'];
  const cell = (value: string | number | undefined): string => {
    let text = String(value ?? '');
    if (typeof value !== 'number' && /^[\s]*[=+\-@\t\r\n]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return '\uFEFF' + columns.join(',') + '\r\n' + repository.listPortfolios().flatMap(portfolio => repository.ledger(portfolio.id).map(event => [portfolio.id, portfolio.name, portfolio.mode, event.type, event.effectiveAt, event.asset, event.from, event.to, event.amountCents, event.isin, event.units, event.idempotencyKey, event.configHash, event.sourceRevision].map(cell).join(','))).join('\r\n') + '\r\n';
}
