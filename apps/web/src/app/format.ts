import { Pipe, type PipeTransform } from '@angular/core';
import type { Asset, BacktestStrategy, CorePolicy } from '@stable-funds/contracts';
const numberFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const euroFormat = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const euroInputFormat = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
const percentFormat = new Intl.NumberFormat('es-ES', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function euros(cents: number): string { return euroFormat.format(cents / 100); }
export function dayText(value: string): string {
  const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return Number.isNaN(date.valueOf()) ? 'No disponible' : new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/Madrid' }).format(date);
}
@Pipe({ name: 'money', standalone: true })
export class MoneyPipe implements PipeTransform {
  transform(value: number | null | undefined): string { return value != null && Number.isFinite(value) ? euros(value) : 'No disponible'; }
}
@Pipe({ name: 'ratio', standalone: true })
export class RatioPipe implements PipeTransform {
  transform(value: number | null | undefined, bps = false): string { return value != null && Number.isFinite(value) ? percentFormat.format(bps ? value / 10000 : value) : 'No disponible'; }
}
@Pipe({ name: 'quantity', standalone: true })
export class QuantityPipe implements PipeTransform {
  transform(value: number | null | undefined): string { return value != null && Number.isFinite(value) ? numberFormat.format(value) : 'No disponible'; }
}
@Pipe({ name: 'day', standalone: true })
export class DayPipe implements PipeTransform {
  transform(value: string | Date | null | undefined): string {
    if (!value) return 'No disponible';
    if (value instanceof Date && Number.isNaN(value.valueOf())) return 'No disponible';
    const date = value instanceof Date ? value.toISOString() : value;
    return dayText(date);
  }
}
export const assets: readonly Asset[] = ['WORLD', 'SP500', 'NASDAQ', 'CASH'];
export const assetNames: Record<Asset, string> = { WORLD: 'MSCI World', SP500: 'S&P 500', NASDAQ: 'Nasdaq 100', CASH: 'Monetario EUR' };
export const corePolicyNames: Record<CorePolicy, string> = { AUTO: 'Automático · momentum World / S&P 500', WORLD: 'Fijo · MSCI World', SP500: 'Fijo · S&P 500' };
export const strategyNames: Record<BacktestStrategy, string> = {
  V3_SIMPLE_75: 'V3 · Aportación 75/25', V3_SMART: 'V3 · DCA inteligente', V3_NO_FLOWS: 'V3 · Sin aportaciones', V3_N15: 'V3 + Nasdaq 15 % · DCA100', V3_N15_FROZEN_20261210: 'V3 + Nasdaq 15 % · DCA75 histórico', CONTROL_50_50: 'Control 50/50 + MM200', WORLD_BH: 'World · Buy & hold', SP500_BH: 'S&P 500 · Buy & hold', NASDAQ_BH: 'Nasdaq · Buy & hold',
};
export function euroInput(value: number): string { return euroInputFormat.format(value / 100); }
export function cents(value: string | number): number | null {
  const normalized = String(value).trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(result) ? result : null;
}
