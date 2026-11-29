export type AccelerationStats = { weightedSum: number; milliseconds: number; max: number };

export function accelerationG(previousKmh: number, currentKmh: number, milliseconds: number) {
  if (milliseconds < 500 || milliseconds > 4000) return undefined;
  const estimate = (currentKmh - previousKmh) / 3.6 / (milliseconds / 1000) / 9.81;
  return Math.abs(estimate) <= 2 ? estimate : undefined;
}

export function accumulateG(stats: AccelerationStats | undefined, acceleration: number, milliseconds: number): AccelerationStats {
  const magnitude = Math.abs(acceleration);
  return {
    weightedSum: (stats?.weightedSum ?? 0) + magnitude * milliseconds,
    milliseconds: (stats?.milliseconds ?? 0) + milliseconds,
    max: Math.max(stats?.max ?? 0, magnitude),
  };
}

export function readAccelerationStats(value: unknown): AccelerationStats | undefined {
  if (!value || typeof value !== 'object') return;
  const stats = value as AccelerationStats;
  if (Number.isFinite(stats.weightedSum) && stats.weightedSum >= 0 && Number.isFinite(stats.milliseconds) &&
      stats.milliseconds > 0 && Number.isFinite(stats.max) && stats.max >= 0 && stats.max <= 2) return stats;
  return undefined;
}

export function formatG(value: number | undefined) {
  return value === undefined ? '—' : value.toFixed(2).replace('.', ',') + ' g';
}
