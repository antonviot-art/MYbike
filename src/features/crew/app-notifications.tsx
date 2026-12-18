import { useState } from 'react';
import { Bell, BookOpen, Share2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { replayTutorialEvent } from './welcome-tutorial';

export function AppNotifications() {
  const [open, setOpen] = useState(false);

  async function shareApp() {
    const url = new URL('/', window.location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: 'MYbike', url });
      else {
        await navigator.clipboard.writeText(url);
        toast.success('Lien MYbike copié.');
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) toast.error('Impossible de partager le lien.');
    }
  }

  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button size="icon" variant="ghost" aria-label="Notifications et aide"><Bell /></Button>
    </PopoverTrigger>
    <PopoverContent align="end" sideOffset={8} className="w-80 max-w-[calc(100vw-2rem)]">
      <h2 className="mb-3 text-base font-semibold">Notifications et aide</h2>
      <div className="grid gap-2">
        <Button variant="outline" className="justify-start" onClick={() => {
          setOpen(false);
          window.dispatchEvent(new Event(replayTutorialEvent));
        }}><BookOpen /> Revoir le tutoriel</Button>
        <details className="rounded-md border p-2 text-sm">
          <summary className="cursor-pointer font-medium"><Smartphone size={16} className="mr-2 inline" aria-hidden="true" /> Ajouter à l’écran d’accueil</summary>
          <div className="mt-2 grid gap-2">
            <p><strong>iPhone</strong> · Dans Safari, touche Partager, puis Sur l’écran d’accueil. Active Ouvrir comme app web si l’option apparaît, puis touche Ajouter.</p>
            <p><strong>Android</strong> · Dans Chrome, touche ⋮ puis Ajouter à l’écran d’accueil ou Installer l’application, selon l’option proposée.</p>
          </div>
        </details>
        <details className="rounded-md border p-2 text-sm">
          <summary className="cursor-pointer font-medium">Recevoir les nouveaux messages</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Sur iPhone, ouvre MYbike depuis son icône sur l’écran d’accueil.</li>
            <li>Dans Discussion, ouvre le groupe qui t’intéresse.</li>
            <li>Touche la cloche du groupe et accepte les notifications du téléphone.</li>
            <li>Pour couper les alertes de ce groupe, touche à nouveau sa cloche.</li>
          </ol>
        </details>
        <Button variant="ghost" className="justify-start" onClick={() => void shareApp()}><Share2 /> Partager MYbike</Button>
      </div>
    </PopoverContent>
  </Popover>;
}