import type { LocalMarketInputs, LocalPersonalInputs } from '@stable-funds/contracts/local';
import { initialGlobalState, type GlobalState } from '@stable-funds/global';

export class LocalConflictError extends Error {
  readonly code = 'WORKSPACE_CONFLICT';
  constructor() { super('Otra pestaña ha cambiado los datos. Recarga el espacio local antes de volver a guardar.'); this.name = 'LocalConflictError'; }
}
export interface DurableInputs { revision: number; personal: LocalPersonalInputs; market: LocalMarketInputs }
export interface GlobalDurableInputs extends DurableInputs { global: GlobalState }
const databaseName = 'stable-funds-local';
const legacyStores = ['meta', 'personal', 'market'];
const stores = [...legacyStores, 'global'];

/** A single readwrite transaction compares and increments the shared revision across tabs. */
export class BrowserStorage {
  private constructor(private readonly database: IDBDatabase) {}
  static async open(): Promise<BrowserStorage> {
    if (!globalThis.indexedDB) throw new Error('IndexedDB no está disponible. Habilita almacenamiento local para usar la aplicación.');
    const { promise, resolve, reject } = Promise.withResolvers<BrowserStorage>();
    const request = globalThis.indexedDB.open(databaseName, 2);
    let blocked = false;
    request.onupgradeneeded = () => { for (const store of stores) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store); };
    request.onerror = () => reject(request.error ?? new Error('No se pudo abrir IndexedDB'));
    request.onblocked = () => { blocked = true; reject(new Error('Otra pestaña bloquea la apertura de IndexedDB. Ciérrala y vuelve a intentar.')); };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) { database.close(); return; }
      database.onversionchange = () => database.close();
      resolve(new BrowserStorage(database));
    };
    return promise;
  }
  async load(): Promise<DurableInputs> {
    const { promise, resolve, reject } = Promise.withResolvers<DurableInputs>();
    const transaction = this.database.transaction(legacyStores, 'readonly');
    const revision = transaction.objectStore('meta').get('revision');
    const personal = transaction.objectStore('personal').get('inputs');
    const market = transaction.objectStore('market').get('inputs');
    transaction.onabort = () => reject(transaction.error ?? new Error('No se pudo leer IndexedDB'));
    transaction.oncomplete = () => {
      if (revision.result === undefined && personal.result === undefined && market.result === undefined) {
        resolve({ revision: 0, personal: { portfolios: [], configurations: [], ledger: [] }, market: { rows: [], audits: [] } });
      } else if (!Number.isSafeInteger(revision.result) || revision.result < 1 || personal.result === undefined || market.result === undefined) reject(new Error('El almacenamiento local está incompleto; no se ha sobrescrito ningún dato.'));
      else resolve({ revision: revision.result, personal: personal.result, market: market.result });
    };
    return promise;
  }
  async commit(expectedRevision: number, personal?: LocalPersonalInputs, market?: LocalMarketInputs): Promise<number> {
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    const transaction = this.database.transaction(legacyStores, 'readwrite', { durability: 'strict' });
    let failure: unknown;
    const revision = transaction.objectStore('meta').get('revision');
    revision.onsuccess = () => {
      if ((revision.result ?? 0) !== expectedRevision) { failure = new LocalConflictError(); transaction.abort(); return; }
      if (expectedRevision >= Number.MAX_SAFE_INTEGER) { failure = new Error('La revisión local supera el máximo seguro'); transaction.abort(); return; }
      try {
        if (personal) transaction.objectStore('personal').put(personal, 'inputs');
        else if (expectedRevision === 0) transaction.objectStore('personal').put({ portfolios: [], configurations: [], ledger: [] }, 'inputs');
        if (market) transaction.objectStore('market').put(market, 'inputs');
        else if (expectedRevision === 0) transaction.objectStore('market').put({ rows: [], audits: [] }, 'inputs');
        transaction.objectStore('meta').put(expectedRevision + 1, 'revision');
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => resolve(expectedRevision + 1);
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('No se pudo guardar en IndexedDB; los cambios no se han aplicado.'));
    return promise;
  }
  async loadGlobal(): Promise<GlobalDurableInputs> {
    const { promise, resolve, reject } = Promise.withResolvers<GlobalDurableInputs>();
    const transaction = this.database.transaction(stores, 'readonly');
    const revision = transaction.objectStore('meta').get('revision');
    const personal = transaction.objectStore('personal').get('inputs');
    const market = transaction.objectStore('market').get('inputs');
    const global = transaction.objectStore('global').get('state');
    transaction.onabort = () => reject(transaction.error ?? new Error('No se pudo leer IndexedDB'));
    transaction.oncomplete = () => {
      if ([revision, personal, market, global].every(request => request.result === undefined)) {
        resolve({ revision: 0, personal: { portfolios: [], configurations: [], ledger: [] }, market: { rows: [], audits: [] }, global: initialGlobalState() });
      } else if (!Number.isSafeInteger(revision.result) || revision.result < 1 || personal.result === undefined || market.result === undefined) {
        reject(new Error('El almacenamiento local está incompleto; no se ha sobrescrito ningún dato.'));
      } else {
        resolve({ revision: revision.result, personal: personal.result, market: market.result, global: global.result === undefined ? initialGlobalState() : global.result });
      }
    };
    return promise;
  }
  async commitGlobal(expectedRevision: number, state: GlobalState, personal?: LocalPersonalInputs): Promise<number> {
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    const transaction = this.database.transaction(stores, 'readwrite', { durability: 'strict' });
    let failure: unknown;
    const revision = transaction.objectStore('meta').get('revision');
    revision.onsuccess = () => {
      if ((revision.result ?? 0) !== expectedRevision) { failure = new LocalConflictError(); transaction.abort(); return; }
      if (expectedRevision >= Number.MAX_SAFE_INTEGER) { failure = new Error('La revisión local supera el máximo seguro'); transaction.abort(); return; }
      try {
        transaction.objectStore('global').put(state, 'state');
        if (personal) transaction.objectStore('personal').put(personal, 'inputs');
        if (expectedRevision === 0) {
          if (!personal) transaction.objectStore('personal').put({ portfolios: [], configurations: [], ledger: [] }, 'inputs');
          transaction.objectStore('market').put({ rows: [], audits: [] }, 'inputs');
        }
        transaction.objectStore('meta').put(expectedRevision + 1, 'revision');
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => resolve(expectedRevision + 1);
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('No se pudo guardar en IndexedDB; los cambios no se han aplicado.'));
    return promise;
  }
}
