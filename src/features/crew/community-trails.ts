import { metersBetween, metersFromRoute, type TrackPoint } from './tracks';

export type TrailBounds = [south: number, west: number, north: number, east: number];

export async function loadMappedWays(bounds: TrailBounds, signal: AbortSignal): Promise<TrackPoint[][] | undefined> {
  const query = '[out:json][timeout:8];way["highway"](' + bounds.join(',') + ');out count;out geom(' + bounds.join(',') + ') 2001;';
  const response = await fetch('https://ovp.dresel.systems/api/interpreter?' + new URLSearchParams({ data: query }), { signal });
  if (!response.ok) return;
  const result = await response.json() as { remark?: string; elements?: { type: string; tags?: { ways?: string }; geometry?: ({ lat: number; lon: number } | null)[] }[] };
  const count = Number(result.elements?.find(item => item.type === 'count')?.tags?.ways);
  if (result.remark || !result.elements || !Number.isFinite(count) || count > 2000) return;
  return result.elements.flatMap(item => {
    const segments: TrackPoint[][] = [[]];
    for (const point of item.geometry ?? []) {
      if (point) segments.at(-1)!.push([point.lat, point.lon]);
      else if (segments.at(-1)!.length) segments.push([]);
    }
    return segments.filter(segment => segment.length > 1);
  });
}

export function unmappedTrails<T extends { segments: TrackPoint[][] }>(paths: T[], mapped: TrackPoint[][], bounds: TrailBounds): T[] {
  const [south, west, north, east] = bounds;
  const accepted = new Map<string, TrackPoint[][]>();
  const lonScale = Math.max(0.02, Math.cos((south + north) * Math.PI / 360));
  const inside = ([lat, lng]: TrackPoint) => lat > south && lat < north && lng > west && lng < east;
  const midpoint = (first: TrackPoint, last: TrackPoint, fraction: number): TrackPoint =>
    [first[0] + (last[0] - first[0]) * fraction, first[1] + (last[1] - first[1]) * fraction];
  return paths.map(path => {
    const segments: TrackPoint[][] = [];
    for (const trace of path.segments) {
      let line: TrackPoint[] | undefined;
      for (let index = 1; index < trace.length; index++) {
        const first = trace[index - 1]!;
        const last = trace[index]!;
        const distance = metersBetween(first, last);
        if (!inside(first) || !inside(last) || distance < 0.5 || distance > 100) { line = undefined; continue; }
        const steps = Math.ceil(distance / 6);
        for (let step = 0; step < steps; step++) {
          const start = midpoint(first, last, step / steps);
          const end = midpoint(first, last, (step + 1) / steps);
          const center = midpoint(start, end, 0.5);
          const row = Math.floor((center[0] - south) * 111195 / 10);
          const column = Math.floor((center[1] - west) * 111195 * lonScale / 10);
          const nearby = [-1, 0, 1].flatMap(y => [-1, 0, 1].flatMap(x => accepted.get((row + y) + ':' + (column + x)) ?? []));
          if ([start, center, end].some(point => metersFromRoute(point, mapped) <= 14) ||
              [start, center, end].every(point => metersFromRoute(point, nearby) <= 3)) {
            line = undefined;
            continue;
          }
          if (line) line.push(end);
          else { line = [start, end]; segments.push(line); }
          const cell = row + ':' + column;
          const edges = accepted.get(cell) ?? [];
          edges.push([start, end]);
          accepted.set(cell, edges);
        }
      }
    }
    return { ...path, segments };
  }).filter(path => path.segments.length);
}
