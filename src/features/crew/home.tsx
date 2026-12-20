import { CrewShell, useProfilePhoto } from './shell';
import { useCrew } from './context';
import { Weather } from './weather';
import { Link } from '@tanstack/react-router';
import { ArrowRight, CircleDot, Navigation } from 'lucide-react';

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
        <div className="home-actions" aria-label="Actions rapides">
          <Link className="home-action glass-panel" to="/parcours" search={{ record: true }}>
            <span className="home-action-icon"><CircleDot size={20} aria-hidden="true" /></span>
            <span>Enregistrer une sortie</span><ArrowRight size={16} aria-hidden="true" />
          </Link>
          <Link className="home-action glass-panel" to="/map" search={{ plan: true }}>
            <span className="home-action-icon"><Navigation size={19} aria-hidden="true" /></span>
            <span>Préparer un itinéraire</span><ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <Weather demo={!user} />
      </div>
    </CrewShell>
  );
}
