function assertWindow(window: number): void {
  if (!Number.isSafeInteger(window) || window <= 0) throw new RangeError('Window must be a positive integer');
}

export function sma(values: readonly number[], window: number): number {
  assertWindow(window);
  if (values.length < window) throw new RangeError('Insufficient SMA observations');
  let mean = 0;
  for (let index = values.length - window; index < values.length; index++) {
    const value = values[index]!;
    if (!Number.isFinite(value)) throw new RangeError('Nonfinite SMA observation');
    mean += value / window;
  }
  if (!Number.isFinite(mean)) throw new RangeError('SMA overflow');
  return mean;
}

export function momentum(values: readonly number[], window: number): number {
  assertWindow(window);
  if (values.length <= window) throw new RangeError('Momentum requires window+1 prices');
  for (let index = values.length - 1 - window; index < values.length; index++) {
    if (!Number.isFinite(values[index]) || values[index]! <= 0) throw new RangeError('Momentum requires positive finite prices');
  }
  const result = values[values.length - 1]! / values[values.length - 1 - window]! - 1;
  if (!Number.isFinite(result)) throw new RangeError('Momentum overflow');
  return result;
}

/** Rows are aligned observations, columns WORLD,NASDAQ,SP500. Denominator n-1. */
export function sampleCovariance(returns: readonly (readonly number[])[], annualization = 252): readonly (readonly number[])[] {
  if (!Number.isFinite(annualization) || annualization <= 0) throw new RangeError('Invalid annualization');
  if (returns.length < 2) throw new RangeError('Covariance requires two observations');
  const mean = [0, 0, 0];
  const sums = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let count = 0;
  for (const row of returns) {
    if (row.length !== 3 || row.some(value => !Number.isFinite(value))) throw new RangeError('Covariance requires finite three-column observations');
    count++;
    const delta = row.map((value, i) => value - mean[i]!);
    for (let i = 0; i < 3; i++) mean[i] = mean[i]! + delta[i]! / count;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j <= i; j++) sums[i]![j] = sums[i]![j]! + delta[i]! * (row[j]! - mean[j]!);
    }
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j <= i; j++) {
      const value = sums[i]![j]! / (count - 1) * annualization;
      if (!Number.isFinite(value)) throw new RangeError('Covariance overflow');
      sums[i]![j] = value;
      sums[j]![i] = value;
    }
  }
  return sums;
}

export function validateCovariance(matrix: readonly (readonly number[])[]): void {
  if (matrix.length !== 3 || matrix.some(row => row.length !== 3 || row.some(value => !Number.isFinite(value)))) throw new RangeError('Invalid covariance dimensions or values');
  const scale = Math.max(...matrix.flat().map(Math.abs));
  if (scale === 0) return;
  const normalized = matrix.map(row => row.map(value => value / scale));
  const tolerance = 64 * Number.EPSILON;
  for (let i = 0; i < 3; i++) {
    if (normalized[i]![i]! < 0) throw new RangeError('Negative covariance variance');
    for (let j = 0; j < 3; j++) {
      if (Math.abs(normalized[i]![j]! - normalized[j]![i]!) > tolerance) throw new RangeError('Covariance must be symmetric');
      if (normalized[i]![i]! * normalized[j]![j]! - normalized[i]![j]! ** 2 < -tolerance) throw new RangeError('Covariance must be positive semidefinite');
    }
  }
  const [a, b, c] = normalized;
  const determinant = a![0]! * (b![1]! * c![2]! - b![2]! * c![1]!) - a![1]! * (b![0]! * c![2]! - b![2]! * c![0]!) + a![2]! * (b![0]! * c![1]! - b![1]! * c![0]!);
  if (determinant < -tolerance) throw new RangeError('Covariance must be positive semidefinite');
}
