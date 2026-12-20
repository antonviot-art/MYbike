import { CrewShell, useProfilePhoto } from './shell';
import { useCrew } from './context';
import { Weather } from './weather';
import { Link } from '@tanstack/react-router';
import { ArrowRight, CircleDot, Navigation, Star, MessageSquare, Bike, MapPin, Image, UsersRound, Route } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const shortcuts = {
  record: { label: 'Enregistrer une sortie', icon: CircleDot, to: '/parcours', search: { record: true } },
  plan: { label: 'Préparer un itinéraire', icon: Navigation, to: '/map', search: { plan: true } },
  discussion: { label: 'Discussions', icon: MessageSquare, to: '/discussion', search: {} },
  map: { label: 'Localiser', icon: MapPin, to: '/map', search: {} },
  rides: { label: 'Parcours', icon: Route, to: '/parcours', search: {} },
  garage: { label: 'Garage', icon: Bike, to: '/vehicules', search: {} },
  rasso: { label: 'Rassos', icon: UsersRound, to: '/rasso', search: {} },
  media: { label: 'Médias', icon: Image, to: '/medias', search: {} },
} as const;

type Shortcut = keyof typeof shortcuts;
const defaults: Shortcut[] = ['record', 'plan'];
const shortcutIds = Object.keys(shortcuts) as Shortcut[];

function HomeFavorites({ userId }: { userId: string }) {
  const key = 'mybike:home-favorites:' + userId;
  const [favorites, setFavorites] = useState(defaults);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (Array.isArray(saved)) setFavorites([...new Set(saved.filter((id): id is Shortcut => shortcutIds.includes(id)))]);
    } catch { /* Use the default shortcuts. */ }
  }, [key]);

  return <section className="grid gap-2" aria-label="Raccourcis favoris">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">Mes favoris</h2>
      <Popover>
        <PopoverTrigger asChild><Button size="sm" variant="outline" className="glass-panel"><Star /> Personnaliser</Button></PopoverTrigger>
        <PopoverContent align="end" className="grid max-h-[55dvh] gap-1 overflow-y-auto">
          {shortcutIds.map(id => <label key={id} className="flex min-h-10 items-center gap-3 rounded-lg px-2 text-sm">
            <input type="checkbox" checked={favorites.includes(id)} onChange={event => {
              const next = event.target.checked ? [...favorites, id] : favorites.filter(value => value !== id);
              setFavorites(next);
              try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the current selection. */ }
            }} />
            {shortcuts[id].label}
          </label>)}
        </PopoverContent>
      </Popover>
    </div>
    <div className="home-actions">
      {favorites.map(id => {
        const { label, icon: Icon, to, search } = shortcuts[id];
        return <Link key={id} className="home-action glass-panel" to={to} search={search}>
          <span className="home-action-icon"><Icon size={20} aria-hidden="true" /></span>
          <span>{label}</span><ArrowRight size={16} aria-hidden="true" />
        </Link>;
      })}
    </div>
  </section>;
}

export function HomePage() {
  const { firstName, user } = useCrew();
  const photo = useProfilePhoto(user?.id);
  return (
    <CrewShell tab="Accueil">
      <div className="home-layout">
        <section className={`home-hero ${photo ? 'has-profile-hero' : ''}`}>
          <img className="home-hero-scene" src="/mybike-enduro.jpg" alt="" fetchPriority="high" />
          {photo && <img className="home-hero-profile" src={photo} alt="" />}
          <h1 className="page-title">Bienvenue sur MYbike{firstName ? ', ' + firstName : ''} !</h1>
        </section>
        <HomeFavorites key={user?.id ?? "demo"} userId={user?.id ?? "demo"} />
        <Weather demo={!user} />
      </div>
    </CrewShell>
  );
}
