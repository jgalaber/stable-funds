import { initialGlobalState, type GlobalState } from '@stable-funds/global';

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
/** Synchronous copy-on-write global state with cheap transactional rollback. */
export class GlobalRepository {
  private current: GlobalState;
  private readOnly = false;

  constructor(state: GlobalState = initialGlobalState()) { this.current = freeze(structuredClone(state)); }
  get state(): GlobalState { return this.current; }
  fork(): GlobalRepository {
    const fork = new GlobalRepository();
    fork.current = this.current;
    return fork;
  }
  replaceWith(repository: GlobalRepository): void { this.current = repository.current; }
  protect(): void { this.readOnly = true; }
  exportBackup(): GlobalState { return this.current; }
  replace(state: GlobalState): void {
    if (this.readOnly) throw new Error('Use GlobalWorkspace.mutate para guardar cambios de forma durable');
    this.current = freeze(structuredClone(state));
  }
  transaction<T>(work: () => T): T {
    const before = this.current;
    try { return work(); } catch (error) { this.current = before; throw error; }
  }
}
