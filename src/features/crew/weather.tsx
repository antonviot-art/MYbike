import { useCallback, useEffect, useState } from 'react';
import { CloudRain, CloudSun, Droplets, LocateFixed, MapPin, Wind } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';

type WeatherReading = {
  current: { temperature_2m: number; wind_speed_10m: number; precipitation: number; weather_code: number };
  daily: { time: string[]; precipitation_probability_max: number[]; temperature_2m_min: number[]; temperature_2m_max: number[]; weather_code: number[] };
};
type Place = { lat: number; lng: number; label: string };

const demoPlace = { lat: 48.065, lng: 6.863, label: 'Gérardmer · météo de démo' };

function rideOutlook({ current, daily }: WeatherReading) {
  const code = current.weather_code;
  const pick = (...phrases: string[]) => phrases[(Number(daily.time[0]?.slice(-2)) || 0) % phrases.length];
  if (code >= 95) return pick('Orage en cours, sortie à reporter.', 'Attends que l’orage passe.');
  if ([56, 57, 66, 67, 71, 73, 75, 77, 85, 86].includes(code)) return 'Neige ou verglas possible.';
  if (current.precipitation > 0 || code >= 51) return pick('Ça tombe, attends une accalmie.', 'Pluie en cours, chemins mouillés.');
  if (code === 45 || code === 48) return 'Brouillard, visibilité réduite.';
  if (current.wind_speed_10m >= 35) return 'Vent fort dans le secteur.';
  if ((daily.precipitation_probability_max[0] ?? 0) >= 60) return pick('Sec pour l’instant, averses possibles.', 'Une averse pourrait arriver.');
  if (current.temperature_2m <= 2) return pick('Très frais, attention au gel.', 'Il fait froid, couvre-toi bien.');
  if (current.temperature_2m <= 12) return pick('Il fait frais, prends une couche.', 'Un peu frais pour rouler.');
  if (current.temperature_2m >= 28) return pick('Il fait chaud, pense à boire.', 'Chaud aujourd’hui, prévois de l’eau.');
  if (code === 3) return pick('Ciel couvert, temps sec.', 'Nuageux, une boucle reste possible.');
  return pick('Temps sec, bonne sortie !', 'Un créneau sec pour rouler.', 'Beau temps pour sortir la moto.');
}

export function Weather({ demo }: { demo: boolean }) {
  const [localPlace, setLocalPlace] = useState<Place>();
  const [result, setResult] = useState<{ place: Place; reading: WeatherReading }>();
  const [error, setError] = useState('');
  const [locating, setLocating] = useState(false);
  const place = localPlace ?? (demo ? demoPlace : undefined);
  const reading = result?.place === place ? result?.reading : undefined;

  useEffect(() => {
    if (!place) return;
    const controller = new AbortController();
    const query = new URLSearchParams({
      latitude: String(place.lat), longitude: String(place.lng),
      current: 'temperature_2m,wind_speed_10m,precipitation,weather_code',
      daily: 'precipitation_probability_max,temperature_2m_min,temperature_2m_max,weather_code',
      forecast_days: '8', timezone: 'auto',
    });
    fetch('https://api.open-meteo.com/v1/forecast?' + query, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Météo indisponible');
        return response.json() as Promise<WeatherReading>;
      })
      .then(data => { if (!controller.signal.aborted) setResult({ place, reading: data }); })
      .catch(() => { if (!controller.signal.aborted) setError('Météo momentanément indisponible.'); });
    return () => controller.abort();
  }, [place]);

  const locate = useCallback((showError = true) => {
    setError('');
    if (!navigator.geolocation) {
      if (showError) setError('Ton navigateur ne propose pas la localisation.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const next = { lat: Number(coords.latitude.toFixed(2)), lng: Number(coords.longitude.toFixed(2)), label: 'Autour de toi' };
      setLocalPlace(next);
      try { localStorage.setItem('mybike:weather-location', JSON.stringify(next)); } catch { /* Still available in memory. */ }
      setLocating(false);
    }, () => {
      if (showError) setError('Position indisponible. Vérifie les autorisations de localisation du navigateur.');
      setLocating(false);
    }, { timeout: 10000, maximumAge: 60000 });
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('mybike:weather-location') ?? 'null') as Place | null;
      if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) setLocalPlace(saved);
    } catch { /* A fresh position is requested below. */ }
    locate(false);
  }, [locate]);

  return (
    <div className="grid gap-3">
      {reading && <p className="ride-outlook glass-panel"><CloudSun size={22} aria-hidden="true" /> {rideOutlook(reading)}</p>}
      {reading && reading.current.weather_code <= 3 && reading.current.precipitation === 0 &&
        reading.current.temperature_2m >= 12 && reading.current.temperature_2m < 28 &&
        reading.current.wind_speed_10m < 35 && (reading.daily.precipitation_probability_max[0] ?? 100) < 30 &&
        <Link to="/discussion" className="text-sm font-medium underline">Partant pour rouler ? Propose une sortie dans Discussion.</Link>}
      <section className="weather-card glass-panel" aria-labelledby="weather-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="weather-title" className="text-xl font-semibold">Météo du jour</h2>
            {place && <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground"><MapPin size={14} aria-hidden="true" /> {place.label}</p>}
          </div>
          <Button variant="outline" disabled={locating} onClick={() => locate()}><LocateFixed /> {locating ? 'Localisation…' : 'Actualiser ma position'}</Button>
        </div>
        {reading ? (
          <>
            <p className="my-4 flex items-center gap-3 font-display text-5xl font-bold">
              {reading.current.precipitation > 0 ? <CloudRain className="text-primary" /> : <CloudSun className="text-primary" />}
              {Math.round(reading.current.temperature_2m)} °C
            </p>
            <dl className="weather-details">
              <div><dt><Wind size={15} aria-hidden="true" /> Vent</dt><dd>{Math.round(reading.current.wind_speed_10m)} km/h</dd></div>
              <div><dt><Droplets size={15} aria-hidden="true" /> Précipitations actuelles</dt><dd>{reading.current.precipitation} mm</dd></div>
              <div><dt>Risque de précipitations</dt><dd>{reading.daily.precipitation_probability_max[0] ?? '–'} %</dd></div>
            </dl>
            <details className="mt-4 rounded-xl border p-3">
              <summary className="cursor-pointer font-medium">Ouvrir la météo des 7 prochains jours</summary>
              <ul className="mt-3 grid gap-2">
                {reading.daily.time.slice(1, 8).map((day, offset) => {
                  const index = offset + 1;
                  return <li key={day} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg bg-background p-3 text-sm">
                    <strong className="capitalize">{new Date(day + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })}</strong>
                    {(reading.daily.weather_code[index] ?? 0) >= 51 ? <CloudRain size={18} aria-label="Précipitations" /> : <CloudSun size={18} aria-label="Temps sec" />}
                    <p>{Math.round(reading.daily.temperature_2m_min[index] ?? 0)}° / {Math.round(reading.daily.temperature_2m_max[index] ?? 0)}°</p>
                    <p className="col-span-full text-xs text-muted-foreground">Pluie {reading.daily.precipitation_probability_max[index] ?? '–'} %</p>
                  </li>;
                })}
              </ul>
            </details>
            <a className="mt-4 inline-block text-xs underline text-muted-foreground" href="https://open-meteo.com/">Données Open-Meteo</a>
          </>
        ) : !error && <p role="status" className="mt-4 text-muted-foreground">{place ? 'Chargement de la météo…' : 'Utilise ta position pour afficher les conditions près de chez toi.'}</p>}
        {error && <p role="status" className="mt-4 text-sm text-muted-foreground">{error}</p>}
      </section>
    </div>
  );
}
