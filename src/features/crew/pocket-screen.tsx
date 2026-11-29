import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

export function PocketScreen({ open, onChange }: { open: boolean; onChange: (open: boolean) => void }) {
  const [dark, setDark] = useState(false);
  function close() {
    setDark(false);
    onChange(false);
  }
  return <>
    <Dialog open={open && !dark} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent>
        <DialogTitle>Écran noir · Mode poche</DialogTitle>
        <DialogDescription>Mets la luminosité au minimum. Si tu actives le mode économie d’énergie, vérifie que l’écran reste allumé. Garde MYbike ouvert et le téléphone déverrouillé pour enregistrer.</DialogDescription>
        <Button onClick={() => setDark(true)}>Continuer vers le mode poche</Button>
      </DialogContent>
    </Dialog>
    <Dialog open={open && dark} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent fullscreen hideCloseButton className="!bg-black">
        <DialogTitle className="sr-only">Mode poche</DialogTitle>
        <DialogDescription className="sr-only">L’enregistrement continue.</DialogDescription>
        <button type="button" className="absolute inset-x-0 bottom-0 mx-auto w-fit px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-xs text-zinc-500" onClick={close}>Quitter le mode poche</button>
      </DialogContent>
    </Dialog>
  </>;
}
