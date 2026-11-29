import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { Flag, Gauge, Map, Timer, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { TrackMap } from './rides';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useCrew } from './context';
import { metersBetween, readSegments, trackDistance, type TrackPoint } from './tracks';
import type { CrewRecord } from './data';
import { useTrackRecorder } from './use-track-recorder';
import { calculateGpxLaps, type LapSample, type LapTrace } from './circuit-gpx';
import { GpxImport } from './gpx-import';
import { PocketScreen } from './pocket-screen';
import { closeCircuitTrace } from './circuit-trace';

export function readLapTimes(value: unknown) {
  return Array.isArray(value) ? value.filter((time): time is number => typeof time === 'number' && Number.isFinite(time) && time > 0) : [];
}

export function readPocketSessions(value: unknown): CrewRecord['payload'][] {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && readLapTimes(item.laps).length) : [];
}

export function formatLap(time: number) {
  const seconds = Math.floor(time / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ',' + Math.floor(time / 100) % 10;
}

export function LapResults({ value }: { value: unknown }) {
  const laps = readLapTimes(value);
  if (!laps.length) return null;
  const best = Math.min(...laps);
  return <div className="grid gap-1"><h3 className="font-semibold">Chronos par tour</h3>
    <ol className="grid gap-1">{laps.map((time, index) => {
      const elapsed = formatLap(time);
      return <li key={index} className="flex justify-between gap-2 text-sm"><span>Tour {index + 1}{time === best ? ' · Meilleur temps' : ''}</span><strong className="tabular-nums">{elapsed}</strong></li>;
    })}</ol>
  </div>;
}

type HeatMode = 'free' | 'laps' | 'time' | 'time-laps';
type Heat = { mode: HeatMode; seconds: number; laps: number; name: string };


function readLapTrace(value: unknown): LapTrace {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is LapSample => Array.isArray(item) && item.length === 3 &&
    item.every(Number.isFinite) && Math.abs(item[0]) <= 90 && Math.abs(item[1]) <= 180 && item[2] >= 0);
}

function sectorTimes(samples: LapTrace) {
  let distance = 0;
  const points = samples.map(([lat, lng, time], index) => {
    const previous = samples[index - 1];
    if (previous) distance += metersBetween([previous[0], previous[1]], [lat, lng]);
    return { distance, time };
  });
  return [0.25, 0.5, 0.75].map(fraction => {
    const target = distance * fraction;
    const index = points.findIndex(point => point.distance >= target);
    const next = points[index];
    const previous = points[index - 1];
    if (!previous || !next || next.distance <= previous.distance) return next?.time;
    return previous.time + (next.time - previous.time) * (target - previous.distance) / (next.distance - previous.distance);
  });
}

export function LapComparison({ value, times }: { value: unknown; times: unknown }) {
  const traces = useMemo(() => Array.isArray(value) ? value.map(readLapTrace) : [], [value]);
  const laps = readLapTimes(times);
  const [selection, setSelection] = useState<[number, number]>();
  const [open, setOpen] = useState(false);
  const valid = traces.map((trace, index) => trace.length > 1 && laps[index] ? index : -1).filter(index => index >= 0);
  if (!valid.length) return null;
  if (valid.length === 1) {
    const index = valid[0]!;
    const splits = [0, ...sectorTimes(traces[index]!), laps[index]];
    return <details><summary className="cursor-pointer font-semibold">Chronos par secteur</summary>
      <ol className="mt-2 grid gap-1 text-sm">{splits.slice(1).map((end, index) => {
        const start = splits[index];
        return end !== undefined && start !== undefined && end >= start && <li key={index}>Secteur {index + 1} · {formatLap(end - start)}</li>;
      })}</ol>
    </details>;
  }
  const [first, second] = selection && selection.every(index => valid.includes(index)) ? selection : [valid[0]!, valid[1]!];
  const firstTrace = traces[first]!;
  const secondTrace = traces[second]!;
  const mapPoints = (trace: LapTrace): TrackPoint[] => trace.map(([lat, lng]) => [lat, lng]);
  const baseSectors = sectorTimes(firstTrace);
  const comparedSectors = sectorTimes(secondTrace);
  return <details className="grid gap-2" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Chronos par secteur · Comparer deux tours</summary>
    {open && <>
    <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
      {[first, second].map((chosen, slot) => <label className="grid gap-1" key={slot}>{slot ? 'Tour comparé · bleu' : 'Tour de référence'}
        <select value={chosen} onChange={event => {
          const index = Number(event.currentTarget.value);
          setSelection(slot ? [first, index] : [index, second]);
        }}>{valid.map(index => <option key={index} value={index}>Tour {index + 1} · {formatLap(laps[index]!)}</option>)}</select>
      </label>)}
    </div>
    <div className="mt-2"><TrackMap key={first + ':' + second} segments={[mapPoints(firstTrace)]} comparison={mapPoints(secondTrace)} /></div>
    <dl className="mt-2 grid gap-1 text-sm">
      {[...baseSectors, laps[first]].map((time, index) => {
        const other = index === 3 ? laps[second] : comparedSectors[index];
        const start = index ? baseSectors[index - 1] : 0;
        const otherStart = index ? comparedSectors[index - 1] : 0;
        if (time === undefined || other === undefined || start === undefined || otherStart === undefined) return null;
        return <div key={index} className="flex justify-between gap-2"><dt>Secteur {index + 1}</dt><dd>{formatLap(other - otherStart)} · {formatLapDelta((other - otherStart) - (time - start))}</dd></div>;
      })}
      <div className="flex justify-between gap-2 font-semibold"><dt>À l’arrivée</dt><dd>{formatLapDelta(laps[second]! - laps[first]!)}</dd></div>
    </dl></>}
  </details>;
}

function formatLapDelta(milliseconds: number) {
  const seconds = Math.round(Math.abs(milliseconds) / 100) / 10;
  return seconds === 0 ? 'Même temps' : seconds.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' s ' + (milliseconds < 0 ? 'plus rapide' : 'plus lent');
}

export function CircuitRecorder({ blocked, onActive, onExit, onCreated, circuit }: {
  blocked: boolean;
  onActive?: (active: boolean) => void;
  onExit?: () => void;
  onCreated?: () => void;
  circuit?: CrewRecord;
}) {
  const { add, update, user, name, records } = useCrew();
  const circuitPoints = readSegments(circuit?.payload['segments'])[0];
  const checkpoints = circuitPoints ? [0.25, 0.5, 0.75].flatMap(fraction => {
    const point = circuitPoints[Math.floor((circuitPoints.length - 1) * fraction)];
    return point ? [point] : [];
  }) : [];
  const timer = useRef<number | undefined>(undefined);
  const samples = useRef<LapTrace>([]);
  const [lapTraces, setLapTraces] = useState<LapTrace[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [surface, setSurface] = useState('');
  const [notes, setNotes] = useState('');
  const vehicles = records.filter(record => record.kind === 'vehicle' && (user ? record.author_id === user.id : !record.author_id));
  const vehicle = vehicles.find(record => record.id === vehicleId);
  const vehicleName = vehicle ? String(vehicle.payload['name'] ?? 'Moto') : '';
  const sessionVehicle = useRef({ id: '', name: '' });
  const gate = useRef<{ start: TrackPoint; lastCrossing: number; away: boolean; firstLap: TrackPoint[]; loopComplete: boolean; checkpoint: number; previous?: { distance: number; timestamp: number } } | undefined>(undefined);
  const [delay, setDelay] = useState(3);
  const [heatMode, setHeatMode] = useState<HeatMode>('free');
  const [heatMinutes, setHeatMinutes] = useState(15);
  const [heatLaps, setHeatLaps] = useState(2);
  const [heatName, setHeatName] = useState('');
  const heat = useRef<Heat>({ mode: 'free', seconds: 0, laps: 0, name: '' });
  const heatStart = useRef<number | undefined>(undefined);
  const lapCount = useRef(0);
  const extraLapStart = useRef<number | undefined>(undefined);
  const timeSignal = useRef(false);
  const [completed, setCompleted] = useState(false);
  const [remaining, setRemaining] = useState<number>();
  const [laps, setLaps] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [pocket, setPocket] = useState(false);
  const [blackScreen, setBlackScreen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dashboard, setDashboard] = useState(false);
  const [showMap, setShowMap] = useState(true);
  const [primary, setPrimary] = useState<'speed' | 'lap' | 'map'>('speed');
  const [clock, setClock] = useState(0);
  const draft = useTrackRecorder('mybike:circuit:' + (user?.id ?? 'demo') + ':' + (circuit?.id ?? 'new'), (point, timestamp, accuracy) => {
    if (accuracy > 18) return;
    const state = gate.current;
    if (!state) {
      const start = circuitPoints?.[0] ?? point;
      if (metersBetween(start, point) > 15) return;
      samples.current = [[point[0], point[1], 0]];
      heatStart.current = timestamp;
      gate.current = { start, lastCrossing: timestamp, away: false, firstLap: [point], loopComplete: false, checkpoint: 0 };
      return;
    }
    if (!state.loopComplete) state.firstLap.push(point);
    const sample = samples.current.at(-1);
    if (samples.current.length < 1200 && (!sample || metersBetween([sample[0], sample[1]], point) >= 3 || timestamp - state.lastCrossing - sample[2] >= 2000)) {
      samples.current.push([point[0], point[1], timestamp - state.lastCrossing]);
    }
    const distance = metersBetween(state.start, point);
    if (distance >= 45) state.away = true;
    const target = checkpoints[state.checkpoint];
    if (state.away && target && metersBetween(target, point) <= 35) state.checkpoint++;
    const previous = state.previous;
    state.previous = { distance, timestamp };
    if (state.away && distance <= 15 && timestamp - state.lastCrossing >= 12000) {
      if (state.checkpoint < checkpoints.length) {
        state.away = false;
        state.checkpoint = 0;
        state.lastCrossing = timestamp;
        samples.current = [[point[0], point[1], 0]];
        return;
      }
      const crossing = previous && previous.distance > 15 && timestamp - previous.timestamp <= 3000
        ? previous.timestamp + (timestamp - previous.timestamp) * (previous.distance - 15) / (previous.distance - distance)
        : timestamp;
      const duration = crossing - state.lastCrossing;
      state.lastCrossing = crossing;
      state.away = false;
      state.checkpoint = 0;
      state.loopComplete = true;
      const trace = [...samples.current.filter(sample => sample[2] < duration), [point[0], point[1], duration] as LapSample];
      samples.current = [[point[0], point[1], 0]];
      setLapTraces(previousTraces => [...previousTraces, trace]);
      setLaps(previousLaps => [...previousLaps, duration]);
      const count = ++lapCount.current;
      if (heat.current.mode === 'laps' && count >= heat.current.laps) setCompleted(true);
      if (heat.current.mode === 'time-laps' && heatStart.current !== undefined && crossing >= heatStart.current + heat.current.seconds * 1000) {
        if (extraLapStart.current === undefined) extraLapStart.current = count;
        else if (count - extraLapStart.current >= heat.current.laps) setCompleted(true);
      }
    }
  });
  const active = draft.recording || remaining !== undefined;
  useEffect(() => {
    if (!circuit && draft.recording && laps.length > 0) draft.stop();
  }, [circuit, draft, laps.length]);
  useEffect(() => { onActive?.(active); }, [active, onActive]);
  useEffect(() => () => window.clearInterval(timer.current), []);
  const counting = remaining !== undefined;
  useEffect(() => {
    if (!counting) return;
    let active = true;
    let lock: WakeLockSentinel | undefined;
    void navigator.wakeLock?.request('screen').then(value => {
      if (active) lock = value;
      else void value.release().catch(() => {});
    }).catch(() => {});
    return () => { active = false; void lock?.release().catch(() => {}); };
  }, [counting]);

  useEffect(() => {
    if (!draft.recording || (!dashboard && heat.current.mode === 'free')) return;
    setClock(Date.now());
    const interval = window.setInterval(() => setClock(Date.now()), 200);
    return () => window.clearInterval(interval);
  }, [dashboard, draft.recording]);

  const heatElapsed = heatStart.current === undefined ? 0 : Math.max(0, clock - heatStart.current);
  const timeRemaining = Math.max(0, heat.current.seconds * 1000 - heatElapsed);
  useEffect(() => {
    if (!draft.recording || heatStart.current === undefined || timeRemaining > 0 || timeSignal.current ||
        (heat.current.mode !== 'time' && heat.current.mode !== 'time-laps')) return;
    timeSignal.current = true;
    navigator.vibrate?.([180, 100, 180]);
    if (heat.current.mode === 'time') setCompleted(true);
  }, [draft.recording, timeRemaining]);
  useEffect(() => {
    if (!completed || !draft.recording) return;
    draft.stop();
    setBlackScreen(false);
    navigator.vibrate?.([350, 150, 350]);
  }, [completed, draft.recording, draft.stop]);

  function arm() {
    if (active || blocked) return;
    if (!navigator.geolocation) { toast.error('GPS indisponible.'); return; }
    draft.clear();
    gate.current = undefined;
    heat.current = circuit
      ? { mode: heatMode, seconds: heatMinutes * 60, laps: heatLaps, name: heatName.trim() }
      : { mode: 'free', seconds: 0, laps: 0, name: '' };
    heatStart.current = undefined;
    lapCount.current = 0;
    extraLapStart.current = undefined;
    timeSignal.current = false;
    setCompleted(false);
    setLaps([]);
    setLapTraces([]);
    sessionVehicle.current = { id: vehicle?.id ?? '', name: vehicleName };
    if (circuit) setDashboard(true);
    const start = () => { setRemaining(undefined); navigator.vibrate?.(400); draft.start(); };
    if (!circuit || !delay) { start(); return; }
    const deadline = Date.now() + delay * 1000;
    setRemaining(delay);
    timer.current = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (seconds > 0) { setRemaining(seconds); return; }
      window.clearInterval(timer.current);
      start();
    }, 150);
  }

  function exitSession() {
    if ((active || laps.length > 0) && !window.confirm('Annuler cette session ? Les chronos non enregistrés seront effacés.')) return;
    window.clearInterval(timer.current);
    draft.clear();
    gate.current = undefined;
    setRemaining(undefined);
    setLaps([]);
    setLapTraces([]);
    setCompleted(false);
    setNotes('');
    setSurface('');
    setDashboard(false);
    setPocket(false);
    setBlackScreen(false);
    onExit?.();
  }

  function importSession(text: string) {
    if (!circuitPoints) return;
    const result = calculateGpxLaps(text, circuitPoints);
    heat.current = { mode: 'free', seconds: 0, laps: 0, name: '' };
    sessionVehicle.current = { id: vehicle?.id ?? '', name: vehicleName };
    setCompleted(false);
    setLapTraces(result.lapTraces);
    setLaps(result.laps);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!laps.length || active || saving) return;
    const form = new FormData(event.currentTarget);
    const title = circuit ? String(circuit.payload['name'] ?? 'Boucle') : String(form.get('title') ?? '').trim();
    if (!title) return;
    setSaving(true);
    const metadata = { ...(heat.current.mode !== 'free' ? { heat: { ...heat.current, completed } } : {}), lapTraces, surface, sessionNotes: notes.trim(), vehicleId: sessionVehicle.current.id, vehicleName: sessionVehicle.current.name };
    try {
      if (circuit) {
        if (!user) throw new Error('Connecte-toi pour publier tes chronos.');
        if (circuit.payload['visibility'] === 'private' && circuit.author_id === user.id) {
          const sessions = readPocketSessions(circuit.payload['pocketSessions']);
          await update(circuit.id, { ...circuit.payload, pocketSessions: [...sessions, { laps, ...metadata }] });
        } else {
          await add('circuit-lap', { circuitId: circuit.id, laps, pilot: name, ...metadata });
        }
      } else {
        const visibility = form.get('visibility') === 'public' && user ? 'public' : 'private';
        const segments = gate.current ? [closeCircuitTrace(gate.current.firstLap)] : draft.segments;
        await add('ride-track', { name: title, pilot: name, visibility, circuit: true, terrain: 'Cross',
          segments, distance: trackDistance(segments), duration: laps[0], maxSpeed: draft.maxSpeed });
      }
      draft.clear();
      setLaps([]);
      setLapTraces([]);
      setCompleted(false);
      setNotes('');
      setSurface('');
      toast.success(circuit ? 'Chronos enregistrés.' : 'Boucle enregistrée. Ouvre-la dans Mes parcours pour lancer un chrono.');
      if (!circuit) onCreated?.();
    } catch { toast.error('Impossible d’enregistrer la boucle.'); }
    finally { setSaving(false); }
  }

  const heatStatus = completed ? 'Manche terminée' : draft.recording && heat.current.mode !== 'free' ? (
    heat.current.mode === 'laps' ? Math.max(0, heat.current.laps - laps.length) + ' tour(s) restant(s)' : timeRemaining > 0 ? 'Temps restant · ' + formatLap(timeRemaining)
      : extraLapStart.current === undefined ? 'Temps écoulé · tours supplémentaires après le prochain passage'
        : Math.max(0, heat.current.laps - (laps.length - extraLapStart.current)) + ' tour(s) supplémentaire(s) restant(s)'
  ) : '';
  const controls = remaining !== undefined ? <div className="flex items-center gap-3">
      <strong role="status" aria-label={'Départ dans ' + remaining + ' secondes'} className="text-6xl tabular-nums">{remaining}</strong>
      <Button variant="outline" onClick={() => { window.clearInterval(timer.current); setRemaining(undefined); }}>Annuler</Button>
    </div> : draft.recording ? <div className="grid gap-2">
      <p role="status">{circuit
        ? gate.current ? 'Chrono actif · ' + laps.length + ' tour(s)' : 'Approche de la ligne de départ avec un signal GPS précis…'
        : gate.current ? 'Tour de référence en cours. Reviens à ton point de départ pour fermer la boucle.' : 'Attente d’un signal GPS précis…'}</p>
      <div className="flex flex-wrap gap-2">
        {circuit && <Button onClick={() => { draft.stop(); setBlackScreen(false); }}><Flag /> Terminer la session</Button>}
        <Button variant="outline" onClick={() => setBlackScreen(true)}>Écran noir · Mode poche</Button>
        <Button variant="outline" onClick={exitSession}>{circuit ? 'Annuler la session' : 'Annuler le tracé'}</Button>
      </div>
    </div> : !circuit ? (laps.length ? <p role="status">Boucle fermée. Donne-lui un nom pour l’enregistrer.</p>
      : <Button className="justify-self-start" disabled={blocked || saving} onClick={arm}><Flag /> Tracer la boucle</Button>)
    : <div className="flex flex-wrap items-end gap-2">
      {vehicles.length > 0 && <label className="grid gap-1 text-sm">Moto du chrono<select value={vehicleId} disabled={laps.length > 0} onChange={event => setVehicleId(event.currentTarget.value)}><option value="">Moto non renseignée</option>{vehicles.map(item => <option key={item.id} value={item.id}>{String(item.payload['name'] ?? 'Moto')}</option>)}</select></label>}
      {circuitPoints && <Button variant="outline" aria-pressed={pocket} disabled={importing || saving || laps.length > 0} onClick={() => setPocket(!pocket)}>{pocket ? 'Chrono en direct' : 'Importer un GPX'}</Button>}
      {pocket ? <div className="grid w-full gap-2 text-sm">
        <p>Démarre une trace dans Open GPX Tracker avant la ligne, puis verrouille ton iPhone. Après ton dernier tour, exporte le GPX et importe-le ici pour calculer tes chronos.</p>
        <a href="https://apps.apple.com/fr/app/open-gpx-tracker/id984503772" target="_blank" rel="noreferrer" className="justify-self-start underline">Open GPX Tracker sur l’App Store</a>
        <GpxImport label="Importer les chronos depuis un GPX" disabled={blocked || saving || laps.length > 0} reading={importing} onReading={setImporting} onImport={importSession} />
        {laps.length > 0 && <Button variant="outline" className="justify-self-start" disabled={saving} onClick={() => { setLaps([]); setLapTraces([]); }}>Annuler l’import</Button>}
      </div> : <>
      <label className="grid gap-1 text-sm">Format de session<select value={heatMode} onChange={event => setHeatMode(event.currentTarget.value as HeatMode)}>
        <option value="free">Chrono libre</option><option value="laps">Nombre de tours</option><option value="time">Durée fixe</option><option value="time-laps">Durée + tours</option>
      </select></label>
      {heatMode !== 'free' && <label className="grid gap-1 text-sm">Nom de la manche<input value={heatName} onChange={event => setHeatName(event.currentTarget.value)} maxLength={60} placeholder="Ex. Mini-championnat · Manche 1" /></label>}
      {(heatMode === 'time' || heatMode === 'time-laps') && <label className="grid gap-1 text-sm">Durée (min)<select value={heatMinutes} onChange={event => setHeatMinutes(Number(event.currentTarget.value))}>{[1, 2, 3, 5, 10, 15, 20, 30, 45, 60].map(minutes => <option key={minutes}>{minutes}</option>)}</select></label>}
      {(heatMode === 'laps' || heatMode === 'time-laps') && <label className="grid gap-1 text-sm">{heatMode === 'time-laps' ? 'Tours supplémentaires' : 'Nombre de tours'}<select value={heatLaps} onChange={event => setHeatLaps(Number(event.currentTarget.value))}>{Array.from({ length: 20 }, (_, index) => <option key={index}>{index + 1}</option>)}</select></label>}
      <label className="grid gap-1 text-sm">Compte à rebours<select value={delay} onChange={event => setDelay(Number(event.target.value))}>
        <option value={0}>Départ immédiat</option><option value={3}>3 secondes</option><option value={5}>5 secondes</option><option value={10}>10 secondes</option><option value={30}>30 secondes</option><option value={60}>1 minute</option><option value={120}>2 minutes</option><option value={300}>5 minutes</option>
      </select></label>
      <Button disabled={blocked || saving} onClick={arm}><Timer /> Démarrer le chrono</Button>
      </>}
    </div>;
  const personalHistory = circuit && user ? records.flatMap(record => record.kind === 'circuit-lap' && record.author_id === user.id && record.payload['circuitId'] === circuit.id && String(record.payload['vehicleId'] ?? '') === (laps.length || active ? sessionVehicle.current.id : vehicleId)
    ? readLapTimes(record.payload['laps']) : []) : [];
  if (circuit && user && circuit.author_id === user.id && String(circuit.payload['vehicleId'] ?? '') === (laps.length || active ? sessionVehicle.current.id : vehicleId)) personalHistory.push(...readLapTimes(circuit.payload['laps']));
  const best = Math.min(...laps, ...personalHistory);
  const lastLap = laps.at(-1);
  const priorBest = Math.min(...personalHistory, ...laps.slice(0, -1));
  const delta = lastLap !== undefined && Number.isFinite(priorBest) ? formatLapDelta(lastLap - priorBest) : undefined;
  const currentLap = draft.recording && gate.current && clock > 0 ? Math.max(0, clock - gate.current.lastCrossing) : undefined;

  return <section className="ride-record grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">{circuit ? 'Chronométrer la boucle' : 'Créer une boucle'}</h2>
      <Button variant="ghost" disabled={saving || importing} onClick={exitSession}><X /> Quitter la boucle</Button>
    </div>
    <p className="text-sm text-muted-foreground">{circuit ? 'Place-toi près de la ligne de départ. Le GPS détecte le retour pour chronométrer tes tours.' : 'Place-toi au départ, lance le tracé et fais un tour. Tu pourras lancer tes chronos depuis la boucle enregistrée.'}</p>
    <p className="text-sm text-muted-foreground">Garde MYbike au premier plan. Le suivi et la vibration peuvent s’interrompre si le téléphone se verrouille.</p>
    {blocked && <p className="text-sm">Arrête ton enregistrement en cours pour lancer le chrono.</p>}
    {circuit && <Button variant="outline" className="justify-self-start" onClick={() => setDashboard(true)}><Gauge /> Ouvrir le compteur</Button>}
    {!dashboard && heatStatus && <p className="font-semibold">{heatStatus}</p>}
    {!dashboard && controls}
    {!circuit && (draft.recording || laps.length > 0) && <TrackMap segments={draft.segments} position={draft.position} />}
    {circuit && <LapResults value={laps} />}
    {draft.recording && <PocketScreen open={blackScreen} onChange={setBlackScreen} />}
    <Dialog open={dashboard && !(draft.recording && blackScreen)} onOpenChange={setDashboard}>
      <DialogContent fullscreen hideCloseButton className="circuit-dashboard">
        <header className="flex items-center justify-between gap-2">
          <DialogTitle>Compteur de boucle</DialogTitle>
          <DialogDescription className="sr-only">Vitesse GPS et chronos de tes tours</DialogDescription>
          <Button size="icon" variant="ghost" aria-label="Fermer le compteur" onClick={() => setDashboard(false)}><X /></Button>
        </header>
        <div className="grid gap-1 rounded-xl bg-secondary p-4">
          <span className="text-sm text-muted-foreground">Ton meilleur tour{sessionVehicle.current.name && (active || laps.length > 0) ? ' · ' + sessionVehicle.current.name : vehicleName ? ' · ' + vehicleName : ''}</span>
          <strong className="text-4xl tabular-nums">{Number.isFinite(best) ? formatLap(best) : '—'}</strong>
          {delta && <p className="text-sm" role="status">Dernier tour · {delta} que ton record précédent</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="grid gap-1 text-sm">Affichage principal
            <select value={primary} onChange={event => {
              const next = event.currentTarget.value as typeof primary;
              setPrimary(next);
              if (next === 'map') setShowMap(true);
            }}><option value="speed">Vitesse</option><option value="lap">Chrono</option><option value="map">Carte</option></select>
          </label>
          <Button size="sm" variant="outline" className="self-end" aria-pressed={showMap} onClick={() => setShowMap(!showMap)}><Map /> {showMap ? 'Masquer la carte' : 'Afficher la carte'}</Button>
        </div>
        <div className="circuit-dashboard-readout" data-primary={primary} data-map-hidden={!showMap}>
          <div className="grid content-start gap-2">
            <div className={primary === 'lap' ? 'order-2' : undefined}><strong className={primary === 'speed' ? 'text-5xl tabular-nums' : 'text-xl tabular-nums'}>{draft.speed === undefined ? '—' : Math.round(draft.speed)}</strong> km/h</div>
            <p className="grid text-sm">Tour en cours <strong className={primary === 'lap' ? 'text-5xl tabular-nums' : 'text-xl tabular-nums'}>{currentLap === undefined ? '—' : formatLap(currentLap)}</strong></p>
          </div>
          {showMap && <div className="circuit-mini-map"><TrackMap segments={circuitPoints ? [circuitPoints] : draft.segments} position={draft.position} /></div>}
        </div>
        {heatStatus && <p className="rounded-lg bg-secondary p-3 font-semibold">{heatStatus}</p>}
        {controls}
        <LapResults value={laps} />
        {!active && laps.length > 0 && <Button variant="outline" onClick={() => setDashboard(false)}>Fermer pour enregistrer les chronos</Button>}
      </DialogContent>
    </Dialog>
    {circuit && !active && <LapComparison value={lapTraces} times={laps} />}
    {!active && laps.length > 0 && <form className="grid gap-2" onSubmit={save}>
      {!circuit && <><label className="grid gap-1 text-sm">Nom de la boucle<input required name="title" maxLength={80} /></label>
        {user && <label className="grid gap-1 text-sm">Visibilité<select name="visibility"><option value="private">Privée</option><option value="public">Publique sur MYbike</option></select></label>}</>}
      {circuit && <><label className="grid gap-1 text-sm">État du terrain<select value={surface} onChange={event => setSurface(event.currentTarget.value)}><option value="">Non renseigné</option><option>Sec</option><option>Humide</option><option>Boueux</option></select></label>
      <label className="grid gap-1 text-sm">Notes de session<textarea value={notes} maxLength={400} onChange={event => setNotes(event.currentTarget.value)} placeholder="Ex. Ornières après le virage 3" /></label></>}
      <Button className="justify-self-start" disabled={saving}>{circuit ? 'Publier mes chronos' : 'Enregistrer la boucle'}</Button>
    </form>}
    {!circuit && <Button asChild variant="outline" className="justify-self-start"><Link to="/map" search={{ loop: true }}>Proposer une boucle au GPS</Link></Button>}
  </section>;
}
