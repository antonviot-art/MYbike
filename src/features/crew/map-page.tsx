import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ClientOnly, Link } from '@tanstack/react-router';
import { ArrowRight, Layers, Navigation, Upload, MapPin, Route, LocateFixed, Signpost, Share2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CrewShell } from './shell';
import { useCrew } from './context';
import { readGpx } from './data';
import { maxValhallaStops, metersBetween, readSegments } from './tracks';
import { livePilots } from './live-location';
import { useInitialPosition } from './use-initial-position';
import type { RoutePreference, SuggestedRide } from './valhalla.server';
import { toast } from 'sonner';
import { resizePhoto } from './photo-crop';
import { isSuggestedLoop, matchesLoopSurface, rankLoop, repeatedDistance, trailLoopPassages, trailReturnPassages, type SurfaceDistance, type TrailAnchor } from './loop-routing';
import { connectCommunityTrails, loadMappedWays, unmappedTrails, type TrailBounds } from './community-trails';

const noPoints: Point[] = [];
const MapView = lazy(() => import('./map-view'));
type Point = [number, number];
const categories = [
  { id: 'event', label: 'Événements', color: '#dc2626' },
  { id: 'fuel', label: 'Essence', color: '#d97706' },
  { id: 'charging', label: 'Recharge', color: '#7c3aed' },
  { id: 'parking', label: 'Parking', color: '#2563eb' },
  { id: 'other', label: 'Autres repères', color: '#475569' },
] as const;
const osmTags = { fuel: 'fuel', charging: 'charging_station', parking: 'parking' } as const;
const pinBadges = { camera: '📷', view: '🏞️', stop: '☕', meeting: '⚑' } as const;
type NearbyPlace = { lat: number; lng: number; label: string; color: string; category: string };
type LoopCandidate = { route: SuggestedRide; score: number; signature: string; repeatedKm: number; targetExceeded: boolean };

function SurfaceBar({ surface }: { surface: SurfaceDistance }) {
  const total = surface.trails + surface.paved + surface.unknown;
  if (total <= 0) return null;
  const sections = [
    { label: 'Chemins', km: surface.trails, color: 'bg-green-600' },
    { label: 'Goudron', km: surface.paved, color: 'bg-red-500' },
    ...(surface.unknown > 0 ? [{ label: 'Non renseigné', km: surface.unknown, color: 'bg-zinc-500' }] : []),
  ];
  return <div className="grid gap-2">
    <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      {sections.map(section => <span key={section.label} className={section.color} style={{ width: section.km / total * 100 + '%' }} />)}
    </div>
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {sections.map(section => <li key={section.label} className="flex items-center gap-1.5">
        <span className={'size-2 rounded-full ' + section.color} aria-hidden="true" />
        {section.label} · {section.km.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km
      </li>)}
    </ul>
  </div>;
}

export function MapPage({ loop = false, circuitId }: { loop?: boolean; circuitId?: string | undefined }) {
  const { records, add, remove, upload, user, sharing, setSharing, positionClock, locationStatus, aerial, setAerial } = useCrew();
  const [view, setView] = useState<'locate' | 'route'>(loop || circuitId ? 'route' : 'locate');
  const locating = view === 'locate';
  const [focus, setFocus] = useState(0);
  const devicePosition = useInitialPosition();
  const [points, setPoints] = useState<Point[]>([]);
  const [mode, setMode] = useState<'draw' | 'mark' | 'route-start' | 'route-end' | 'route-via'>();
  const [pin, setPin] = useState<Point>();
  const [routeOpen, setRouteOpen] = useState(Boolean(loop || circuitId));
  const [loopMinutes, setLoopMinutes] = useState('');
  const [loopKm, setLoopKm] = useState('');
  const [loopDirection, setLoopDirection] = useState('auto');
  const lastLoop = useRef<string | undefined>(undefined);
  const [routeStart, setRouteStart] = useState<Point>();
  const [routeEnd, setRouteEnd] = useState<Point>();
  const [via, setVia] = useState<Point[]>([]);
  const [savedOpen, setSavedOpen] = useState(false);
  const [savingRoute, setSavingRoute] = useState(false);
  const [preference, setPreference] = useState<RoutePreference>('mixed');
  const [suggested, setSuggested] = useState<SuggestedRide & { viaOffset: number; repeatedKm?: number; targetExceeded?: boolean }>();
  const [loopAlternative, setLoopAlternative] = useState<LoopCandidate>();
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState('all');
  useEffect(() => { setLoopAlternative(undefined); }, [loopKm, loopMinutes, loopDirection, preference, routeStart, via]);
  const destinationCircuit = records.find(record => record.id === circuitId && record.kind === 'ride-track' && record.payload['visibility'] === 'public');
  const circuitDestinationSet = useRef(false);
  useEffect(() => {
    const start = readSegments(destinationCircuit?.payload['segments'])[0]?.[0];
    if (!start || circuitDestinationSet.current) return;
    circuitDestinationSet.current = true;
    setRouteEnd(start);
  }, [destinationCircuit]);
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const nearbyCache = useRef(new Map<string, { expires: number; places: NearbyPlace[] }>());
  const [searching, setSearching] = useState(false);
  const [viewport, setViewport] = useState({ lat: 48.067, lng: 6.862, zoom: 12 });
  const [deletePin, setDeletePin] = useState<{ id: string; label: string }>();
  const [placeError, setPlaceError] = useState(false);
  const hasPlaces = category === 'all' || Object.hasOwn(osmTags, category);
  const radius = viewport.zoom < 12 ? 18000 : viewport.zoom < 15 ? 6000 : 1250;
  const step = radius / 240000;
  const lat = (Math.round(viewport.lat / step) * step).toFixed(5);
  const lng = (Math.round(viewport.lng / step) * step).toFixed(5);
  const showPlaces = locating && hasPlaces && viewport.zoom >= 10;
  const sharedPosition = sharing && user ? livePilots(records.filter(record => record.author_id === user.id), positionClock)[0] : undefined;
  const ownPosition = sharedPosition ?? devicePosition;
  const circuitRecords = category === 'all' || category === 'circuits' ? records.filter(record => record.kind === 'ride-track' &&
    record.payload['circuit'] === true && record.payload['visibility'] === 'public') : [];
  const markers = [
    ...circuitRecords.flatMap(record => {
      const point = readSegments(record.payload['segments'])[0]?.[0];
      return point ? [{ lat: point[0], lng: point[1], label: String(record.payload['name'] ?? 'Boucle'), live: false,
        color: '#7c3aed', category: 'circuit', circuitId: record.id }] : [];
    }),
    ...(!user && (category === 'all' || category === 'parking') ? [{ lat: 48.065, lng: 6.863, label: 'Parking du lac · Démo', color: '#2563eb', category: 'parking', live: false }] : []),
    ...records.filter(record => record.kind === 'marker' && (category === 'all' || (record.payload['category'] ?? 'other') === category)).map(record => ({
      lat: Number(record.payload['lat']), lng: Number(record.payload['lng']),
      label: String(record.payload['label']), live: false,
      category: String(record.payload['category'] ?? 'other'),
      badge: pinBadges[record.payload['badge'] as keyof typeof pinBadges],
      photo: typeof record.payload['photo'] === 'string' ? record.payload['photo'] : undefined,
      onRemove: (user ? record.author_id === user.id : !record.author_id && /^[0-9a-f-]{36}$/i.test(record.id))
        ? () => setDeletePin({ id: record.id, label: String(record.payload['label']) }) : undefined,
      color: categories.find(item => item.id === record.payload['category'])?.color ?? '#475569',
    })),
    ...((category === 'all' || category === 'event') ? records.flatMap(record => {
      if (record.kind !== 'rasso' || !(Date.parse(String(record.payload['when'])) > Date.now())) return [];
      const point = readSegments([[record.payload['pin']]])[0]?.[0];
      return point ? [{ lat: point[0], lng: point[1], label: String(record.payload['title']), live: false, color: '#dc2626', category: 'rasso', url: '/rasso?id=' + encodeURIComponent(record.id) }] : [];
    }) : []),
    ...livePilots(records, positionClock, user?.id),
    ...(ownPosition ? [{ ...ownPosition, live: true, current: true, label: 'Ta position' }] : []),
    ...(showPlaces ? nearby : []).filter(place => category === 'all' || place.category === category).map(place => ({ ...place, live: false })),
  ];
  const routeMarkers = [
    ...(routeStart ? [{ lat: routeStart[0], lng: routeStart[1], label: 'Départ', category: 'other', color: '#15803d' }] : []),
    ...via.map((point, index) => {
      const [lat, lng] = (suggested && suggested.snappedStops[index - suggested.viaOffset]) ?? point;
      return { lat, lng, label: 'Passage ' + (index + 1), badge: String(index + 1), color: '#2563eb', onRemove: () => removePassage(index) };
    }),
    ...(!loop && routeEnd ? [{ lat: routeEnd[0], lng: routeEnd[1], label: 'Destination', category: 'rasso', color: '#dc2626' }] : []),
  ];
  const trailCandidates = useMemo(() => records.filter(record => record.kind === 'ride-track' && record.payload['visibility'] === 'public' && record.payload['communityTrail'] === true).map(record => ({
    label: 'Passage partagé par ' + String(record.payload['pilot'] || 'un pilote'), segments: readSegments(record.payload['segments']), dashed: true,
  })).filter(path => path.segments.length), [records]);
  const trailLat = Math.round(viewport.lat * 200) / 200;
  const trailLng = Math.round(viewport.lng * 200) / 200;
  const showTrails = locating && category === 'all' && viewport.zoom >= 15 && trailCandidates.length > 0;
  const [trailMap, setTrailMap] = useState<{ bounds: TrailBounds; ways: Point[][] }>();
  useEffect(() => {
    if (!showTrails) return;
    const controller = new AbortController();
    const bounds: TrailBounds = [trailLat - 0.014, trailLng - 0.022, trailLat + 0.014, trailLng + 0.022];
    const timer = window.setTimeout(() => {
      void loadMappedWays(bounds, controller.signal).then(ways => {
        if (ways && !controller.signal.aborted) setTrailMap({ bounds, ways });
      }).catch(() => {});
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [showTrails, trailLat, trailLng]);
  const sharedPaths = useMemo(() => showTrails && trailMap &&
    Math.abs((trailMap.bounds[0] + trailMap.bounds[2]) / 2 - trailLat) < 0.01 &&
    Math.abs((trailMap.bounds[1] + trailMap.bounds[3]) / 2 - trailLng) < 0.015
    ? connectCommunityTrails(unmappedTrails(trailCandidates, trailMap.ways, trailMap.bounds), trailMap.ways)
    : [], [showTrails, trailMap, trailCandidates, trailLat, trailLng]);
  const sharedRoutes = records.filter(record => record.kind === 'route');

  useEffect(() => {
    setSearching(false);
    setPlaceError(false);
    const key = [category, lat, lng, radius].join(':');
    const cached = nearbyCache.current.get(key);
    const valid = cached && cached.expires > Date.now();
    if (showPlaces && valid) setNearby(cached.places);
    if (!showPlaces || valid) return;
    const request = new AbortController();
    let active = true;
    let timeout = 0;
    const debounce = window.setTimeout(async () => {
      setSearching(true);
      timeout = window.setTimeout(() => request.abort(), 12000);
      try {
        const kinds = (Object.keys(osmTags) as (keyof typeof osmTags)[])
          .filter(kind => category === 'all' || category === kind);
        const queries = kinds.map(kind => `nwr["amenity"="${osmTags[kind]}"](around:${radius},${lat},${lng});out center 100;`);
        const data = '[out:json][timeout:8];' + queries.join('');
        const response = await fetch('https://ovp.dresel.systems/api/interpreter?' + new URLSearchParams({ data }), { signal: request.signal });
        if (!response.ok) throw new Error();
        const json = await response.json() as { remark?: string; elements?: { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: { amenity?: string; name?: string; brand?: string } }[] };
        if (json.remark) throw new Error();
        const places = (json.elements ?? []).flatMap(place => {
          const latitude = place.lat ?? place.center?.lat;
          const longitude = place.lon ?? place.center?.lon;
          const item = categories.find(entry => kinds.some(kind => kind === entry.id && osmTags[kind] === place.tags?.amenity));
          return !item || latitude === undefined || longitude === undefined ? [] : [{
            lat: latitude, lng: longitude, label: (place.tags?.name || place.tags?.brand || item.label) + ' · OpenStreetMap',
            color: item.color, category: item.id,
          }];
        });
        if (!active) return;
        if (nearbyCache.current.size >= 24) nearbyCache.current.clear();
        nearbyCache.current.set(key, { expires: Date.now() + 300000, places });
        setNearby(places);
      } catch {
        if (active) setPlaceError(true);
      } finally {
        window.clearTimeout(timeout);
        if (active) setSearching(false);
      }
    }, 850);
    return () => {
      active = false;
      window.clearTimeout(debounce);
      window.clearTimeout(timeout);
      request.abort();
    };
  }, [category, lat, lng, radius, showPlaces]);

  const savedRoutes = records.filter(record => record.kind === 'ride-track' && record.payload['planned'] === true
    && (user ? record.author_id === user.id : !record.author_id)).reverse();

  function removePassage(index: number) {
    if (routeBusy) return;
    setVia(current => current.filter((_, position) => position !== index));
    setSuggested(undefined);
    setRouteError('');
  }

  async function saveItinerary(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!suggested || savingRoute) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    if (!name) return;
    setSavingRoute(true);
    try {
      const visibility = form.get('visibility') === 'public' ? 'public' : 'private';
      await add('ride-track', { name, planned: true, visibility, segments: [suggested.points],
        distance: suggested.km * 1000, duration: suggested.seconds * 1000, directions: suggested.directions, maneuvers: suggested.maneuvers, surface: suggested.surface });
      setRouteOpen(false);
      setSavedOpen(true);
      toast.success('Itinéraire enregistré.');
    } catch { toast.error('L’itinéraire n’a pas pu être enregistré.'); }
    finally { setSavingRoute(false); }
  }

  const gpsStart: Point | undefined = devicePosition ? [devicePosition.lat, devicePosition.lng] : undefined;
  const preferredStart = routeStart ?? gpsStart;
  const calculationPoints = [
    ...(preferredStart ? [preferredStart] : []),
    ...via,
    ...(routeEnd ? [routeEnd] : []),
  ];

  async function calculateRoute(ordered = calculationPoints) {
    if (routeBusy) return;
    const [start, ...stops] = ordered;
    if (!start || !stops.length) {
      setRouteError('Pose une destination et choisis un départ, ou utilise ta position GPS.');
      return;
    }
    setRouteBusy(true);
    setRouteError('');
    setSuggested(undefined);
    try {
      const chunkSize = maxValhallaStops - 1;
      const combined: SuggestedRide = { points: [], km: 0, seconds: 0, directions: [], maneuvers: [], snappedStops: [] };
      let departure = start;
      for (let index = 0; index < stops.length; index += chunkSize) {
        const chunk = stops.slice(index, index + chunkSize);
        const request = {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ start: departure, end: chunk.at(-1), preference, via: chunk.slice(0, -1), strictEnd: index + chunkSize < stops.length, strictSurface: loop, includeSurface: loop }),
        };
        let response = await fetch('/api/moto-route', request);
        if (response.status === 429) {
          await new Promise(resolve => window.setTimeout(resolve, 1600));
          response = await fetch('/api/moto-route', request);
        }
        if (!response.ok) {
          const { error } = await response.json() as { error?: string };
          setRouteError(error === 'surface-mismatch' ? 'Le tracé proposé contient du non-goudronné. Essaie un autre départ ou le mode Mixte.'
            : error === 'surface-unverified' ? 'Le service ne confirme pas la surface de tout le tracé. Essaie une autre boucle ou le mode Mixte.'
            : error === 'disabled' ? 'Le calcul Valhalla est en attente d’activation.' : error === 'no-route'
            ? 'Aucun itinéraire moto trouvé sur une partie du trajet.' : error === 'unreachable-via'
              ? 'Valhalla ne trouve pas de liaison moto près des points ' + (index + 1) + ' à ' + (index + chunk.length) + '. Déplace ou retire un repère de cette partie.' : error === 'busy'
                ? 'Le service gratuit est occupé. Réessaie dans un instant.' : 'Le calcul est indisponible pour le moment.');
          return;
        }
        const part = await response.json() as SuggestedRide;
        const last = part.points.at(-1);
        if (!last) throw new Error('Route vide');
        const first = part.points[0];
        const duplicate = index > 0 && first?.[0] === departure[0] && first?.[1] === departure[1];
        const offset = combined.points.length - (duplicate ? 1 : 0);
        combined.maneuvers.push(...(part.maneuvers ?? []).map(step => ({ ...step, index: step.index + offset })));
        combined.points.push(...(duplicate ? part.points.slice(1) : part.points));
        combined.km += part.km;
        combined.seconds += part.seconds;
        if (part.surface && (index === 0 || combined.surface)) {
          const previous = combined.surface ?? { paved: 0, trails: 0, unknown: 0 };
          combined.surface = { paved: previous.paved + part.surface.paved, trails: previous.trails + part.surface.trails, unknown: previous.unknown + part.surface.unknown };
        } else delete combined.surface;
        combined.directions.push(...part.directions);
        combined.snappedStops.push(...(part.snappedStops ?? []));
        departure = last;
        if (index + chunkSize < stops.length) await new Promise(resolve => window.setTimeout(resolve, 1250));
      }
      if (loop) {
        if (!matchesLoopSurface(combined.surface, preference)) {
          setRouteError('Ce tracé ne respecte pas le terrain choisi. Modifie tes passages ou relance une boucle automatique.');
          return;
        }
        const ranked = rankLoop(combined, repeatedDistance(combined.points), { km: Number(loopKm) || undefined,
          minutes: Number(loopMinutes) || undefined, favorTrails: preference === 'trails', sameAsLast: false, allowRepeated: preference === 'trails' });
        if (!ranked) { setRouteError('Ces points forment surtout un aller-retour. Déplace ou retire un passage pour fermer la boucle.'); return; }
        setSuggested({ ...combined, viaOffset: 0, repeatedKm: ranked.repeatedKm, targetExceeded: ranked.targetExceeded });
      } else setSuggested({ ...combined, viaOffset: preferredStart ? 0 : 1 });
    } catch { setRouteError('Le calcul est indisponible pour le moment.'); }
    finally { setRouteBusy(false); }
  }

  async function proposeLoop() {
    if (routeBusy) return;
    const start = preferredStart;
    if (!start) { setRouteError('Choisis un départ ou utilise ta position GPS.'); return; }
    const bearings: Record<string, number> = { nord: 0, est: 90, sud: 180, ouest: 270 };
    const minutes = Number(loopMinutes) || undefined;
    const km = Number(loopKm) || undefined;
    if ((loopKm && (!km || km < 3 || km > 200)) || (loopMinutes && (!minutes || minutes < 10 || minutes > 360))) {
      setRouteError('Choisis une distance de 3 à 200 km ou une durée de 10 à 360 minutes.');
      return;
    }
    const targetKm = km ?? (minutes ? minutes / 60 * (preference === 'trails' ? 24 : 38) : 30);
    const radiusKm = targetKm / 4.8;
    const heading = bearings[loopDirection] ?? Math.random() * 360;
    const pointAt = (delta: number, scale: number): Point => {
      const angle = (heading + delta) * Math.PI / 180;
      const longitudeScale = Math.max(0.1, Math.cos(start[0] * Math.PI / 180));
      return [start[0] + Math.cos(angle) * radiusKm * scale / 111, start[1] + Math.sin(angle) * radiusKm * scale / (111 * longitudeScale)];
    };
    if (via.length) {
      await calculateRoute([start, ...via, start]);
      return;
    }
    setRouteBusy(true);
    setRouteError('');
    setSuggested(undefined);
    setLoopAlternative(undefined);
    let best: LoopCandidate | undefined;
    let alternative: LoopCandidate | undefined;
    let surfaceUnavailable = false;
    let terrainRejected = false;
    try {
      let anchors: TrailAnchor[] = [];
      let networkLoops: Point[][] = [];
      if (preference !== 'road') {
        const network = await fetch('/api/moto-route', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(18000),
          body: JSON.stringify({ start, networkLoopKm: targetKm, preference, bearing: bearings[loopDirection] }),
        }).catch(() => undefined);
        if (network?.ok) networkLoops = (await network.json() as Point[][]).filter(points => points.length >= 3 && points.length <= maxValhallaStops - 2).slice(0, 4);
      }
      async function fetchAnchors() {
        const response = await fetch('/api/moto-route', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
          body: JSON.stringify({ start, trailAnchorsRadius: radiusKm * 2200 }),
        }).catch(() => undefined);
        if (response?.ok) anchors = await response.json() as TrailAnchor[];
      }
      const graphAttempts = networkLoops.length;
      const loopAttempts = graphAttempts + (graphAttempts ? 3 : 5);
      const maxAttempts = loopAttempts + (preference === 'trails' ? 3 : 0);
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (best && (attempt === graphAttempts || attempt >= loopAttempts)) break;
        if (attempt === graphAttempts && preference !== 'road') await fetchAnchors();
        const center = loopDirection === 'auto' ? attempt * 92 + Math.random() * 32 : (Math.random() - 0.5) * 80;
        const spread = 32 + Math.random() * 36;
        const scale = (0.92 + Math.random() * 0.16) * [1, 1.28, 0.8, 1.48, 0.95, 1.14, 0.65][attempt % 7]!;
        const targets: [Point, Point] = [pointAt(center - spread, scale), pointAt(center + spread, scale)];
        const passages = trailLoopPassages(start, targets, anchors, Math.floor(attempt / 2));
        const allowTrailReturn = attempt >= loopAttempts;
        const anchoredVia = networkLoops[attempt] ?? (allowTrailReturn ? trailReturnPassages(start, anchors, targetKm, attempt - loopAttempts) : passages && (attempt % 4 < 2 ? passages
          : attempt % 4 === 2 ? passages.slice(0, 2) : passages.slice(2)));
        if (allowTrailReturn && !anchoredVia) break;
        const via = anchoredVia ?? targets;
        const request = {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ start, end: start, via, preference, automaticLoop: true, strictSurface: true, includeSurface: true, useTrailAnchors: Boolean(anchoredVia), allowTrailReturn }),
        };
        let response = await fetch('/api/moto-route', request);
        if (response.status === 429) {
          await new Promise(resolve => window.setTimeout(resolve, 1500));
          response = await fetch('/api/moto-route', request);
        }
        if (!response.ok) {
          const error = await response.json() as { error?: string };
          if (error.error === 'surface-unverified') surfaceUnavailable = true;
          continue;
        }
        const route = await response.json() as SuggestedRide;
        if (route.km <= 0 || route.points.length < 4 || metersBetween(route.points[0]!, route.points.at(-1)!) > 60) continue;
        if (allowTrailReturn && route.km < Math.min(3, targetKm / 3)) continue;
        if (!matchesLoopSurface(route.surface, preference)) {
          if (route.surface) terrainRejected = true;
          else surfaceUnavailable = true;
          continue;
        }
        const repeat = repeatedDistance(route.points);
        const signature = JSON.stringify(route.points.filter((_, index) => index % 8 === 0));
        const ranked = rankLoop(route, repeat, { km, minutes, favorTrails: preference === 'trails', sameAsLast: signature === lastLoop.current, allowRepeated: preference === 'trails' });
        if (ranked) {
          const balance = preference === 'mixed' ? Math.abs(route.surface!.trails / route.km - 0.5) * 2 : 0;
          const distanceError = km ? Math.abs(route.km - km) / km : 0;
          const score = ranked.score + balance + distanceError * 2;
          const candidate = { route, signature, ...ranked, score };
          if (isSuggestedLoop(route, repeat, km, minutes)) {
            if (!best || score < best.score) best = candidate;
          } else if (!alternative || score < alternative.score) alternative = candidate;
        }
      }
      if (best) {
        lastLoop.current = best.signature;
        setSuggested({ ...best.route, viaOffset: 0, repeatedKm: best.repeatedKm, targetExceeded: best.targetExceeded });
      }
      else if (alternative) setLoopAlternative(alternative);
      else if (terrainRejected) setRouteError(preference === 'mixed'
        ? 'Aucune boucle entre 40 et 60 % de chemins trouvée dans les propositions. Essaie une autre direction ou un départ près de chemins.'
        : 'Aucune boucle à plus de 50 % de chemins trouvée dans les propositions. Essaie une autre direction ou un départ près de chemins.');
      else setRouteError(surfaceUnavailable ? 'Les revêtements des boucles proposées n’ont pas pu être vérifiés.'
        : 'Aucune boucle trouvée dans les propositions. Essaie une autre direction ou déplace le départ.');
    } catch {
      if (best) {
        lastLoop.current = best.signature;
        setSuggested({ ...best.route, viaOffset: 0, repeatedKm: best.repeatedKm, targetExceeded: best.targetExceeded });
      }
      else if (alternative) setLoopAlternative(alternative);
      else setRouteError('Le calcul est indisponible pour le moment.');
    } finally { setRouteBusy(false); }
  }

  async function savePin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pin || saving) return;
    const form = new FormData(event.currentTarget);
    const label = String(form.get('label') ?? '').trim();
    const selected = categories.find(item => item.id === form.get('category'))?.id ?? 'other';
    const badge = String(form.get('badge') ?? '');
    const file = form.get('photo');
    if (!label) return;
    setSaving(true);
    try {
      const photo = file instanceof File && file.size ? await upload(await resizePhoto(file, 1200), 'jpg', 'markers') : undefined;
      await add('marker', { lat: pin[0], lng: pin[1], label, category: selected, badge: Object.hasOwn(pinBadges, badge) ? badge : undefined, photo });
      setCategory(selected);
      setPin(undefined);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Impossible d’ajouter le repère.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <CrewShell tab="Plan">
      <div className="map-view-tabs" aria-label="Vues du plan">
        <Button size="sm" variant={locating ? 'default' : 'outline'} aria-pressed={locating} onClick={() => { setView('locate'); setMode(undefined); }}><LocateFixed /> Localiser</Button>
        <Button size="sm" variant={!locating ? 'default' : 'outline'} aria-pressed={!locating} onClick={() => { setView('route'); setMode(undefined); }}><Signpost /> Itinéraire</Button>
      </div>
      <section className="map-screen" aria-label="Carte des sorties">
        <ClientOnly fallback={<div className="map-canvas bg-secondary grid place-items-center">Chargement de la carte…</div>}>
          <Suspense fallback={<div className="map-canvas bg-secondary" />}>
            <MapView points={locating ? (category === 'location' && !mode ? noPoints : points) : (suggested?.points ?? noPoints)} markers={locating ? markers : [...markers.filter(marker => marker.live), ...routeMarkers]} paths={locating ? [...sharedPaths, ...circuitRecords.map(record => ({ label: String(record.payload['name'] ?? 'Boucle'), url: '/parcours/' + encodeURIComponent(record.id), segments: readSegments(record.payload['segments']) }))] : []} focus={focus} initialPosition={devicePosition} onCenter={(lat, lng, zoom) => setViewport({ lat, lng, zoom })} onPoint={(lat, lng) => {
              if (mode === 'draw') setPoints(current => [...current, [lat, lng]]);
              if (mode === 'mark') { setPin([lat, lng]); setMode(undefined); }
              if (mode === 'route-start' || mode === 'route-end' || mode === 'route-via') {
                if (mode === 'route-start') setRouteStart([lat, lng]);
                else if (mode === 'route-end') setRouteEnd([lat, lng]);
                else setVia(current => [...current, [lat, lng]]);
                const keepAdding = mode === 'route-via';
                if (!keepAdding) setMode(undefined);
                setSuggested(undefined);
                setRouteError('');
                if (mode !== 'route-via') setRouteOpen(true);
              }
            }} />
          </Suspense>
        </ClientOnly>
        {locating ? <div className="map-categories">
          <select aria-label="Catégorie de lieux" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="all">Tous les lieux</option>
            <option value="location">Localisation seulement</option>
            <option value="circuits">Boucles chronométrées</option>
            {categories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          {hasPlaces && (!showPlaces || searching || placeError) && <span role="status" className="map-place-status">
            {!showPlaces ? 'Zoome pour afficher les lieux OpenStreetMap.' : placeError ? 'Lieux OpenStreetMap indisponibles.' : 'Chargement des lieux…'}
          </span>}
        </div> : <div className="map-categories">
          <Button size="sm" variant="secondary" onClick={() => { setMode(undefined); setRouteOpen(true); }}><Signpost />{suggested ? 'Détails de l’itinéraire' : 'Préparer un itinéraire'}</Button>
        </div>}
        <div className="map-tools" aria-label="Outils de la carte">
          {locating && user && !sharing && <div className="map-share-tip" role="status">
            <span>Partage ta position pour que tes amis puissent te rejoindre.</span>
            <ArrowRight size={18} aria-hidden="true" />
          </div>}
          {locating && user && <Button size="icon" aria-pressed={sharing} variant={sharing ? 'default' : 'secondary'} aria-label={sharing ? 'Arrêter le partage de position' : 'Partager ma position'} title={sharing ? 'Arrêter le partage' : 'Partager ma position'} onClick={() => {
            if (!navigator.geolocation) { toast.error('Position indisponible.'); return; }
            setSharing(!sharing);
          }}><Navigation /></Button>}
          <Button size="icon" variant="secondary" title="Voir les positions" aria-label="Voir les positions" disabled={!markers.some(marker => marker.live)} onClick={() => setFocus(value => value + 1)}><LocateFixed /></Button>
          <Button size="icon" variant={aerial ? 'default' : 'secondary'} title={aerial ? 'Vue plan' : 'Vue satellite'} aria-label={aerial ? 'Afficher le plan' : 'Afficher la vue satellite'} aria-pressed={aerial} onClick={() => setAerial(!aerial)}><Layers /></Button>
          {!locating && <>
            <Button size="icon" variant={mode === 'route-via' ? 'default' : 'secondary'} aria-pressed={mode === 'route-via'}
              title="Ajouter des points de passage" aria-label="Ajouter des points de passage" disabled={routeBusy}
              onClick={() => setMode(mode === 'route-via' ? undefined : 'route-via')}><MapPin /></Button>
            <Button size="icon" variant="secondary" title="Itinéraires enregistrés" aria-label="Itinéraires enregistrés" onClick={() => { setMode(undefined); setSavedOpen(true); }}><Route /></Button>
            {via.length > 0 && <Button size="icon" variant="secondary" title="Retirer le dernier point" aria-label="Retirer le dernier point"
              disabled={routeBusy} onClick={() => removePassage(via.length - 1)}><Undo2 /></Button>}
          </>}
          {locating && <>
          <Button size="icon" variant="secondary" title="Importer GPX" asChild><label className="cursor-pointer">
            <Upload /><span className="sr-only">Importer GPX</span>
            <input className="sr-only" type="file" accept=".gpx" onChange={async event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file) return;
              try { setPoints(readGpx(await file.text())); setMode(undefined); }
              catch (error) { toast.error(String(error)); }
            }} />
          </label></Button>
          <Button size="icon" aria-pressed={mode === 'draw'} variant={mode === 'draw' ? 'default' : 'secondary'} title="Tracer" aria-label="Tracer" onClick={() => setMode(mode === 'draw' ? undefined : 'draw')}><Route /></Button>
          <Button size="icon" aria-pressed={mode === 'mark'} variant={mode === 'mark' ? 'default' : 'secondary'} title="Ajouter un repère" aria-label="Ajouter un repère" onClick={() => setMode(mode === 'mark' ? undefined : 'mark')}><MapPin /></Button>
          {points.length > 1 && <Button size="icon" variant="secondary" title="Partager le parcours" aria-label="Partager le parcours" onClick={() => void add('route', { points, name: 'Parcours du groupe' })
            .then(() => toast.success('Parcours partagé.')).catch(() => toast.error('Le parcours n’a pas été partagé.'))}><Share2 /></Button>}
          </>}
        </div>
        {!locating && (routeEnd || via.length > 0 || mode === 'route-via') && <div className="map-categories map-route-actions">
          <span className="map-place-status">{via.length} point(s) de passage</span>
          <Button size="sm" disabled={routeBusy} onClick={() => { setMode(undefined); if (loop) void proposeLoop(); else void calculateRoute(); }}>{routeBusy ? 'Calcul…' : loop ? 'Proposer une boucle' : 'Calculer'}</Button>
          {suggested && <span className="map-place-status">{suggested.km.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km · {Math.max(1, Math.round(suggested.seconds / 60))} min</span>}
        </div>}
        {!locating && routeError && !routeOpen && <p className="map-status" role="alert">{routeError}</p>}
        {(mode || locating && (sharing || sharedRoutes.length > 0 && category !== 'location')) && <div className="map-status">
          {locating && sharing && <p role="status">{locationStatus === 'live' ? 'Position partagée avec les membres connectés.'
            : locationStatus === 'denied' ? 'Autorise la localisation pour MYbike dans les réglages du navigateur.'
            : locationStatus === 'unavailable' ? 'Localisation indisponible sur cet appareil.'
            : locationStatus === 'retrying' ? 'Partage temporairement indisponible. Nouvelle tentative automatique.'
            : 'Partage activé · recherche de ta position GPS…'}</p>}
          {mode && <p>{mode === 'draw' ? 'Touche la carte pour tracer ton parcours.' : mode === 'route-start' ? 'Touche la carte pour choisir le départ.' : mode === 'route-end' ? 'Touche la carte pour choisir la destination.' : mode === 'route-via' ? 'Touche les chemins pour poser tes points. Appuie à nouveau sur la punaise pour terminer.' : 'Touche la carte pour placer le repère.'}</p>}
          {locating && category !== 'location' && sharedRoutes.length > 0 && <select aria-label="Parcours partagés" value="" onChange={event => {
            const record = sharedRoutes.find(item => item.id === event.target.value);
            if (record) setPoints(record.payload['points'] as Point[]);
          }}>
            <option value="" disabled>Parcours partagés</option>
            {sharedRoutes.map((record, index) => <option key={record.id} value={record.id}>{String(record.payload['name'])} · {index + 1}</option>)}
          </select>}
        </div>}
      </section>
      <Dialog open={routeOpen} onOpenChange={setRouteOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>{loop ? 'Boucle automatique' : 'Itinéraire moto'}</DialogTitle>
          <DialogDescription>{loop ? 'Pars de ta position ou choisis un départ sur la carte. L’arrivée se fait au même endroit.' : 'Choisis une destination sur la carte. Le calcul envoie les points au serveur de démo Valhalla.'}</DialogDescription>
          <div className="grid gap-2 text-sm">
            <Button variant="outline" disabled={routeBusy} onClick={() => { setMode('route-start'); setRouteOpen(false); }}>
              {routeStart ? 'Modifier le départ' : devicePosition ? 'Départ depuis ta position · modifier' : 'Choisir le départ'}
            </Button>
            {routeStart && devicePosition && <Button variant="ghost" size="sm" disabled={routeBusy} onClick={() => { setRouteStart(undefined); setSuggested(undefined); }}>Partir de ma position</Button>}
            {!loop && <Button variant="outline" disabled={routeBusy} onClick={() => { setMode('route-end'); setRouteOpen(false); }}>
              {routeEnd ? (destinationCircuit ? 'Départ de ' + String(destinationCircuit.payload['name'] ?? 'la boucle') + ' · modifier' : 'Modifier la destination') : 'Choisir la destination sur la carte'}
            </Button>}
            {via.length > 0 && <ol className="grid gap-1" aria-label="Points de passage">
              {via.map(([lat, lng], index) => <li key={index} className="flex items-center justify-between gap-2">
                <span>{index + 1}. {lat.toFixed(5)}, {lng.toFixed(5)}</span>
                <Button variant="ghost" size="sm" disabled={routeBusy} onClick={() => {
                  setVia(current => current.filter((_, position) => position !== index));
                  setSuggested(undefined);
                  setRouteError('');
                }} aria-label={'Retirer le point de passage ' + (index + 1)}>Retirer</Button>
              </li>)}
            </ol>}
            <label className="grid gap-1">Type de trajet
              <select value={preference} disabled={routeBusy} onChange={event => { setPreference(event.target.value as RoutePreference); setSuggested(undefined); }}>
                <option value="road">{loop ? 'Route goudronnée uniquement' : 'Route privilégiée'}</option>
                <option value="mixed">{loop ? 'Mixte · environ moitié chemins' : 'Mixte'}</option>
                <option value="trails">{loop ? 'Chemins · plus de 50 %' : 'Chemins privilégiés'}</option>
              </select>
            </label>
            {loop && <div className="grid gap-2 rounded-lg border border-border p-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1">Distance (km)<input type="number" inputMode="numeric" min={3} max={200} value={loopKm} placeholder="Facultatif" onChange={event => setLoopKm(event.target.value)} /></label>
                <label className="grid gap-1">Durée (min)<input type="number" inputMode="numeric" min={10} max={360} value={loopMinutes} placeholder="Facultatif" onChange={event => setLoopMinutes(event.target.value)} /></label>
              </div>
              <label className="grid gap-1">Direction de la boucle<select value={loopDirection} onChange={event => setLoopDirection(event.target.value)}><option value="auto">Aléatoire</option><option value="nord">Nord</option><option value="est">Est</option><option value="sud">Sud</option><option value="ouest">Ouest</option></select></label>
              <p className="text-xs text-muted-foreground">Distance et durée indicatives pour toute la sortie, retour compris. En mode Chemins, la sortie peut être plus courte et repasser sur un chemin.</p>
              <Button disabled={routeBusy} onClick={proposeLoop}>{routeBusy ? 'Calcul…' : 'Proposer une boucle'}</Button>
            </div>}
            {!loop && <Button disabled={routeBusy} onClick={() => void calculateRoute()}>{routeBusy ? 'Calcul…' : 'Calculer'}</Button>}
            {routeError && <p role="alert">{routeError}</p>}
            {loopAlternative && !suggested && <div className="grid gap-2 rounded-lg border p-3">
              <p>Aucune boucle proche de tes critères n’a été trouvée. Une autre sortie respecte le terrain demandé.</p>
              <p className="text-xs text-muted-foreground">
                {loopAlternative.route.km.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km · {Math.max(1, Math.round(loopAlternative.route.seconds / 60))} min
                {loopAlternative.repeatedKm > loopAlternative.route.km * 0.2 ? ' · passage répété sur une partie du trajet' : ''}
              </p>
              <Button variant="outline" onClick={() => {
                setSuggested({ ...loopAlternative.route, viaOffset: 0, repeatedKm: loopAlternative.repeatedKm, targetExceeded: loopAlternative.targetExceeded });
              }}>Voir cette autre sortie</Button>
            </div>}
            {suggested && <>
              <p className="font-semibold">{suggested.km.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km · {Math.max(1, Math.round(suggested.seconds / 60))} min</p>
              {loop && (suggested.surface ? <SurfaceBar surface={suggested.surface} /> : <p className="text-xs text-muted-foreground">La répartition des revêtements est indisponible pour cette boucle.</p>)}
              {loop && (suggested.repeatedKm ?? 0) > 0.025 && <p className="text-xs text-muted-foreground">
                {Math.round(suggested.repeatedKm! * 1000).toLocaleString('fr-FR')} m de voie empruntée plusieurs fois.
              </p>}
              {loop && suggested.targetExceeded && <p className="text-xs text-muted-foreground">Cette proposition dépasse la distance ou la durée demandée.</p>}
              <Button variant="outline" onClick={() => setRouteOpen(false)}>Voir sur la carte</Button>
              <form className="grid gap-2 rounded-lg border border-border p-3" onSubmit={saveItinerary}>
                <label className="grid gap-1">Nom du trajet<input name="name" maxLength={80} required placeholder="Sortie du samedi" /></label>
                <label className="grid gap-1">Visibilité<select name="visibility"><option value="private">Privé · sur cet appareil</option><option value="public">Public sur MYbike</option></select></label>
                <Button disabled={savingRoute}>{savingRoute ? 'Enregistrement…' : 'Enregistrer pour plus tard'}</Button>
              </form>
              <ol className="grid list-decimal gap-1 pl-5">{suggested.directions.map((step, index) => <li key={index}>{step}</li>)}</ol>
            </>}
            <p className="text-xs text-muted-foreground">En mode Chemins privilégiés, Valhalla peut choisir la route. La punaise permet de choisir tes passages. Le calcul ajuste les repères sur les voies accessibles à moto à proximité.</p>
            <p className="text-xs text-muted-foreground">Calcul Valhalla · FOSSGIS · <a className="underline" href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></p>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={savedOpen} onOpenChange={setSavedOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>Itinéraires enregistrés</DialogTitle>
          <DialogDescription>Choisis un trajet pour suivre sa trace avec le GPS.</DialogDescription>
          {savedRoutes.length ? <ul className="grid gap-3">{savedRoutes.map(ride => <li key={ride.id} className="grid gap-2 rounded-lg border border-border p-3">
            <strong>{String(ride.payload['name'] ?? 'Itinéraire')}</strong>
            <span className="text-sm text-muted-foreground">{ride.payload['visibility'] === 'private' ? 'Privé · sur cet appareil' : 'Public sur MYbike'}</span>
            <Button asChild size="sm"><Link to="/parcours/$rideId" params={{ rideId: ride.id }} search={{ start: true }}>Lancer l’itinéraire</Link></Button>
          </li>)}</ul> : <p>Aucun trajet enregistré.</p>}
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(pin)} onOpenChange={open => { if (!open) setPin(undefined); }}>
        <DialogContent>
          <DialogTitle>Ajouter un repère</DialogTitle>
          <DialogDescription>Publie un lieu sur la carte de la communauté MYbike.</DialogDescription>
          <form className="grid gap-3" onSubmit={savePin}>
            <input name="label" placeholder="Ex. Rendez-vous au parking" aria-label="Nom du repère" maxLength={80} required />
            <label className="grid gap-1">Catégorie<select name="category" defaultValue={categories.find(item => item.id === category)?.id ?? 'other'}>
              {categories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select></label>
            <label className="grid gap-1">Icône<select name="badge"><option value="">Selon la catégorie</option><option value="camera">📷 Photo</option><option value="view">🏞️ Paysage</option><option value="stop">☕ Pause</option><option value="meeting">⚑ Rendez-vous</option></select></label>
            <label className="grid gap-1">Photo du lieu<input type="file" name="photo" accept="image/*,.heic,.heif" /></label>
            <Button disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer le repère'}</Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(deletePin)} onOpenChange={open => { if (!open && !saving) setDeletePin(undefined); }}>
        <DialogContent>
          <DialogTitle>Supprimer le repère</DialogTitle>
          <DialogDescription>Retirer « {deletePin?.label} » de la carte MYbike ?</DialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={saving} onClick={() => setDeletePin(undefined)}>Annuler</Button>
            <Button variant="destructive" disabled={saving} onClick={async () => {
              if (!deletePin || saving) return;
              setSaving(true);
              try { await remove(deletePin.id); setDeletePin(undefined); }
              catch { toast.error('Impossible de supprimer le repère.'); }
              finally { setSaving(false); }
            }}>Supprimer</Button>
          </div>
        </DialogContent>
      </Dialog>
    </CrewShell>
  );
}
