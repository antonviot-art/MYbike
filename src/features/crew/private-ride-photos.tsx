import { useEffect, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { resizePhoto } from './photo-crop';

async function photoStore<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('mybike-ride-photos', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('photos');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('photos', mode);
      const operation = request(transaction.objectStore('photos'));
      transaction.oncomplete = () => resolve(operation.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

export function PrivateRidePhotos({ owner, rideId }: { owner: string; rideId: string }) {
  const key = owner + ':' + rideId;
  const [photos, setPhotos] = useState<Blob[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void photoStore('readonly', store => store.get(key)).then(value => {
      if (!active) return;
      setPhotos(Array.isArray(value) ? value : []);
      setLoaded(true);
    }).catch(() => { if (active) toast.error('Le stockage des photos sur cet appareil est indisponible.'); });
    return () => { active = false; };
  }, [key]);
  useEffect(() => {
    const urls = photos.map(file => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [photos]);

  async function add(files: File[]) {
    if (saving || !loaded || !files.length) return;
    if (photos.length + files.length > 24) { toast.error('Une sortie privée peut contenir jusqu’à 24 photos.'); return; }
    setSaving(true);
    try {
      const next = photos.slice();
      for (const file of files) next.push(await resizePhoto(file, 1600));
      await photoStore('readwrite', store => store.put(next, key));
      setPhotos(next);
      toast.success('Photos ajoutées à ta sortie.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Impossible de sauvegarder les photos sur cet appareil.');
    } finally { setSaving(false); }
  }

  return <>
    <Button asChild variant="outline" className="justify-self-start"><label className="cursor-pointer">
      <ImagePlus /> {saving ? 'Ajout en cours…' : 'Ajouter des photos'}
      <input className="sr-only" aria-label="Ajouter des photos à la sortie privée" type="file" multiple accept="image/*,.heic,.heif" disabled={!loaded || saving} onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        void add(files);
      }} />
    </label></Button>
    <p className="text-sm text-muted-foreground">Les photos de cette sortie privée restent sur cet appareil.</p>
    {previews.length > 0 && <div className="media-grid">{previews.map((url, index) => <img key={url} src={url} className="media-photo" loading="lazy" alt={'Photo de la sortie ' + (index + 1)} />)}</div>}
  </>;
}
