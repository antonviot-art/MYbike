import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';

const functionName = 'mybike-discussion-push';

export async function publishMessageNotification(room: string, id: string) {
  await supabase.functions.invoke(functionName, { body: { action: 'message', room, id } });
}

async function pushAction<T>(room: string, action: string, details?: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke<T>(functionName, { body: { room, action, ...details } });
  if (error || !data) throw new Error('Le service de notifications est momentanément indisponible.');
  return data;
}

function applicationKey(value: string) {
  const padded = value + '='.repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
}

export function DiscussionPush({ room }: { room: string }) {
  const [config, setConfig] = useState<{ publicKey: string; enabled: boolean }>();
  const [supported, setSupported] = useState<boolean>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    const available = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setSupported(available);
    if (!available) return;
    void navigator.serviceWorker.getRegistration('/').then(async registration => {
      const subscription = await registration?.pushManager.getSubscription();
      return pushAction<{ publicKey: string; enabled: boolean }>(room, 'status', { endpoint: subscription?.endpoint });
    }).then(next => { if (current) setConfig(next); }).catch(() => {});
    return () => { current = false; };
  }, [room]);

  async function toggle() {
    if (!config || busy) return;
    setBusy(true);
    try {
      if (!config.enabled && await Notification.requestPermission() !== 'granted') {
        toast.info('Autorise les notifications dans les réglages de ton téléphone.');
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration('/');
      if (!registration?.active) throw new Error('Rouvre MYbike pour terminer son installation.');
      let subscription = await registration.pushManager.getSubscription();
      if (config.enabled) {
        if (subscription) await pushAction(room, 'unsubscribe', { endpoint: subscription.endpoint });
        toast.success('Notifications coupées pour cette discussion.');
      } else {
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(config.publicKey) });
        const saved = subscription.toJSON();
        await pushAction(room, 'subscribe', { endpoint: subscription.endpoint, ...saved.keys });
        toast.success('Notifications activées pour cette discussion.');
      }
      setConfig({ ...config, enabled: !config.enabled });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Impossible de modifier les notifications.');
    } finally { setBusy(false); }
  }

  return <Button type="button" size="icon" variant="ghost" aria-pressed={config?.enabled ?? false}
    aria-label={config?.enabled ? 'Couper les notifications de cette discussion' : 'Activer les notifications de cette discussion'}
    disabled={busy || supported === undefined} onClick={() => {
      if (!supported) { toast.info('Sur iPhone, ouvre MYbike depuis son icône sur l’écran d’accueil.'); return; }
      if (!config) { toast.info('Les notifications sont indisponibles. Rouvre la discussion pour réessayer.'); return; }
      void toggle();
    }}>
    {config?.enabled ? <Bell /> : <BellOff />}
  </Button>;
}