import { useEffect, useState } from 'react';
import { Bell, BellOff, CloudSun } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { supabase } from '@/integrations/supabase/client';

import { socialCall } from './social';
import { frenchRegions } from './regions';

const functionName = 'mybike-discussion-push';
class PushSessionError extends Error {}
class PushSubscriptionExpired extends Error {}

export async function publishMessageNotification(room: string, id: string) {
  await pushAction(room, 'message', { id });
}

async function pushAction<T>(room: string, action: string, details?: Record<string, unknown>) {
  let session = (await supabase.auth.getSession()).data.session;
  if (!session) throw new PushSessionError('Ta session a expiré. Reconnecte-toi pour activer les notifications.');
  const send = (token: string) => supabase.functions.invoke<T>(functionName, {
    headers: { Authorization: 'Bearer ' + token },
    body: { room, action, ...details },
  });
  let result = await send(session.access_token);
  if (result.error?.context?.status === 401) {
    session = (await supabase.auth.refreshSession()).data.session;
    if (!session) throw new PushSessionError('Ta session a expiré. Reconnecte-toi pour activer les notifications.');
    result = await send(session.access_token);
  }
  if (result.error || !result.data) {
    if (result.error?.context?.status === 401) throw new PushSessionError('Ta session a expiré. Reconnecte-toi pour activer les notifications.');
    if (result.error?.context?.status === 429) throw new Error('Attends une minute avant de relancer le test.');
    if (result.error?.context?.status === 410) throw new PushSubscriptionExpired('L’abonnement a expiré. Réactive les notifications de cette discussion.');
    if (result.error?.context?.status === 403) throw new Error('Les alertes de cette discussion ne sont pas accessibles à ton compte.');
    throw new Error('Le service de notifications ne répond pas. Réessaie dans un instant.');
  }
  return result.data;
}

function applicationKey(value: string) {
  const padded = value + '='.repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
}

export function DiscussionPush({ room, onEnabled }: { room: string; onEnabled?: () => void }) {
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
    if (busy) return;
    setBusy(true);
    try {
      if (!config?.enabled && await Notification.requestPermission() !== 'granted') {
        toast.info('Autorise les notifications dans les réglages de ton téléphone.');
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration('/');
      if (!registration?.active) throw new Error('Rouvre MYbike pour terminer son installation.');
      let subscription = await registration.pushManager.getSubscription();
      const settings = config ?? await pushAction<{ publicKey: string; enabled: boolean }>(room, 'status', { endpoint: subscription?.endpoint });
      if (settings.enabled && !onEnabled) {
        if (subscription) await pushAction(room, 'unsubscribe', { endpoint: subscription.endpoint });
        toast.success('Notifications coupées pour cette discussion.');
      } else {
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(settings.publicKey) });
        const saved = subscription.toJSON();
        await pushAction(room, 'subscribe', { endpoint: subscription.endpoint, ...saved.keys });
        toast.success('Notifications activées pour cette discussion.');
      }
      const enabled = onEnabled ? true : !settings.enabled;
      setConfig({ ...settings, enabled });
      if (enabled) onEnabled?.();
    } catch (error) {
      if (error instanceof PushSessionError) {
        toast.error(error.message, {
          duration: 10000,
          action: { label: 'Se reconnecter', onClick: () => {
            void supabase.auth.signOut({ scope: 'local' }).then(({ error }) => {
              if (error) toast.error('Impossible de fermer cette session. Réessaie depuis les paramètres.');
            }).catch(() => toast.error('Impossible de fermer cette session.'));
          } },
        });
      } else toast.error(error instanceof Error ? error.message : 'Impossible de modifier les notifications.');
    } finally { setBusy(false); }
  }

  async function sendTest() {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) throw new Error('Active les notifications sur cet appareil.');
      await pushAction(room, 'test', { endpoint: subscription.endpoint });
      toast.success('Notification de test envoyée à cet appareil.');
    } catch (error) {
      if (error instanceof PushSubscriptionExpired) {
        const registration = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
        const expired = await registration?.pushManager.getSubscription().catch(() => null);
        await expired?.unsubscribe().catch(() => false);
        setConfig(previous => previous && { ...previous, enabled: false });
      }
      toast.error(error instanceof Error ? error.message : 'Le test a échoué.');
    } finally { setBusy(false); }
  }

  if (config?.enabled && !onEnabled) return <Popover>
    <PopoverTrigger asChild>
      <Button type="button" size="icon" variant="ghost" aria-label="Notifications actives pour cette discussion"><Bell /></Button>
    </PopoverTrigger>
    <PopoverContent align="end" className="grid gap-2">
      <strong>Alertes de cette discussion</strong>
      <Button size="sm" disabled={busy} onClick={() => void sendTest()}>Envoyer une notification de test</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void toggle()}>Désactiver les alertes</Button>
    </PopoverContent>
  </Popover>;
  return <Button type="button" size={onEnabled ? "sm" : "icon"} variant={onEnabled ? "default" : "ghost"} aria-pressed={config?.enabled ?? false}
    aria-label={config?.enabled ? 'Couper les notifications de cette discussion' : 'Activer les notifications de cette discussion'}
    disabled={busy || supported === undefined} onClick={() => {
      if (!supported) { toast.info('Sur iPhone, ouvre MYbike depuis son icône sur l’écran d’accueil.'); return; }
      void toggle();
    }}>
    {config?.enabled ? <Bell /> : <BellOff />}{onEnabled && "Activer les notifications"}
  </Button>;
}
export function WeatherAlerts() {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator &&
    'PushManager' in window && 'Notification' in window;

  useEffect(() => {
    if (!supported) return;
    let active = true;
    void navigator.serviceWorker.getRegistration('/').then(async registration => {
      const subscription = await registration?.pushManager.getSubscription();
      return subscription
        ? (await pushAction<{ enabled: boolean }>('general', 'weather-status', { endpoint: subscription.endpoint })).enabled
        : false;
    }).then(value => { if (active) setEnabled(value); }).catch(() => {});
    return () => { active = false; };
  }, [supported]);

  async function toggle() {
    setBusy(true);
    try {
      if (!supported) throw new Error('Ouvre MYbike depuis son icône sur l’écran d’accueil.');
      if (!enabled && await Notification.requestPermission() !== 'granted') throw new Error('Autorise les notifications sur cet appareil.');
      const registration = await navigator.serviceWorker.getRegistration('/');
      if (!registration?.active) throw new Error('Rouvre MYbike pour terminer son installation.');
      let subscription = await registration.pushManager.getSubscription();
      const settings = await pushAction<{ enabled: boolean; publicKey: string }>('general', 'weather-status', { endpoint: subscription?.endpoint });
      if (settings.enabled && subscription) {
        await pushAction('general', 'weather-unsubscribe', { endpoint: subscription.endpoint });
        setEnabled(false);
        toast.success('Conseils météo désactivés.');
        return;
      }
      if (!navigator.geolocation) throw new Error('La localisation est indisponible sur cet appareil.');
      const { coords } = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000, maximumAge: 300000 });
      }).catch(() => { throw new Error('Autorise la localisation pour choisir ta zone météo.'); });
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(settings.publicKey) });
      await pushAction('general', 'weather-subscribe', {
        endpoint: subscription.endpoint, ...subscription.toJSON().keys,
        latitude: Math.round(coords.latitude * 10) / 10, longitude: Math.round(coords.longitude * 10) / 10,
      });
      setEnabled(true);
      toast.success('Conseils météo activés sur cet appareil.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Impossible de modifier les conseils météo.');
    } finally { setBusy(false); }
  }

  return <div className="grid gap-1">
    <Button type="button" variant="outline" aria-pressed={enabled ?? false} disabled={busy} onClick={() => void toggle()}>
      <CloudSun /> {busy ? 'Mise à jour…' : enabled ? 'Couper les conseils météo' : 'Activer les conseils météo'}
    </Button>
    <p className="text-xs text-muted-foreground">Au plus un rappel le matin. MYbike utilise une zone approximative autour de ta position au moment de l&rsquo;activation.</p>
  </div>;
}

export function NotificationTestButton({ region }: { region: unknown }) {
  const [busy, setBusy] = useState(false);

  async function sendTest() {
    setBusy(true);
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        throw new Error('Sur iPhone, ouvre MYbike depuis son icône sur l’écran d’accueil.');
      }
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      const inactive = 'Active les alertes dans Discussions sur cet appareil, puis relance le test.';
      if (Notification.permission !== 'granted' || !subscription) throw new Error(inactive);

      const endpoint = subscription.endpoint;
      const isEnabled = async (room: string) => {
        const status = await pushAction<{ enabled: boolean }>(room, 'status', { endpoint });
        return status.enabled;
      };

      let target = await isEnabled('general') ? 'general' : undefined;
      if (!target && typeof region === 'string' && frenchRegions.includes(region) && await isEnabled('region:' + region)) {
        target = 'region:' + region;
      }
      if (!target) {
        const rooms = await socialCall('mybike_rooms_list', {});
        for (const { id } of rooms) {
          const room = 'room:' + id;
          if (await isEnabled(room)) {
            target = room;
            break;
          }
        }
      }
      if (!target) throw new Error(inactive);

      try {
        await pushAction(target, 'test', { endpoint });
      } catch (error) {
        if (error instanceof PushSubscriptionExpired) {
          await subscription.unsubscribe().catch(() => false);
          throw new Error('L’abonnement a expiré. Réactive les alertes dans Discussions et relance le test.');
        }
        throw error;
      }
      toast.success('Notification de test envoyée. Regarde le centre de notifications de cet appareil.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Le test a échoué.');
    } finally {
      setBusy(false);
    }
  }

  return <Button type="button" variant="outline" disabled={busy} onClick={() => void sendTest()}>
    <Bell /> {busy ? 'Envoi en cours…' : 'Envoyer une notification de test'}
  </Button>;
}

export function AllDiscussionAlerts({ rooms }: { rooms: string[] }) {
  const [busy, setBusy] = useState(false);

  async function change(enabled: boolean) {
    if (busy) return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      toast.info('Sur iPhone, ouvre MYbike depuis son icône sur l’écran d’accueil.');
      return;
    }
    setBusy(true);
    try {
      if (enabled && await Notification.requestPermission() !== 'granted') {
        toast.info('Autorise les notifications dans les réglages du téléphone.');
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration('/');
      if (!registration?.active) throw new Error('Rouvre MYbike pour terminer son installation.');
      let subscription = await registration.pushManager.getSubscription();
      if (enabled && !subscription) {
        const settings = await pushAction<{ publicKey: string }>('general', 'status');
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: applicationKey(settings.publicKey),
        });
      }
      if (!subscription) {
        toast.info('Les alertes sont déjà coupées sur cet appareil.');
        return;
      }
      const details = { endpoint: subscription.endpoint, ...subscription.toJSON().keys };
      let updated = 0;
      for (const room of rooms) {
        try {
          await pushAction(room, enabled ? 'subscribe' : 'unsubscribe', details);
          updated++;
        } catch { /* Continue with the remaining discussions. */ }
      }
      if (updated === rooms.length) toast.success(enabled ? 'Alertes activées pour toutes tes discussions actuelles.' : 'Alertes coupées pour toutes tes discussions actuelles.');
      else toast.error(updated + '/' + rooms.length + ' discussions mises à jour. Réessaie dans un instant.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Impossible de modifier les alertes.');
    } finally { setBusy(false); }
  }

  return <Popover>
    <PopoverTrigger asChild><Button variant="outline" className="glass-panel" size="icon" aria-label="Alertes de toutes les discussions"><Bell /></Button></PopoverTrigger>
    <PopoverContent align="end" className="grid gap-2">
      <strong>Alertes de discussion</strong>
      <p className="text-sm text-muted-foreground">Pour toutes tes discussions actuelles, sur cet appareil.</p>
      <Button size="sm" disabled={busy} onClick={() => void change(true)}>Tout activer</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change(false)}>Tout couper</Button>
    </PopoverContent>
  </Popover>;
}

export function NotificationWelcome({ userId }: { userId: string }) {
  const key = 'mybike:notification-welcome:' + userId;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!('Notification' in window) || !('PushManager' in window) || Notification.permission === 'denied') return;
    try { setVisible(localStorage.getItem(key) !== 'seen'); } catch { setVisible(true); }
  }, [key]);

  function dismiss() {
    try { localStorage.setItem(key, 'seen'); } catch { /* Dismiss for this visit. */ }
    setVisible(false);
  }

  return visible ? <aside className="fixed inset-x-4 bottom-24 z-40 mx-auto grid max-w-sm gap-2 rounded-xl border bg-card p-4 shadow-lg">
    <strong>Reçois les messages de MYbike</strong>
    <p className="text-sm text-muted-foreground">Active les alertes du chat général sur ce téléphone. Pour un groupe privé, utilise sa cloche dans Discussion.</p>
    <div className="flex flex-wrap gap-2">
      <DiscussionPush room="general" onEnabled={dismiss} />
      <Button size="sm" variant="ghost" onClick={dismiss}>Plus tard</Button>
    </div>
  </aside> : null;
}