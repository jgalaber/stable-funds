import { sha256 } from '@stable-funds/domain';
import type { DatasetAudit } from '@stable-funds/contracts/repository';
import { LocalRepository } from '@stable-funds/infrastructure/local';
import { BrowserStorage } from '@stable-funds/infrastructure/browser';
import { importDatasetCsv } from '@stable-funds/infrastructure/market';
import { PortfolioService, ApplicationError } from './index.js';
import { exportLedgerCsv, rebuildLocalRepository, restoreLocalBackup, validateOperationalDataset } from './local.js';

/** Browser-only durable boundary. No IO occurs through the synchronous read service. */
export class BrowserWorkspace {
  readonly service: PortfolioService;
  private queue: Promise<unknown> = Promise.resolve();
  private constructor(private readonly storage: BrowserStorage, private readonly repository: LocalRepository, private revision: number) {
    repository.protect();
    this.service = new PortfolioService(repository);
  }
  static async open(): Promise<BrowserWorkspace> {
    const storage = await BrowserStorage.open();
    const stored = await storage.load();
    const repository = restoreLocalBackup({ format: 'stable-funds-local', version: 1, exportedAt: new Date().toISOString(), ...stored.personal, market: stored.market });
    return new BrowserWorkspace(storage, repository, stored.revision);
  }
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }
  private async commit(repository: LocalRepository): Promise<void> {
    const personal = repository.personalInputs(), market = repository.marketInputs();
    const revision = await this.storage.commit(this.revision, personal !== this.repository.personalInputs() ? personal : undefined, market !== this.repository.marketInputs() ? market : undefined);
    this.repository.replaceWith(repository);
    this.revision = revision;
  }
  mutate<T>(work: (service: PortfolioService) => T): Promise<T> {
    return this.enqueue(async () => {
      let candidate = this.repository.fork();
      const result = candidate.transaction(() => work(new PortfolioService(candidate)));
      if (result !== null && typeof result === 'object' && 'then' in result) throw new Error('BrowserWorkspace.mutate requiere una función síncrona');
      if (candidate.marketInputs() !== this.repository.marketInputs()) candidate = restoreLocalBackup(candidate.exportBackup());
      else if (candidate.personalInputs() !== this.repository.personalInputs()) rebuildLocalRepository(candidate);
      await this.commit(candidate);
      return result;
    });
  }
  private parseMarket(text: string) {
    const value: unknown = text.trimStart().startsWith('# stable-funds-dataset-v1 ') ? importDatasetCsv(text) : JSON.parse(text);
    if (value && typeof value === 'object' && ('schemaVersion' in value && value.schemaVersion === 'V3_N15_RESEARCH_V1' || 'expectedTargets' in value || 'frozenTargets' in value)) throw new ApplicationError('RESEARCH_ONLY_DATA', 'El JSON N15 congelado es solo investigación y no se puede importar como mercado operativo');
    const { dataset, restrictedSessions } = validateOperationalDataset(value);
    const id = sha256(JSON.stringify(dataset));
    const audit: DatasetAudit = { id, createdAt: new Date().toISOString(), payload: dataset, warnings: dataset.warnings, firstSession: dataset.rows[0]!.session, initialAthUsd: dataset.initialAthUsd, coveredSessions: dataset.rows.map(row => row.session), restrictedSessions };
    return { dataset, audit };
  }
  importMarket(text: string): Promise<void> {
    return this.enqueue(async () => {
      const { dataset, audit } = this.parseMarket(text);
      let candidate = this.repository.fork();
      const previous = new Map(candidate.marketRows().map(row => [row.session, row]));
      const prices = ['ndxCloseUsd', 'worldEur', 'sp500Eur', 'nasdaqEur', 'worldTrendEur', 'cashIndexEur'] as const;
      let replaceEmptyMarket = false;
      for (const row of dataset.rows) {
        const overlap = previous.get(row.session);
        if (overlap && (overlap.synthetic !== row.synthetic || prices.some(key => {
          const left = overlap[key], right = row[key];
          return left === undefined || right === undefined ? left !== right : Math.abs(left - right) > 1e-12 * Math.max(1, Math.abs(left));
        }))) {
          if (candidate.listPortfolios().length) throw new ApplicationError('ADJUSTMENT_REBASE_REQUIRED', 'El histórico solapado tiene precios o ajustes distintos. No se ha modificado el mercado ni las carteras; usa un backup coherente completo para reemplazar el histórico');
          replaceEmptyMarket = true;
          break;
        }
      }
      // Without portfolios there is no financial history to rebase; discard superseded captures too.
      if (replaceEmptyMarket) candidate = new LocalRepository();
      const service = new PortfolioService(candidate);
      service.importRows(dataset.rows, candidate.datasetAudits().some(item => item.id === audit.id) ? undefined : audit);
      rebuildLocalRepository(candidate);
      await this.commit(candidate);
    });
  }
  replaceMarket(text: string): Promise<void> {
    return this.enqueue(async () => {
      const { dataset, audit } = this.parseMarket(text);
      if (this.repository.listPortfolios().some(portfolio => portfolio.synthetic !== dataset.synthetic)) throw new ApplicationError('MIXED_DATA', 'Todas las carteras deben tener la misma procedencia sintética o real que el nuevo mercado');
      const candidate = new LocalRepository({ ...this.repository.personalInputs(), market: { rows: [], audits: [] } });
      new PortfolioService(candidate).importRows(dataset.rows, audit);
      rebuildLocalRepository(candidate);
      await this.commit(candidate);
    });
  }
  exportJson(): string { return JSON.stringify(this.repository.exportBackup(), null, 2) + '\n'; }
  marketLastUpdatedAt(): string | null {
    const audit = this.repository.datasetAudits().at(-1);
    if (!audit) return null;
    const payload = audit.payload;
    return payload && typeof payload === 'object' && 'asOf' in payload && typeof payload.asOf === 'string'
      ? payload.asOf : audit.createdAt;
  }
  importJson(text: string): Promise<void> {
    return this.enqueue(async () => {
      const candidate = restoreLocalBackup(JSON.parse(text));
      await this.commit(candidate);
    });
  }
  exportCsv(): string { return exportLedgerCsv(this.repository); }
  reload(): Promise<void> {
    return this.enqueue(async () => {
      const stored = await this.storage.load();
      const candidate = restoreLocalBackup({ format: 'stable-funds-local', version: 1, exportedAt: new Date().toISOString(), ...stored.personal, market: stored.market });
      this.repository.replaceWith(candidate);
      this.revision = stored.revision;
    });
  }
}
