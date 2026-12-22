import { metersBetween, metersFromRoute, type TrackPoint } from './tracks';

export type TrailBounds = [south: number, west: number, north: number, east: number];

async function requestMappedWays(endpoint: string, bounds: TrailBounds, signal: AbortSignal): Promise<TrackPoint[][] | undefined> {
  const query = '[out:json][timeout:8];way["highway"](' + bounds.join(',') + ');out count;out geom(' + bounds.join(',') + ') 2001;';
  const response = await fetch(endpoint + '?' + new URLSearchParams({ data: query }), { signal });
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

export async function loadMappedWays(bounds: TrailBounds, signal: AbortSignal): Promise<TrackPoint[][] | undefined> {
  const endpoints = ['https://ovp.dresel.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  for (const endpoint of endpoints) {
    if (signal.aborted) return;
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 9000);
    const ways = await requestMappedWays(endpoint, bounds, request.signal).catch(() => undefined).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    });
    if (ways) return ways;
  }
  return undefined;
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

function nearestMappedPoint(point: TrackPoint, mapped: TrackPoint[][]) {
  let nearest: TrackPoint | undefined;
  let distance = 25;
  const scale = Math.max(0.02, Math.cos(point[0] * Math.PI / 180));
  for (const way of mapped) for (let index = 1; index < way.length; index++) {
    const [lat, lng] = way[index - 1]!;
    const [nextLat, nextLng] = way[index]!;
    const dy = nextLat - lat;
    const dx = (nextLng - lng) * scale;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) continue;
    const ratio = Math.max(0, Math.min(1, ((point[0] - lat) * dy + (point[1] - lng) * scale * dx) / lengthSquared));
    const candidate: TrackPoint = [lat + dy * ratio, lng + (nextLng - lng) * ratio];
    const separation = metersBetween(point, candidate);
    if (separation < distance) { distance = separation; nearest = candidate; }
  }
  return nearest;
}

export function connectCommunityTrails<T extends { segments: TrackPoint[][] }>(paths: T[], mapped: TrackPoint[][]): T[] {
  const fragments = paths.flatMap(path => path.segments.filter(line => line.length > 1).map(line => ({ path, line })));
  const connected: T[] = [];
  while (fragments.length) {
    const current = fragments.pop()!;
    let line = current.line.slice();
    for (const fromStart of [false, true]) {
      for (;;) {
        const endpoint = fromStart ? line[0]! : line.at(-1)!;
        const mappedPoint = nearestMappedPoint(endpoint, mapped);
        const mappedDistance = mappedPoint ? metersBetween(endpoint, mappedPoint) : Infinity;
        let closest = -1;
        let reversed = false;
        let gap = Math.min(18, mappedDistance + 3);
        fragments.forEach(({ line: candidate }, index) => {
          for (const reverse of [false, true]) {
            const join = reverse === fromStart ? candidate[0]! : candidate.at(-1)!;
            const distance = metersBetween(endpoint, join);
            if (distance < gap) { closest = index; reversed = reverse; gap = distance; }
          }
        });
        if (closest < 0) break;
        const next = fragments.splice(closest, 1)[0]!.line;
        const oriented = reversed ? next.slice().reverse() : next;
        line = fromStart ? [...oriented, ...line] : [...line, ...oriented];
      }
    }
    const start = nearestMappedPoint(line[0]!, mapped);
    const end = nearestMappedPoint(line.at(-1)!, mapped);
    if (start && end) connected.push({ ...current.path, segments: [[start, ...line, end]] });
  }
  return connected;
}
