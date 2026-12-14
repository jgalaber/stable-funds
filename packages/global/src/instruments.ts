import { DEFAULT_INSTRUMENTS } from './config.js';
import type { GlobalAsset, Instrument, InstrumentInput } from './types.js';

const KINDS: Record<string, true> = { FUND: true, STOCK: true, ETF: true, ETC: true, ETP: true };
const ASSETS: Record<string, true> = { WORLD: true, SP500: true, NASDAQ: true, CASH: true, HEALTHCARE: true, GOLD: true, EUROPE: true, EMERGING_MARKETS: true, BITCOIN: true };

function isinChecksum(isin: string): boolean {
  const expanded = [...isin].map(character => {
    const code = character.charCodeAt(0);
    return code >= 65 && code <= 90 ? String(code - 55) : character;
  }).join('');
  if (!/^\d+$/.test(expanded)) return false;
  let sum = 0;
  for (let index = 0; index < expanded.length; index += 1) {
    let digit = Number(expanded[index]);
    if (expanded.length % 2 === 0 ? index % 2 === 0 : index % 2 === 1) digit *= 2;
    sum += Math.floor(digit / 10) + digit % 10;
  }
  return sum % 10 === 0;
}

function requiredText(value: string, label: string, maximum = 200): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maximum) throw new RangeError(`${label} is required and must contain at most ${maximum} characters`);
  return trimmed;
}

function generatedId(input: InstrumentInput): string {
  return `${input.asset.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${input.isin.toLowerCase()}`;
}

export class InstrumentRegistry {
  readonly instruments: readonly Instrument[];

  constructor(instruments: readonly Instrument[] = DEFAULT_INSTRUMENTS) {
    const ids = new Set<string>();
    const isins = new Set<string>();
    this.instruments = instruments.map(instrument => {
      const valid = this.validate(instrument);
      if (ids.has(valid.id) || isins.has(valid.isin)) throw new RangeError('Instrument IDs and ISINs must be unique');
      ids.add(valid.id);
      isins.add(valid.isin);
      return valid;
    });
  }

  list(): Instrument[] {
    return this.instruments.map(instrument => ({ ...instrument }));
  }

  byId(id: string | null): Instrument | null {
    return id ? this.instruments.find(instrument => instrument.id === id) ?? null : null;
  }

  forAsset(asset: GlobalAsset): Instrument | null {
    return this.instruments.find(instrument => instrument.asset === asset) ?? null;
  }

  selectedStock(): Instrument | null {
    return this.instruments.find(instrument => instrument.kind === 'STOCK' && instrument.asset.startsWith('STOCK:')) ?? null;
  }

  save(input: InstrumentInput): { instrument: Instrument; instruments: readonly Instrument[] } {
    const instrument = this.validate({ ...input, id: input.id ?? generatedId(input) });
    const duplicateIsin = this.instruments.find(item => item.isin === instrument.isin && item.id !== instrument.id);
    if (duplicateIsin) throw new RangeError('An instrument with this ISIN already exists');
    const index = this.instruments.findIndex(item => item.id === instrument.id);
    const instruments = this.list();
    if (index < 0) instruments.push(instrument);
    else instruments[index] = instrument;
    return { instrument, instruments };
  }

  validate(input: InstrumentInput): Instrument {
    if (!input || typeof input !== 'object') throw new TypeError('Instrument input required');
    const id = input.id ?? generatedId(input);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,79}$/.test(id)) throw new RangeError('Invalid instrument ID');
    const isin = requiredText(input.isin, 'ISIN', 12).toUpperCase();
    if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) || !isinChecksum(isin)) throw new RangeError('Invalid ISIN checksum');
    const asset = input.asset;
    if (typeof asset !== 'string' || (!Object.hasOwn(ASSETS, asset) && !/^STOCK:[A-Z0-9][A-Z0-9.-]{0,31}$/.test(asset))) {
      throw new RangeError('Invalid global asset');
    }
    if (input.kind === 'STOCK' !== asset.startsWith('STOCK:')) throw new RangeError('STOCK kind and STOCK asset must be used together');
    if (!Object.hasOwn(KINDS, input.kind)) throw new RangeError('Invalid instrument kind');
    if (input.currency !== 'EUR' && input.currency !== 'USD') throw new RangeError('Instrument currency must be EUR or USD');
    if (typeof input.taxDeferred !== 'boolean') throw new RangeError('taxDeferred must be boolean');
    if (input.costBps !== null && (!Number.isSafeInteger(input.costBps) || input.costBps < 0 || input.costBps > 10000)) {
      throw new RangeError('costBps must be null or an integer from 0 to 10000');
    }
    return {
      id, asset, isin,
      name: requiredText(input.name, 'Instrument name'),
      entity: requiredText(input.entity, 'Entity'),
      currency: input.currency,
      kind: input.kind,
      taxDeferred: input.taxDeferred,
      costBps: input.costBps,
    };
  }
}
