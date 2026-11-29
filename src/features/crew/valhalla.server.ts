import { maxValhallaStops, metersBetween, readSegments, trackDistance, type TrackPoint } from './tracks';
import { surfaceDistance, type SurfaceDistance, type TrailAnchor } from './loop-routing';
import { findNetworkLoops, type NetworkWay } from './loop-network';

const profiles = {
  road: { use_trails: 0, use_tracks: 0, use_highways: 0.5 },
  mixed: { use_trails: 0.5, use_tracks: 0.5, use_highways: 0.2 },
  trails: { use_trails: 1, use_tracks: 1, use_highways: 0 },
} as const;
const valhalla = 'https://valhalla1.openstreetmap.de';
const headers = { 'Content-Type': 'application/json', 'X-Client-Id': 'mybikee.onrender.com' };

export type RoutePreference = keyof typeof profiles;
export type RouteManeuver = { instruction: string; type: number; index: number };
export type SuggestedRide = { points: TrackPoint[]; km: number; seconds: number; directions: string[]; maneuvers: RouteManeuver[]; snappedStops: TrackPoint[]; surface?: SurfaceDistance };

const cache = new Map<string, { expires: number; route: SuggestedRide }>();
const anchorCache = new Map<string, { expires: number; anchors: TrailAnchor[] }>();
let anchorRequest = false;
const networkCache = new Map<string, { expires: number; ways: NetworkWay[] }>();
let networkRequest = false;
let lastRequest = 0;
let running = false;

function decodeShape(shape: string): TrackPoint[] {
  let index = 0;
  let lat = 0;
  let lng = 0;
  const points: TrackPoint[] = [];
  function delta() {
    let value = 0;
    let shift = 0;
    while (index < shape.length && shift < 30) {
      const byte = shape.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) break;
      value |= (byte & 31) << shift;
      if (byte < 32) return (value & 1) ? ~(value >> 1) : value >> 1;
      shift += 5;
    }
    throw new Error('Invalid route shape');
  }
  while (index < shape.length) {
    lat += delta();
    lng += delta();
    points.push([lat / 1e6, lng / 1e6]);
  }
  return points;
}

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function searchLoopNetwork(start: TrackPoint, targetKm: number, preference: 'mixed' | 'trails', bearing?: number) {
  const radius = Math.min(0.15, Math.max(0.025, targetKm / 290));
  const lat = Number(start[0].toFixed(2));
  const lon = Number(start[1].toFixed(2));
  const width = radius / Math.max(0.15, Math.cos(lat * Math.PI / 180));
  const bounds = [Math.max(-90, lat - radius), Math.max(-180, lon - width), Math.min(90, lat + radius), Math.min(180, lon + width)]
    .map(value => value.toFixed(4)).join(',');
  const entry = networkCache.get(bounds);
  if (entry && entry.expires > Date.now()) return reply(findNetworkLoops(entry.ways, start, targetKm, preference, bearing));
  if (networkRequest) return reply({ error: 'busy' }, 429);
  networkRequest = true;
  try {
    const query = '[out:json][timeout:12];way["highway"~"^(primary|secondary|tertiary|unclassified|residential|service|living_street|track)$"]'
      + '["access"!~"^(no|private)$"]["vehicle"!~"^(no|private)$"]["motor_vehicle"!~"^(no|private)$"]["motorcycle"!~"^(no|private)$"](' + bounds + ');out geom(' + bounds + ') 7000;';
    const response = await fetch('https://ovp.dresel.systems/api/interpreter?' + new URLSearchParams({ data: query }), { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return reply({ error: 'network-unavailable' }, 502);
    const data = await response.json() as { remark?: string; elements?: { tags?: Record<string, string>; geometry?: ({ lat: number; lon: number } | null)[] }[] };
    if (data.remark || !data.elements) return reply({ error: 'network-unavailable' }, 502);
    const ways = data.elements.flatMap(({ tags, geometry }) => {
      if (!tags || !geometry?.length) return [];
      const surface = tags['surface'] ?? '';
      const trail = /^(unpaved|compacted|fine_gravel|gravel|dirt|earth|ground|grass|sand|rock|mud|pebblestone)$/.test(surface)
        || (!surface && tags['highway'] === 'track' && tags['tracktype'] !== 'grade1');
      const oneWay = tags['oneway'] === '-1' ? -1 : tags['oneway'] === 'yes' || tags['junction'] === 'roundabout' ? 1 : 0;
      const segments: TrackPoint[][] = [[]];
      for (const point of geometry) {
        if (point) segments.at(-1)!.push([point.lat, point.lon]);
        else if (segments.at(-1)!.length) segments.push([]);
      }
      return readSegments(segments).filter(points => points.length > 1).map(points => ({ points, trail, oneWay } satisfies NetworkWay));
    });
    if (networkCache.size >= 5) networkCache.delete(networkCache.keys().next().value!);
    networkCache.set(bounds, { ways, expires: Date.now() + 15 * 60000 });
    return reply(findNetworkLoops(ways, start, targetKm, preference, bearing));
  } catch { return reply({ error: 'network-unavailable' }, 502); }
  finally { networkRequest = false; }
}

async function findTrailAnchors(start: TrackPoint, radius: number) {
  const lat = Number(start[0].toFixed(2));
  const lon = Number(start[1].toFixed(2));
  const meters = Math.max(2000, Math.min(18000, Math.round(radius / 1000) * 1000));
  const key = [lat, lon, meters].join(':');
  const cached = anchorCache.get(key);
  if (cached && cached.expires > Date.now()) return reply(cached.anchors);
  if (anchorRequest) return reply({ error: 'busy' }, 429);
  anchorRequest = true;
  try {
    const around = '(around:' + meters + ',' + lat + ',' + lon + ')';
    const allowed = '["access"!~"^(no|private)$"]["vehicle"!~"^(no|private)$"]["motor_vehicle"!~"^(no|private)$"]["motorcycle"!~"^(no|private)$"]';
    const unpaved = '["surface"~"^(unpaved|compacted|fine_gravel|gravel|dirt|earth|ground|grass|sand|rock|mud|pebblestone)$"]';
    const query = '[out:json][timeout:8];(way["highway"="track"]["surface"!~"^(asphalt|paved|concrete.*|paving_stones|sett|cobblestone)$"]' + allowed + around +
      ';way["highway"~"^(unclassified|service|residential|tertiary)$"]' + unpaved + allowed + around +
      ';way["highway"="path"]["motorcycle"~"^(yes|designated)$"]' + allowed + around + ';);out geom 1250;';
    const response = await fetch('https://ovp.dresel.systems/api/interpreter?' + new URLSearchParams({ data: query }), {
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) return reply({ error: 'trail-anchors-unavailable' }, 502);
    const data = await response.json() as { remark?: string; elements?: { geometry?: { lat: number; lon: number }[] }[] };
    if (data.remark || !data.elements) return reply({ error: 'trail-anchors-unavailable' }, 502);
    const anchors = data.elements.flatMap(({ geometry }) => {
      const line = readSegments([geometry?.map(point => [point.lat, point.lon])])[0];
      if (!line || line.length < 2) return [];
      const meters = trackDistance([line]);
      if (meters < 140) return [];
      const at = (target: number): TrackPoint => {
        let progress = 0;
        for (let index = 1; index < line.length; index++) {
          const first = line[index - 1]!;
          const last = line[index]!;
          const length = metersBetween(first, last);
          if (length && progress + length >= target) {
            const ratio = (target - progress) / length;
            return [first[0] + (last[0] - first[0]) * ratio, first[1] + (last[1] - first[1]) * ratio];
          }
          progress += length;
        }
        return line.at(-1)!;
      };
      return [{ first: at(meters * 0.12), last: at(meters * 0.88), meters }] satisfies TrailAnchor[];
    });
    if (anchorCache.size >= 32) anchorCache.delete(anchorCache.keys().next().value!);
    anchorCache.set(key, { anchors, expires: Date.now() + 15 * 60000 });
    return reply(anchors);
  } catch { return reply({ error: 'trail-anchors-unavailable' }, 502); }
  finally { anchorRequest = false; }
}

async function measureSurfaces(shapes: string[], preference: RoutePreference, km: number) {
  type Edge = { surface?: string; length?: number };
  const allEdges: Edge[] = [];
  const signal = AbortSignal.timeout(10000);
  for (const shape of shapes) {
    const response = await fetch(valhalla + '/trace_attributes', {
      method: 'POST', headers, signal,
      body: JSON.stringify({
        encoded_polyline: shape,
        shape_match: 'edge_walk', costing: 'motorcycle', units: 'kilometers',
        costing_options: { motorcycle: profiles[preference] },
        filters: { action: 'include', attributes: ['edge.surface', 'edge.length'] },
      }),
    });
    if (!response.ok) return undefined;
    const { edges } = await response.json() as { edges?: Edge[] };
    if (!edges?.length) return undefined;
    allEdges.push(...edges);
  }
  return surfaceDistance(allEdges, km);
}

export async function routingResponse(request: Request) {
  if (process.env['VALHALLA_DEMO_ENABLED'] === 'false') return reply({ error: 'disabled' }, 503);
  if (request.method !== 'POST') return reply({ error: 'method' }, 405);
  const origin = request.headers.get('origin');
  if (origin !== 'https://mybikee.onrender.com' && origin !== new URL(request.url).origin) return reply({ error: 'origin' }, 403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply({ error: 'input' }, 400);

  let input: { start?: unknown; end?: unknown; preference?: unknown; via?: unknown; strictEnd?: unknown; automaticLoop?: unknown; strictSurface?: unknown; includeSurface?: unknown; trailAnchorsRadius?: unknown; useTrailAnchors?: unknown; allowTrailReturn?: unknown; networkLoopKm?: unknown; bearing?: unknown };
  try {
    const body = await request.text();
    if (body.length > 4096) return reply({ error: 'input' }, 400);
    input = JSON.parse(body);
    if (!input || typeof input !== 'object') return reply({ error: 'input' }, 400);
  } catch { return reply({ error: 'input' }, 400); }
  if (typeof input.networkLoopKm === 'number') {
    const start = readSegments([[input.start]])[0]?.[0];
    const km = input.networkLoopKm;
    const bearing = typeof input.bearing === 'number' && Number.isFinite(input.bearing) && input.bearing >= 0 && input.bearing < 360 ? input.bearing : undefined;
    if (!start || !Number.isFinite(km) || km < 3 || km > 200 || (input.preference !== 'mixed' && input.preference !== 'trails')) return reply({ error: 'input' }, 400);
    return searchLoopNetwork(start, km, input.preference, bearing);
  }
  if (typeof input.trailAnchorsRadius === 'number') {
    const start = readSegments([[input.start]])[0]?.[0];
    if (!start || !Number.isFinite(input.trailAnchorsRadius)) return reply({ error: 'input' }, 400);
    return findTrailAnchors(start, input.trailAnchorsRadius);
  }
  const via = input.via ?? [];
  if (!Array.isArray(via) || via.length > maxValhallaStops - 2) return reply({ error: 'input' }, 400);
  const [locations] = readSegments([[input.start, ...via, input.end]]);
  const preference = input.preference as RoutePreference;
  if (!locations || !Object.hasOwn(profiles, preference)) return reply({ error: 'input' }, 400);
  const automaticLoop = input.automaticLoop === true && locations[0]![0] === locations.at(-1)![0] && locations[0]![1] === locations.at(-1)![1];
  const anchored = automaticLoop && input.useTrailAnchors === true;
  const allowTrailReturn = anchored && preference === 'trails' && input.allowTrailReturn === true;
  const wideLoop = automaticLoop && !anchored && via.length === 2;
  const strictSurface = input.strictSurface === true && preference === 'road';
  const includeSurface = input.includeSurface === true || strictSurface;
  const key = JSON.stringify([preference, automaticLoop, wideLoop, anchored, allowTrailReturn, strictSurface, includeSurface, input.strictEnd === true, locations.map(point => point.map(value => Number(value.toFixed(5))))]);
  const entry = cache.get(key);
  if (entry && entry.expires > Date.now()) return reply(entry.route);
  if (running || Date.now() - lastRequest < 1200) return reply({ error: 'busy' }, 429);
  const passageTolerance = wideLoop ? 4000 : anchored ? 120 : 250;
  lastRequest = Date.now();
  running = true;

  try {
    const response = await fetch(valhalla + '/route', {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        locations: locations.map(([lat, lon], index) => ({ lat, lon, type: automaticLoop && !allowTrailReturn && index > 0 && index < locations.length - 1 ? 'break_through' : 'break',
          radius: 0, search_cutoff: index === 0 || index === locations.length - 1 ? Math.max(250, passageTolerance) : passageTolerance, rank_candidates: true,
        })),
        costing: 'motorcycle', costing_options: { motorcycle: profiles[preference] },
        units: 'km', language: 'fr-FR',
      }),
    });
    if (response.status === 429) return reply({ error: 'busy' }, 429);
    if (response.status === 400 || response.status === 404) return reply({ error: via.length ? 'unreachable-via' : 'no-route' }, 404);
    if (!response.ok) return reply({ error: 'unavailable' }, 502);
    const result = await response.json() as { trip?: {
      summary?: { length: number; time: number };
      legs?: { shape: string; maneuvers?: { instruction: string; type: number; begin_shape_index: number }[] }[];
    }};
    const summary = result.trip?.summary;
    const legs = result.trip?.legs;
    if (!summary || !legs?.length || !Number.isFinite(summary.length) || !Number.isFinite(summary.time)) {
      return reply({ error: 'no-route' }, 404);
    }
    const shapes = legs.map(leg => decodeShape(leg.shape));
    if (via.length && (shapes.length !== locations.length - 1 || locations.slice(1, -1).some((location, index) => {
      const arrival = shapes[index]?.at(-1);
      return !arrival || metersBetween(location, arrival) > passageTolerance;
    }))) return reply({ error: 'unreachable-via' }, 404);
    if (input.strictEnd === true) {
      const arrival = shapes.at(-1)?.at(-1);
      if (!arrival || metersBetween(locations[locations.length - 1]!, arrival) > passageTolerance) return reply({ error: 'unreachable-via' }, 404);
    }
    let pointOffset = 0;
    const maneuvers = legs.flatMap((leg, legIndex) => {
      const shape = shapes[legIndex]!;
      const offset = pointOffset;
      pointOffset += shape.length - 1;
      return (leg.maneuvers ?? []).flatMap(step => Number.isInteger(step.begin_shape_index) && shape[step.begin_shape_index]
        ? [{ instruction: step.instruction, type: step.type, index: offset + step.begin_shape_index }] : []);
    });
    const route: SuggestedRide = {
      points: shapes.flatMap((shape, index) => index ? shape.slice(1) : shape),
      km: summary.length, seconds: summary.time,
      snappedStops: shapes.flatMap(shape => { const arrival = shape.at(-1); return arrival ? [arrival] : []; }),
      maneuvers,
      directions: legs.flatMap(leg => (leg.maneuvers ?? []).map(step => step.instruction)),
    };
    if (route.points.length < 2) return reply({ error: 'no-route' }, 404);
    if (includeSurface) {
      const surface = await measureSurfaces(legs.map(leg => leg.shape), preference, route.km).catch(() => undefined);
      if (strictSurface && (!surface || surface.unknown > 0)) return reply({ error: 'surface-unverified' }, 502);
      if (strictSurface && surface && surface.trails > 0) return reply({ error: 'surface-mismatch' }, 422);
      if (surface) route.surface = surface;
    }
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(key, { expires: Date.now() + 600000, route });
    return reply(route);
  } catch {
    return reply({ error: 'unavailable' }, 502);
  } finally { running = false; }
}
