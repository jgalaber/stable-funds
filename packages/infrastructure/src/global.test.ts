import { describe, expect, it } from 'vitest';
import { initialGlobalState } from '@stable-funds/global';
import { GlobalRepository } from './global.js';

describe('GlobalRepository', () => {
  it('owns immutable state, shares forks and rolls back a failed transaction', () => {
    const repository = new GlobalRepository();
    const initial = repository.state;
    expect(initial).toEqual(initialGlobalState());
    expect(Object.isFrozen(initial.config)).toBe(true);
    const fork = repository.fork();
    expect(fork.state).toBe(initial);
    const changed = { ...initial, stockReserveCents: 18000 };
    fork.replace(changed);
    expect(repository.state).toBe(initial);
    expect(fork.exportBackup().stockReserveCents).toBe(18000);
    const before = fork.state;
    expect(() => fork.transaction(() => {
      fork.replace({ ...before, stockReserveCents: 1 });
      throw new Error('rollback');
    })).toThrow('rollback');
    expect(fork.state).toBe(before);
    repository.replaceWith(fork);
    expect(repository.state.stockReserveCents).toBe(18000);
  });

  it('blocks direct writes after the durable boundary protects the repository', () => {
    const repository = new GlobalRepository();
    repository.protect();
    expect(() => repository.replace({ ...repository.state, stockReserveCents: 1 })).toThrow('GlobalWorkspace.mutate');
    expect(repository.state.stockReserveCents).toBe(0);
  });
});
