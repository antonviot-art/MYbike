import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ClientOnly, Link } from '@tanstack/react-router';
import { Bookmark, Circle, Flag, Gauge, ImagePlus, MapPin, Maximize, Route, Share2, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PocketScreen } from './pocket-screen';
import { closeCircuitTrace } from './circuit-trace';
import { formatG, readAccelerationStats, type AccelerationStats } from './ride-telemetry';
import { useCrew } from './context';
import { CrewShell } from './shell';
import { kilometers, metersBetween, readSegments, trackDistance, type TrackPoint, type TrackStop } from './tracks';
import { CircuitRecorder, LapResults } from './circuit-recorder';
import { GpxImport } from './gpx-import';
import { useTrackRecorder } from './use-track-recorder';
import { useInitialPosition, type InitialPosition } from './use-initial-position';
import { socialCall } from './social';
import { livePilots } from './live-location';
import type { CrewRecord } from './data';

const MapView = lazy(() => import('./map-view'));
const ignoreMapClick = () => {};
const noPoints: TrackPoint[] = [];
type Position = { point: TrackPoint; accuracy: number };
type DashboardLayout = 'map' | 'balanced' | 'speed';
const difficultyLevels = ['Facile', 'Modéré', 'Difficile', 'Très difficile', 'Expert'] as const;

function readDifficulty(value: unknown) {
  return difficultyLevels.find((_, index) => String(index + 1) === String(value));
}

function rideDifficulty(ride: CrewRecord, records: CrewRecord[]) {
  for (let index = records.length - 1; index >= 0; index--) {
    const item = records[index];
    if (item?.kind === 'ride-difficulty' && item.author_id === ride.author_id && item.payload['rideId'] === ride.id) {
      return item.payload['level'];
    }
  }
  return ride.payload['difficulty'];
}

export function DifficultyBadge({ ride }: { ride: CrewRecord }) {
  const { records } = useCrew();
  const value = rideDifficulty(ride, records);
  const label = readDifficulty(value);
  return <span className="inline-flex rounded-full bg-secondary px-2.5 py-1 text-xs font-medium">
    {label ? String(value) + '/5 · ' + label : 'Difficulté non renseignée'}
  </span>;
}

function DifficultyOptions({ placeholder }: { placeholder: string }) {
  return <><option value="">{placeholder}</option>
    {difficultyLevels.map((label, index) => <option key={label} value={index + 1}>{index + 1}/5 · {label}</option>)}
  </>;
}

const terrains = ['Route', 'Cross', 'Enduro'] as const;
const dashboardLayoutKey = 'mybike:dashboard-layout';
const formatSpeed = (kmh: number) => Number.isFinite(kmh) && kmh >= 0 ? kmh.toFixed(1).replace('.', ',') + ' km/h' : '—';

export function RideStats({ distance, duration, motion, maxSpeed, accelerationStats }: {
  distance: number; duration: number; motion?: { meters: number; milliseconds: number } | undefined;
  maxSpeed?: number | undefined;
  accelerationStats?: AccelerationStats | undefined;
}) {
  const formatDuration = (ms: number) => Math.floor(ms / 60000) + ' min ' + Math.floor(ms / 1000) % 60 + ' s';
  return <dl className="weather-details">
    <div><dt>Distance</dt><dd>{kilometers(distance)}</dd></div>
    <div><dt>Durée totale</dt><dd>{formatDuration(duration)}</dd></div>
    <div><dt>Temps en mouvement</dt><dd>{motion && motion.milliseconds > 0 ? formatDuration(motion.milliseconds) : '—'}</dd></div>
    <div><dt>Vitesse max GPS</dt><dd>{maxSpeed === undefined ? 'Non enregistrée' : formatSpeed(maxSpeed)}</dd></div>
    <div><dt>Moyenne en mouvement</dt><dd>{formatSpeed(motion ? motion.meters * 3600 / motion.milliseconds : NaN)}</dd></div>
    <div><dt>Moyenne sur la sortie</dt><dd>{formatSpeed(distance * 3600 / duration)}</dd></div>
    {accelerationStats && <>
      <div><dt>Accélération moyenne estimée</dt><dd>{formatG(accelerationStats.weightedSum / accelerationStats.milliseconds)}</dd></div>
      <div><dt>Pic d’accélération estimé</dt><dd>{formatG(accelerationStats.max)}</dd></div>
    </>}
  </dl>;
}

function recordedMaxSpeed(payload: CrewRecord['payload']) {
  const speed = payload['maxSpeed'];
  return typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 ? speed : undefined;
}

export function RecordedRideStats({ payload }: { payload: CrewRecord['payload'] }) {
  const distance = Number(payload['distance']) || 0;
  const duration = Number(payload['duration']) || 0;
  if (payload['planned'] === true) return <p>{kilometers(distance)} · {Math.round(duration / 60000)} min estimées</p>;
  const motion = payload['motion'] as { milliseconds?: unknown; meters?: unknown } | undefined;
  const milliseconds = Number(motion?.milliseconds);
  const meters = Number(motion?.meters);
  return <RideStats distance={distance} duration={duration} maxSpeed={recordedMaxSpeed(payload)}
    motion={milliseconds > 0 && Number.isFinite(milliseconds) && Number.isFinite(meters) ? { milliseconds, meters } : undefined}
    accelerationStats={readAccelerationStats(payload['accelerationStats'])} />;
}

export function TrackMap({ segments, position, stops = [], follow = false, pilots = [], focusPilots = false, photoMarkers = [], comparison, initialPosition, onPoint = ignoreMapClick }: {
  segments: TrackPoint[][]; position?: Position | undefined; stops?: TrackStop[]; follow?: boolean; pilots?: ReturnType<typeof livePilots>; focusPilots?: boolean;
  comparison?: TrackPoint[] | undefined;
  initialPosition?: InitialPosition | undefined;
  onPoint?: (lat: number, lng: number) => void;
  photoMarkers?: { lat: number; lng: number; label: string; category: string; url?: string; photo?: string }[];
}) {
  const ownPosition = position ? { lat: position.point[0], lng: position.point[1], accuracy: position.accuracy } : initialPosition;
  const markers = [
    ...photoMarkers,
    ...stops.map(stop => ({ lat: stop.point[0], lng: stop.point[1], label: stop.label })),
    ...pilots.map(pilot => ({ ...pilot, showName: true })),
    ...(ownPosition ? [{ ...ownPosition, label: 'Ta position GPS', current: true, live: true }] : []),
  ];
  return <ClientOnly fallback={<div className="track-map map-canvas bg-secondary grid place-items-center">Chargement de la carte…</div>}>
    <Suspense fallback={<div className="track-map map-canvas bg-secondary" />}>
      <div className="track-map"><MapView points={noPoints} segments={segments} markers={markers} paths={comparison ? [{ segments: [comparison], label: 'Tour comparé' }] : []} follow={follow} initialPosition={initialPosition}
        focus={position ? 1 : focusPilots && pilots.length ? 2 : 0} focusGroup={focusPilots} onPoint={onPoint} /></div>
    </Suspense>
  </ClientOnly>;
}

export function TrackList({ records, authors = false }: { records: CrewRecord[]; authors?: boolean }) {
  if (!records.length) return <p className="text-muted-foreground">Aucun parcours partagé pour le moment.</p>;
  return <div className="grid gap-3">{records.map(record => <TrackCard key={record.id} record={record} authors={authors} />)}</div>;
}

export function RideFavorite({ rideId }: { rideId: string }) {
  const { favoriteRides, toggleRideFavorite } = useCrew();
  const saved = favoriteRides.includes(rideId);
  return <Button type="button" variant="outline" size="sm" aria-pressed={saved} onClick={() => toggleRideFavorite(rideId)}>
    <Bookmark className={saved ? 'fill-current text-primary' : ''} />{saved ? 'Retirer des favoris' : 'Ajouter aux favoris'}
  </Button>;
}

function TrackCard({ record, authors }: { record: CrewRecord; authors: boolean }) {
  const { user, update, refresh, remove, records, add } = useCrew();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'edit' | 'delete'>();
  const [busy, setBusy] = useState(false);
  const detail = useRef<HTMLDetailsElement>(null);
  const segments = useMemo(() => readSegments(record.payload['segments']), [record.payload]);
  const { payload, author_id: author } = record;
  const title = String(payload['name'] ?? 'Parcours');
  const maxSpeed = recordedMaxSpeed(payload);
  const description = String(payload['description'] ?? '');
  const difficulty = rideDifficulty(record, records);
  const editable = !user || user.id === author;
  const anchor = 'parcours-' + record.id;

  useEffect(() => {
    if (window.location.hash !== '#' + anchor || !detail.current) return;
    detail.current.open = true;
    setOpen(true);
    detail.current.scrollIntoView();
  }, [anchor]);

  async function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    const next = String(form.get('description') ?? '').trim();
    const submittedDifficulty = form.get('difficulty');
    const level = readDifficulty(submittedDifficulty) ? Number(submittedDifficulty) : null;
    if (!name) return;
    setBusy(true);
    try {
      if (user && payload['visibility'] !== 'private') {
        if (name !== title || next !== description) {
          await socialCall('mybike_ride_edit', { ride_id: record.id, ride_name: name, ride_description: next });
          await refresh();
        }
        if (level !== (readDifficulty(difficulty) ? Number(difficulty) : null)) {
          await add('ride-difficulty', { rideId: record.id, level });
        }
      } else await update(record.id, { ...payload, name, description: next, difficulty: level });
      setMode(undefined);
      toast.success('Parcours modifié.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Impossible de modifier le parcours.');
    } finally { setBusy(false); }
  }

  async function deleteRide() {
    if (!editable || busy) return;
    setBusy(true);
    try { await remove(record.id); toast.success('Parcours supprimé.'); }
    catch { toast.error('Impossible de supprimer le parcours.'); }
    finally { setBusy(false); }
  }

  async function share() {
    if (!author) return;
    const url = new URL('/parcours/' + encodeURIComponent(record.id), window.location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); toast.success('Lien du parcours copié.'); }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) toast.error('Le lien n’a pas pu être partagé.');
    }
  }

  return <article className="ride-record" id={anchor}>
    <details ref={detail} className="[overflow-anchor:none]" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold"><Route className="mr-2 inline text-primary" size={18} />{title}</summary>
      {open && <div className="mt-3 grid gap-3"><RecordedRideStats payload={payload} /><TrackMap segments={segments} /></div>}
    </details>
    <p className="mt-2 text-sm text-muted-foreground">{kilometers(Number(payload['distance']) || 0)} · {Math.round((Number(payload['duration']) || 0) / 60000)} min
      {authors && author && <> · <Link className="underline" to="/pilotes/$pilotId" params={{ pilotId: author }}>{String(payload['pilot'] ?? 'Pilote')}</Link></>}
    </p>
    {payload['planned'] !== true && maxSpeed !== undefined && <p className="mt-1 text-sm font-medium">Vitesse max GPS · {formatSpeed(maxSpeed)}</p>}
    <div className="mt-2"><DifficultyBadge ride={record} /></div>
    <LapResults value={payload['laps']} />
    {description && <p className="mt-2 whitespace-pre-wrap break-words">{description}</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      <Button asChild size="sm"><Link to="/parcours/$rideId" params={{ rideId: record.id }}><Route /> {payload['circuit'] === true ? 'Ouvrir la boucle' : 'Refaire ce parcours'}</Link></Button>
      {editable && <Button asChild variant="outline" size="sm"><Link to="/parcours/$rideId" params={{ rideId: record.id }} hash="photos-sortie"><ImagePlus /> Ajouter des photos</Link></Button>}
      <RideFavorite rideId={record.id} />
      {author && payload['visibility'] !== 'private' && <Button variant="outline" size="sm" onClick={share}><Share2 /> Partager</Button>}
      {editable && <Button variant="outline" size="sm" onClick={() => setMode(mode === 'edit' ? undefined : 'edit')}>Modifier</Button>}
      {editable && <Button variant="ghost" size="sm" onClick={() => setMode(mode === 'delete' ? undefined : 'delete')}>Supprimer</Button>}
    </div>
    {mode === 'edit' && <form className="mt-3 grid gap-2" onSubmit={edit}>
      <label className="grid gap-1">Titre<input name="name" maxLength={80} required defaultValue={title} /></label>
      <label className="grid gap-1">Description<textarea name="description" maxLength={600} defaultValue={description} /></label>
      <label className="grid gap-1">Difficulté<select name="difficulty" defaultValue={readDifficulty(difficulty) ? String(difficulty) : ''}><DifficultyOptions placeholder="Non renseignée" /></select></label>
      <Button className="justify-self-start" disabled={busy}>Enregistrer</Button>
    </form>}
    {mode === 'delete' && <div className="mt-3 flex flex-wrap items-center gap-2">
      <p>Retirer ce parcours de ton profil ?</p>
      <Button variant="destructive" size="sm" disabled={busy} onClick={deleteRide}>Confirmer</Button>
    </div>}
  </article>;
}

export function RidesPage({ startRecording = false }: { startRecording?: boolean }) {
  const { user } = useCrew();
  return <CrewShell tab="Parcours"><RideRecorder key={user?.id ?? 'demo'} startRecording={startRecording} /></CrewShell>;
}

function RideRecorder({ startRecording }: { startRecording: boolean }) {
  const { user, name, records, add, positionClock, sharing, setSharing, favoriteRides } = useCrew();
  const loopDraft = useRef<{ started: number; lastFix: number; points: TrackPoint[]; away: boolean } | undefined>(undefined);
  const [tracingLoop, setTracingLoop] = useState(false);
  const [finishedLoop, setFinishedLoop] = useState<{ points: TrackPoint[]; duration: number }>();
  const [savingLoop, setSavingLoop] = useState(false);
  const draft = useTrackRecorder('mybike:track:' + (user?.id ?? 'demo'), (point, time, accuracy) => {
    const loop = loopDraft.current;
    if (!loop || accuracy > 18) return;
    if (loop.points.length && time - loop.lastFix > 30000) {
      cancelLoop();
      toast.error('Signal GPS perdu. Relance le tracé de la boucle au départ.');
      return;
    }
    const first = loop.points[0];
    const last = loop.points.at(-1);
    if (last && (time <= loop.lastFix || metersBetween(last, point) > (time - loop.lastFix) / 1000 * 70 + 35)) return;
    loop.lastFix = time;
    if (!first || !last) { loop.started = time; loop.points.push(point); return; }
    if (metersBetween(last, point) >= 4) loop.points.push(point);
    const distance = metersBetween(first, point);
    if (distance >= 45) loop.away = true;
    if (loop.away && distance <= 15 && time - loop.started >= 12000 && loop.points.length >= 4) {
      setFinishedLoop({ points: closeCircuitTrace([...loop.points, point]), duration: time - loop.started });
      cancelLoop();
      toast.success('Boucle fermée. Ta sortie continue de s’enregistrer.');
    }
  });
  const devicePosition = useInitialPosition();
  const initialPosition = draft.position || draft.segments.length ? undefined : devicePosition;
  const [saving, setSaving] = useState(false);
  const [circuitActive, setCircuitActive] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [dashboard, setDashboard] = useState(false);
  const [pocket, setPocket] = useState(false);
  const [savedRideId, setSavedRideId] = useState<string>();
  const [focusPilots, setFocusPilots] = useState(false);
  const [dashboardLayout, setDashboardLayout] = useState<DashboardLayout>('balanced');
  const [instrument, setInstrument] = useState<'speed' | 'telemetry'>('speed');
  const [mapSide, setMapSide] = useState<'before' | 'after' | 'hidden'>('after');
  const [addingStop, setAddingStop] = useState(false);
  const [tab, setTab] = useState<'mine' | 'explore' | 'saved' | 'record' | 'loop'>(startRecording ? 'record' : 'mine');
  const [importingGpx, setImportingGpx] = useState(false);
  const browseMode = tab === 'mine' || tab === 'explore' || tab === 'saved';
  const [terrain, setTerrain] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState('');
  const [place, setPlace] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const vehicles = records.filter(record => record.kind === 'vehicle' && (user ? record.author_id === user.id : !record.author_id));
  const vehicle = vehicles.find(record => record.id === vehicleId);
  const canSave = draft.segments.some(segment => segment.length > 1);
  function cancelLoop() {
    loopDraft.current = undefined;
    setTracingLoop(false);
  }
  const loopButton = draft.recording && !finishedLoop && <Button variant="outline" onClick={() => {
    if (tracingLoop) { cancelLoop(); return; }
    loopDraft.current = { started: 0, lastFix: 0, points: [], away: false };
    setTracingLoop(true);
  }}><Flag /> {tracingLoop ? 'Annuler le tracé de boucle' : 'Tracer une boucle'}</Button>;
  function stopRide() {
    cancelLoop();
    draft.stop();
    setPocket(false);
    setDashboard(false);
  }
  async function saveRideLoop(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!finishedLoop || savingLoop) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get('loopName') ?? '').trim();
    if (!title) return;
    const visibility = form.get('loopVisibility') === 'public' && user ? 'public' : 'private';
    const segments = [finishedLoop.points];
    setSavingLoop(true);
    try {
      await add('ride-track', { name: title, pilot: name, visibility, circuit: true, terrain: 'Cross',
        segments, distance: trackDistance(segments), duration: finishedLoop.duration });
      setFinishedLoop(undefined);
      toast.success('Boucle enregistrée dans Mes parcours.');
    } catch { toast.error('Impossible d’enregistrer la boucle.'); }
    finally { setSavingLoop(false); }
  }
  function importPocketRide(text: string) {
    draft.importGpx(text);
    toast.success('Trace importée. Donne un nom à ton parcours pour l’enregistrer.');
  }
  const rides = records.filter(record => record.kind === 'ride-track').slice().reverse();
  const myRides = rides.filter(ride => user ? ride.author_id === user.id : /^[0-9a-f-]{36}$/i.test(ride.id));
  const query = place.trim().toLocaleLowerCase('fr');
  const matching = rides.filter(ride => ride.payload['visibility'] !== 'private' && (!terrain || ride.payload['terrain'] === terrain)
    && (!difficultyFilter || String(rideDifficulty(ride, records)) === difficultyFilter)
    && (!query || [ride.payload['place'], ride.payload['name'], ride.payload['description']].some(value =>
      String(value ?? '').toLocaleLowerCase('fr').includes(query))));
  const pilots = user && draft.recording ? livePilots(records, positionClock, user.id) : [];
  const pilotCount = pilots.length === 1 ? '1 pilote en direct' : pilots.length + ' pilotes en direct';
  const pilotFocusButton = pilots.length > 0 && <Button variant="outline" size="sm" aria-pressed={focusPilots} onClick={() => setFocusPilots(!focusPilots)}>
    {focusPilots ? 'Recentrer sur moi' : 'Voir tous les pilotes'}
  </Button>;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(dashboardLayoutKey);
      if (saved === 'map' || saved === 'balanced' || saved === 'speed') setDashboardLayout(saved);
    } catch { /* Keep the default layout. */ }
  }, []);

  function changeDashboardLayout(layout: DashboardLayout) {
    setDashboardLayout(layout);
    try { localStorage.setItem(dashboardLayoutKey, layout); } catch { /* The setting still applies to this session. */ }
  }

  useEffect(() => {
    if (!dashboard) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; };
  }, [dashboard]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || draft.recording || saving) return;
    const target = event.currentTarget;
    const form = new FormData(target);
    const title = String(form.get('title') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    if (!title) return;
    setSaving(true);
    try {
      const visibility = form.get('visibility') === 'public' ? 'public' : 'private';
      const id = await add('ride-track', { visibility, name: title, description, pilot: name, ...(vehicle ? { vehicleId: vehicle.id } : {}), place: String(form.get('place') ?? '').trim(),
        difficulty: readDifficulty(form.get('difficulty')) ? Number(form.get('difficulty')) : null,
        terrain: terrains.find(item => item === form.get('terrain')), communityTrail: form.has('communityTrail'), segments: draft.segments, distance: draft.distance, duration: draft.duration, motion: draft.motion, maxSpeed: draft.maxSpeed, accelerationStats: draft.accelerationStats, stops: draft.stops });
      draft.clear();
      target.reset();
      setSavedRideId(id);
      toast.success(visibility === 'private' ? 'Parcours privé enregistré sur cet appareil.' : user ? 'Parcours partagé sur ton profil.' : 'Parcours ajouté à cette démo.');
    } catch {
      toast.error('Le parcours n’a pas été partagé. Le brouillon est conservé.');
    } finally { setSaving(false); }
  }

  const dial = <div>
    <div className="ride-speed" aria-label="Vitesse GPS actuelle">
      <Gauge size={24} aria-hidden="true" />
      <span className="font-display font-bold tabular-nums">{String(draft.speed === undefined ? '—' : Math.round(draft.speed)).split('').map((digit, index, digits) =>
        <span className="ride-speed-digit" key={digits.length - index}><span key={digit}>{digit}</span></span>)}</span>
      <span className="text-sm text-muted-foreground">km/h</span>
    </div>
    <p className="px-2 text-sm text-muted-foreground">{draft.speedSource === 'gps' ? 'Mesurée par le GPS' : draft.speedSource === 'estimate' ? 'Estimée sur plusieurs positions' : 'Vitesse GPS indisponible'}</p>
  </div>;
  const duration = Math.floor(draft.duration / 60000) + ' min ' + (Math.floor(draft.duration / 1000) % 60) + ' s';

  return <div className="mx-auto grid max-w-5xl gap-6">
    <nav className="grid gap-2" aria-label="Vues des parcours">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1">
        <Button variant={browseMode ? 'default' : 'ghost'} aria-pressed={browseMode} onClick={() => { if (!browseMode) setTab('mine'); }}><Route /> Parcours</Button>
        <Button variant={!browseMode ? 'default' : 'ghost'} aria-pressed={!browseMode} onClick={() => { if (browseMode) setTab('record'); }}><Circle /> Enregistrer</Button>
      </div>
      <div className="flex flex-wrap gap-1" aria-label={browseMode ? 'Parcourir les sorties' : 'Choisir un enregistrement'}>
        {browseMode ? <>
          <Button size="sm" variant={tab === 'mine' ? 'secondary' : 'ghost'} aria-pressed={tab === 'mine'} onClick={() => setTab('mine')}>Mes parcours</Button>
          <Button size="sm" variant={tab === 'explore' ? 'secondary' : 'ghost'} aria-pressed={tab === 'explore'} onClick={() => setTab('explore')}>Explorer</Button>
          <Button size="sm" variant={tab === 'saved' ? 'secondary' : 'ghost'} aria-pressed={tab === 'saved'} onClick={() => setTab('saved')}><Bookmark /> Favoris</Button>
        </> : <>
          <Button size="sm" variant={tab === 'record' ? 'secondary' : 'ghost'} aria-pressed={tab === 'record'} onClick={() => setTab('record')}>Enregistrer un parcours</Button>
          <Button size="sm" variant={tab === 'loop' ? 'secondary' : 'ghost'} aria-pressed={tab === 'loop'} onClick={() => setTab('loop')}>Créer une boucle</Button>
        </>}
      </div>
    </nav>
    {draft.recording && <PocketScreen open={pocket} onChange={setPocket} />}
    {dashboard && !pocket && <section className="ride-dashboard ride-dashboard-compact" data-layout={dashboardLayout} data-map-side={mapSide} aria-label="Tableau de bord du parcours" onKeyDown={event => { if (event.key === 'Escape') setDashboard(false); }}>
      <div className="ride-dashboard-stats">
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button size="icon" variant="outline" autoFocus aria-label="Fermer le tableau de bord" onClick={() => setDashboard(false)}><X /></Button>
          <label className="flex items-center gap-2 text-sm">
            <span>Affichage</span>
            <select aria-label="Répartition de l’écran" value={dashboardLayout} onChange={event => changeDashboardLayout(event.target.value as DashboardLayout)}>
              <option value="map">Plus de carte</option>
              <option value="balanced">Équilibré</option>
              <option value="speed">Plus de compteur</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">Carte
            <select value={mapSide} onChange={event => setMapSide(event.currentTarget.value as typeof mapSide)}>
              <option value="after">Après les données</option><option value="before">Avant les données</option><option value="hidden">Masquée</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant={instrument === 'speed' ? 'secondary' : 'ghost'} aria-pressed={instrument === 'speed'} onClick={() => setInstrument('speed')}>Vitesse</Button>
          <Button size="sm" variant={instrument === 'telemetry' ? 'secondary' : 'ghost'} aria-pressed={instrument === 'telemetry'} onClick={() => setInstrument('telemetry')}>Télémétrie</Button>
        </div>
        {instrument === 'speed' ? <>{dial}<p>{kilometers(draft.distance)} · {duration}</p></> : <dl className="grid w-full max-w-sm grid-cols-2 gap-3 text-sm">
          <div><dt>Durée</dt><dd className="font-semibold">{duration}</dd></div>
          <div><dt>Distance</dt><dd className="font-semibold">{kilometers(draft.distance)}</dd></div>
          <div><dt>Vitesse max</dt><dd className="font-semibold">{draft.maxSpeed === undefined ? '—' : Math.round(draft.maxSpeed) + ' km/h'}</dd></div>
          <div><dt>Accélération GPS estimée</dt><dd className="font-semibold">{draft.acceleration === undefined ? '—' : draft.acceleration.toFixed(2) + ' g'}</dd></div>
        </dl>}
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {pilots.length > 0 && <p className="text-xs text-muted-foreground">{pilotCount}</p>}
          {pilotFocusButton}
          {loopButton}
          {draft.recording && <Button size="sm" variant="outline" onClick={() => setPocket(true)}>Écran noir · Mode poche</Button>}
          {finishedLoop && <Button size="sm" variant="outline" onClick={() => setDashboard(false)}>Enregistrer la boucle tracée</Button>}
          {draft.recording && <Button size="sm" onClick={stopRide}><Square /> Arrêter</Button>}
        </div>
      </div>
      {mapSide !== 'hidden' && <TrackMap segments={draft.segments} position={draft.position} initialPosition={initialPosition} stops={draft.stops} pilots={pilots} focusPilots={focusPilots && pilots.length > 0} />}
    </section>}
    <section hidden={tab !== 'record'} className="ride-record gap-4" style={{ display: tab === 'record' ? 'grid' : 'none' }}>
      <h2 className="text-xl font-semibold">Enregistrer un parcours</h2>
      {!draft.recording && savedRideId && <Button asChild className="justify-self-start"><Link to="/parcours/$rideId" params={{ rideId: savedRideId }} hash="photos-sortie"><ImagePlus /> Ajouter des photos à ma sortie</Link></Button>}
      {vehicles.length > 0 && <label className="grid gap-1 text-sm">Moto de la sortie
        <select value={vehicleId} onChange={event => setVehicleId(event.currentTarget.value)}>
          <option value="">Aucune moto associée</option>
          {vehicles.map(item => <option value={item.id} key={item.id}>{String(item.payload['name'] ?? 'Moto')}</option>)}
        </select>
      </label>}
      {!dashboard && !pocket && <TrackMap segments={draft.segments} position={draft.position} initialPosition={initialPosition} stops={draft.stops} pilots={pilots} focusPilots={focusPilots && pilots.length > 0} />}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <strong>{kilometers(draft.distance)}</strong><span>{duration}</span>
        {draft.recording && <span role="status">{draft.accuracy === undefined ? 'Recherche du signal GPS…' : draft.accuracy > 35 ? 'Signal GPS faible · en attente d’un meilleur point' : 'Précision GPS ± ' + draft.accuracy + ' m'}</span>}
      </div>
      {draft.recording && !dashboard && !pocket && dial}
      {draft.recording && user && <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted-foreground">{pilotCount}</span>
        {pilotFocusButton}
        <Button variant="outline" size="sm" aria-pressed={sharing} onClick={() => setSharing(!sharing)}>{sharing ? 'Arrêter le partage de ma position' : 'Partager ma position'}</Button>
      </div>}
      <p className="text-sm text-muted-foreground">Garde cet écran ouvert pendant l’enregistrement. La trace reste sur cet appareil jusqu’au partage.</p>
      <div className="flex flex-wrap gap-2">
        {draft.recording
          ? <Button onClick={stopRide}><Square /> Arrêter</Button>
          : <Button onClick={() => { cancelLoop(); setSavedRideId(undefined); draft.start(); }} disabled={saving || circuitActive || importingGpx}><Circle /> {draft.segments.length ? 'Reprendre' : 'Démarrer'}</Button>}
        {draft.recording && <Button variant="outline" onClick={() => setDashboard(true)}><Maximize /> Tableau de bord</Button>}
        {draft.recording && <Button variant="outline" onClick={() => setPocket(true)}>Écran noir · Mode poche</Button>}
        {loopButton}
        {draft.recording && <Button variant="outline" disabled={!draft.position || draft.position.accuracy > 35} onClick={() => setAddingStop(!addingStop)}><MapPin /> Ajouter un repère</Button>}
        {!draft.recording && draft.segments.length > 0 && <Button variant="ghost" disabled={saving} onClick={() => {
          if (discard) { draft.clear(); setDiscard(false); } else setDiscard(true);
        }}>{discard ? 'Confirmer la suppression' : 'Effacer le brouillon'}</Button>}
      </div>
      {draft.recording && tracingLoop && <p role="status" className="text-sm">Fais un tour et reviens au point de départ. L’enregistrement de la sortie continue.</p>}
      {finishedLoop && <form onSubmit={saveRideLoop} className="grid gap-2 rounded-xl border p-3">
        <label className="grid gap-1">Nom de la boucle<input name="loopName" required maxLength={80} /></label>
        {user && <label className="grid gap-1">Visibilité<select name="loopVisibility"><option value="private">Privée</option><option value="public">Publique sur MYbike</option></select></label>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={savingLoop}>Enregistrer la boucle</Button>
          <Button variant="ghost" disabled={savingLoop} onClick={() => setFinishedLoop(undefined)}>Abandonner la boucle</Button>
        </div>
      </form>}
      {!draft.recording && !draft.segments.length && <details className="rounded-xl border p-3">
        <summary className="cursor-pointer font-medium">Option GPX · iPhone verrouillé</summary>
        <div className="mt-3 grid gap-2 text-sm">
          <p>Démarre dans Open GPX Tracker et attends que ta position apparaisse, puis verrouille l’iPhone. À l’arrivée, arrête l’enregistrement et importe le fichier GPX ici.</p>
          <a href="https://apps.apple.com/fr/app/open-gpx-tracker/id984503772" target="_blank" rel="noreferrer" className="justify-self-start underline">Open GPX Tracker sur l’App Store</a>
          <GpxImport label="Importer le GPX de la sortie" disabled={circuitActive} reading={importingGpx} onReading={setImportingGpx} onImport={importPocketRide} />
        </div>
      </details>}
      {draft.recording && addingStop && <form className="flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault();
        const label = String(new FormData(event.currentTarget).get('label') ?? '');
        if (!draft.addStop(label)) { toast.error('Vérifie le nom et le signal GPS.'); return; }
        setAddingStop(false);
        toast.success('Repère ajouté au parcours.');
      }}>
        <input name="label" className="flex-1" placeholder="Ex. Pause ou rendez-vous" aria-label="Nom du repère" maxLength={80} required />
        <Button>Enregistrer le repère</Button>
      </form>}
      {!draft.recording && canSave && <RideStats distance={draft.distance} duration={draft.duration} motion={draft.motion} maxSpeed={draft.maxSpeed} accelerationStats={draft.accelerationStats} />}
      {!draft.recording && canSave && <form onSubmit={publish} className="grid gap-2">
        <input name="title" aria-label="Nom du parcours" placeholder="Nom du parcours" required maxLength={80} />
        <textarea name="description" aria-label="Description du parcours" placeholder="Description (facultative)" maxLength={600} />
        <label className="grid gap-1">Lieu<input name="place" placeholder="Commune, département ou région" maxLength={100} /></label>
        <label className="grid gap-1">Terrain<select name="terrain"><option value="">Choisir un terrain</option>{terrains.map(item => <option key={item}>{item}</option>)}</select></label>
        <label className="grid gap-1">Visibilité<select name="visibility"><option value="private">Privé · sur cet appareil</option><option value="public">Public sur MYbike</option></select></label>
        <label className="grid gap-1">Difficulté estimée<select name="difficulty"><DifficultyOptions placeholder="Non renseignée" /></select></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="communityTrail" /> Partager les passages absents d’OpenStreetMap en pointillés bleus.</label>
        <Button disabled={saving} className="justify-self-start"><Share2 />{saving ? 'Enregistrement…' : 'Enregistrer le parcours'}</Button>
      </form>}
      {!draft.recording && draft.segments.length > 0 && !canSave && <p className="text-sm text-muted-foreground">Reprends l’enregistrement et avance à l’extérieur pour obtenir une trace partageable.</p>}
    </section>
    <div hidden={tab !== 'loop' && !circuitActive}><CircuitRecorder blocked={draft.recording || importingGpx} onActive={setCircuitActive} onExit={() => setTab('record')} onCreated={() => setTab('mine')} /></div>
    {tab === 'mine' ? <section className="grid gap-3">
      <h2 className="text-xl font-semibold">Mes parcours</h2>
      <TrackList records={myRides} />
    </section> : tab === 'saved' ? <section className="grid gap-3">
      <h2 className="text-xl font-semibold">Favoris</h2>
      {rides.some(ride => favoriteRides.includes(ride.id)) ? <TrackList records={rides.filter(ride => favoriteRides.includes(ride.id))} authors />
        : <p className="text-muted-foreground">Ajoute un parcours à tes favoris pour le retrouver ici.</p>}
    </section> : tab === 'explore' ? <section className="grid gap-3">
      <h2 className="text-xl font-semibold">Parcours de la communauté</h2>
      <div className="flex flex-wrap gap-2">
        <input aria-label="Rechercher un lieu" value={place} onChange={event => setPlace(event.target.value)} placeholder="Lieu ou nom du parcours" />
        <select aria-label="Filtrer par terrain" value={terrain} onChange={event => setTerrain(event.target.value)}>
          <option value="">Tous les terrains</option>{terrains.map(item => <option key={item}>{item}</option>)}
        </select>
        <select aria-label="Filtrer par difficulté" value={difficultyFilter} onChange={event => setDifficultyFilter(event.target.value)}><DifficultyOptions placeholder="Toutes les difficultés" /></select>
      </div>
      <TrackList records={matching} authors />
    </section> : null}
  </div>;
}
