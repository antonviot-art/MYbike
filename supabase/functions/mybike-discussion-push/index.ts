import { createClient } from 'npm:@supabase/supabase-js@2.90.1';
import webpush from 'npm:web-push@3.6.7';

const site = 'https://mybikee.onrender.com';
const url = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const cors = {
  'Access-Control-Allow-Origin': site,
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function endpointIsSupported(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const endpoint = new URL(value);
    return endpoint.protocol === 'https:' && !endpoint.port && !endpoint.username && !endpoint.password &&
      (endpoint.hostname === 'fcm.googleapis.com' || endpoint.hostname === 'updates.push.services.mozilla.com' ||
        endpoint.hostname.endsWith('.push.apple.com'));
  } catch { return false; }
}

async function keys() {
  const { data: existing, error } = await admin.from('mybike_push_keys').select('public_key,private_key').eq('id', true).maybeSingle();
  if (error) throw error;
  if (existing) return existing;
  const generated = webpush.generateVAPIDKeys();
  const { error: insertError } = await admin.from('mybike_push_keys')
    .upsert({ id: true, public_key: generated.publicKey, private_key: generated.privateKey }, { onConflict: 'id', ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { data, error: readError } = await admin.from('mybike_push_keys').select('public_key,private_key').eq('id', true).single();
  if (readError) throw readError;
  return data;
}

Deno.serve(async request => {
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'method' }, 405);
  const authorization = request.headers.get('authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return reply({ error: 'auth' }, 401);
  try {
    const { data, error } = await admin.auth.getUser(authorization.slice(7));
    const user = data.user;
    if (error || !user || user.is_anonymous) return reply({ error: 'auth' }, 401);
    const raw = await request.text();
    if (raw.length > 6000) return reply({ error: 'input' }, 400);
    const body = JSON.parse(raw);
    if (!body || typeof body !== 'object') return reply({ error: 'input' }, 400);
    const room = body.room;
    if (typeof room !== 'string' || room.length > 120 || !(room === 'general' || room.startsWith('region:') || (room.startsWith('room:') && uuid.test(room.slice(5))))) return reply({ error: 'room' }, 400);
    const scoped = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authorization } }, auth: { persistSession: false },
    });
    const allowed = await scoped.rpc('mybike_can_use_room', { room_key: room });
    if (allowed.error || allowed.data !== true) return reply({ error: 'access' }, 403);

    if (body.action === 'status') {
      let enabled = false;
      if (endpointIsSupported(body.endpoint)) {
        const { data, error } = await admin.from('mybike_push_subscriptions').select('user_id')
          .eq('user_id', user.id).eq('room', room).eq('endpoint', body.endpoint).maybeSingle();
        if (error) throw error;
        enabled = Boolean(data);
      }
      return reply({ publicKey: (await keys()).public_key, enabled });
    }
    if (body.action === 'subscribe' || body.action === 'unsubscribe') {
      const endpoint = body.endpoint;
      if (!endpointIsSupported(endpoint)) return reply({ error: 'unsupported-endpoint' }, 400);
      if (body.action === 'unsubscribe') {
        const { error } = await admin.from('mybike_push_subscriptions').delete().eq('user_id', user.id).eq('room', room).eq('endpoint', endpoint);
        if (error) throw error;
      } else {
        const { p256dh, auth } = body;
        if (!/^[\w-]{87}$/.test(p256dh ?? '') || !/^[\w-]{22}$/.test(auth ?? '')) return reply({ error: 'keys' }, 400);
        const { error } = await admin.from('mybike_push_subscriptions').upsert({ user_id: user.id, room, endpoint, p256dh, auth });
        if (error) throw error;
      }
      return reply({ ok: true });
    }
    if (body.action === 'test') {
      if (!endpointIsSupported(body.endpoint)) return reply({ error: 'unsupported-endpoint' }, 400);
      const cutoff = new Date(Date.now() - 60000).toISOString();
      const { data: target, error } = await admin.from('mybike_push_subscriptions')
        .update({ last_test_at: new Date().toISOString() })
        .eq('user_id', user.id).eq('room', room).eq('endpoint', body.endpoint)
        .or('last_test_at.is.null,last_test_at.lt.' + cutoff).select('endpoint,p256dh,auth').maybeSingle();
      if (error) throw error;
      if (!target) return reply({ error: 'test-cooldown-or-disabled' }, 429);
      const pair = await keys();
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify({ type: 'test', tag: 'mybike-test' }),
          { TTL: 120, timeout: 5000, vapidDetails: { subject: site, publicKey: pair.public_key, privateKey: pair.private_key } },
        );
      } catch (error) {
        if (error?.statusCode === 404 || error?.statusCode === 410) {
          await admin.from('mybike_push_subscriptions').delete().eq('user_id', user.id).eq('endpoint', target.endpoint);
          return reply({ error: 'subscription-expired' }, 410);
        }
        throw error;
      }
      return reply({ ok: true });
    }
    if (body.action !== 'message' || !uuid.test(String(body.id))) return reply({ error: 'input' }, 400);
    const { data: record, error: recordError } = await admin.from('group_records').select('author_id,kind,payload,created_at').eq('id', body.id).maybeSingle();
    if (recordError) throw recordError;
    if (!record || record.author_id !== user.id || record.kind !== 'message' || record.payload?.room !== room ||
        record.payload?.roomCover || Date.now() - Date.parse(record.created_at) > 5 * 60000) return reply({ error: 'message' }, 403);
    const { data: recipients, error: recipientError } = await admin.from('mybike_push_subscriptions')
      .select('user_id,endpoint,p256dh,auth').eq('room', room).neq('user_id', user.id);
    if (recipientError) throw recipientError;
    if (!recipients.length) return reply({ sent: 0 });
    let allowedRecipients = recipients;
    if (room.startsWith('room:')) {
      const { data: members, error } = await admin.from('mybike_room_members').select('user_id').eq('room_id', room.slice(5));
      if (error) throw error;
      const ids = new Set(members.map(member => member.user_id));
      allowedRecipients = recipients.filter(recipient => ids.has(recipient.user_id));
    }
    const { error: deliveryError } = await admin.from('mybike_push_delivery').insert({ message_id: body.id });
    if (deliveryError?.code === '23505') return reply({ sent: 0 });
    if (deliveryError) throw deliveryError;
    const pair = await keys();
    let sent = 0;
    for (let offset = 0; offset < allowedRecipients.length; offset += 12) {
      await Promise.all(allowedRecipients.slice(offset, offset + 12).map(async recipient => {
        if (!endpointIsSupported(recipient.endpoint)) return;
        try {
          await webpush.sendNotification(
            { endpoint: recipient.endpoint, keys: { p256dh: recipient.p256dh, auth: recipient.auth } },
            JSON.stringify({ title: 'MYbike', body: 'Nouveau message dans Discussion', url: '/discussion', tag: 'mybike:' + room }),
            { TTL: 3600, timeout: 5000, vapidDetails: { subject: site, publicKey: pair.public_key, privateKey: pair.private_key } },
          );
          sent++;
        } catch (error) {
          if (error?.statusCode === 404 || error?.statusCode === 410) {
            await admin.from('mybike_push_subscriptions').delete().eq('user_id', recipient.user_id).eq('endpoint', recipient.endpoint);
          }
        }
      }));
    }
    return reply({ sent });
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
});