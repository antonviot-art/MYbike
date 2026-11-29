import { metersBetween, type TrackPoint } from './tracks';

export type SurfaceDistance = { paved: number; trails: number; unknown: number };
const paved = new Set(['paved_smooth', 'paved', 'paved_rough']);
const trails = new Set(['compacted', 'dirt', 'gravel', 'path']);

export function surfaceDistance(edges: { surface?: string; length?: number }[], routeKm: number): SurfaceDistance | undefined {
  if (!edges.length || edges.some(edge => !Number.isFinite(edge.length) || edge.length! < 0)) return undefined;
  const counts: SurfaceDistance = { paved: 0, trails: 0, unknown: 0 };
  for (const edge of edges) {
    const category = edge.surface && paved.has(edge.surface) ? 'paved' : edge.surface && trails.has(edge.surface) ? 'trails' : 'unknown';
    counts[category] += edge.length!;
  }
  const total = counts.paved + counts.trails + counts.unknown;
  if (!total || Math.abs(total - routeKm) > Math.max(0.05, routeKm * 0.08)) return undefined;
  return { paved: counts.paved / total * routeKm, trails: counts.trails / total * routeKm, unknown: counts.unknown / total * routeKm };
}

export function repeatedDistance(points: TrackPoint[]) {
  const seen = new Set<string>();
  let repeated = 0;
  const key = ([lat, lng]: TrackPoint) => Math.round(lat * 100000) + ':' + Math.round(lng * 100000);
  for (let index = 1; index < points.length; index++) {
    const first = points[index - 1]!;
    const last = points[index]!;
    const a = key(first);
    const b = key(last);
    if (a === b) continue;
    const edge = a < b ? a + '/' + b : b + '/' + a;
    if (seen.has(edge)) repeated += metersBetween(first, last);
    seen.add(edge);
  }
  return repeated / 1000;
}
