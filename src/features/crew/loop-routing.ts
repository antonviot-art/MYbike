import type { TrackPoint } from './tracks';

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
  if (points.length < 2) return 0;
  const [baseLat, baseLng] = points[0]!;
  const longitudeScale = 111195 * Math.cos(baseLat * Math.PI / 180);
  type Sample = { x: number; y: number; dx: number; dy: number; progress: number };
  const seen = new Map<string, Sample[]>();
  let traveled = 0;
  let repeated = 0;
  for (let index = 1; index < points.length; index++) {
    const [firstLat, firstLng] = points[index - 1]!;
    const [lastLat, lastLng] = points[index]!;
    const x0 = (firstLng - baseLng) * longitudeScale;
    const y0 = (firstLat - baseLat) * 111195;
    const xLength = (lastLng - firstLng) * longitudeScale;
    const yLength = (lastLat - firstLat) * 111195;
    const length = Math.hypot(xLength, yLength);
    if (length < 0.1) continue;
    const divisions = Math.ceil(length / 4);
    const step = length / divisions;
    for (let division = 0; division < divisions; division++) {
      const fraction = (division + 0.5) / divisions;
      const sample = { x: x0 + xLength * fraction, y: y0 + yLength * fraction,
        dx: xLength / length, dy: yLength / length, progress: traveled + length * fraction };
      const column = Math.floor(sample.x / 8);
      const row = Math.floor(sample.y / 8);
      const overlaps = [-1, 0, 1].some(x => [-1, 0, 1].some(y => seen.get((column + x) + ':' + (row + y))?.some(other =>
        Math.abs(sample.dx * other.dx + sample.dy * other.dy) >= 0.92 &&
        (sample.progress - other.progress > 20 || sample.dx * other.dx + sample.dy * other.dy < -0.92) &&
        Math.hypot(sample.x - other.x, sample.y - other.y) <= 4.5)));
      if (overlaps) repeated += step;
      const cell = column + ':' + row;
      const matches = seen.get(cell) ?? [];
      matches.push(sample);
      seen.set(cell, matches);
    }
    traveled += length;
  }
  return repeated / 1000;
}

export function loopTargetError(route: { km: number; seconds: number }, km?: number, minutes?: number) {
  const errors = [
    ...(km ? [Math.abs(route.km - km) / km] : []),
    ...(minutes ? [Math.abs(route.seconds / 60 - minutes) / minutes] : []),
  ];
  return { average: errors.length ? errors.reduce((sum, error) => sum + error, 0) / errors.length : 0,
    exceeds: Boolean((km && route.km > km * 1.5) || (minutes && route.seconds / 60 > minutes * 1.5)) };
}

export function loopSignature(points: TrackPoint[]) {
  const cells = new Set(points.map(([lat, lng]) => lat.toFixed(3) + ',' + lng.toFixed(3)));
  return Array.from(cells).sort().join(';');
}

export function isSuggestedLoop(route: { km: number; seconds: number }, repeatedKm: number, distance?: number, minutes?: number) {
  if (route.km <= 0 || repeatedKm > route.km * 0.2) return false;
  if (distance && (route.km < distance * 0.7 || route.km > distance * 1.35)) return false;
  const actualMinutes = route.seconds / 60;
  return !minutes || (actualMinutes >= minutes * 0.65 && actualMinutes <= minutes * 1.5);
}

export function rankLoop(route: { km: number; seconds: number; surface?: SurfaceDistance }, repeatedKm: number, options: {
  km?: number | undefined; minutes?: number | undefined; favorTrails: boolean; sameAsLast: boolean; allowRepeated?: boolean;
}) {
  if (route.km <= 0 || (!options.allowRepeated && repeatedKm / route.km >= 0.4)) return undefined;
  const target = loopTargetError(route, options.km, options.minutes);
  const trailShare = (route.surface?.trails ?? 0) / route.km;
  const clean = repeatedKm <= 0.025 && !target.exceeds;
  const score = (clean ? 0 : options.allowRepeated ? 0.5 : 8) + (options.allowRepeated ? 2 : 7) * repeatedKm / route.km
    + target.average * (options.allowRepeated ? 0.35 : 1) + (target.exceeds ? 2 : 0)
    + (options.sameAsLast ? 3 : 0) - (options.favorTrails ? trailShare * 2 : 0);
  return { score, repeatedKm, targetExceeded: target.exceeds };
}
