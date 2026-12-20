import { readFileSync } from 'fs';
import type { Bus } from './bus';
import type { Db } from './db';
import type { mapAlert } from './repo';

type Alert = ReturnType<typeof mapAlert>;

/** Alert types that get an FCM push to the owner's and every caregiver's phone. */
export const PUSH_TYPES = new Set(['SOS', 'FALL', 'STRAP_OPEN', 'MISSED_CALL', 'ZONE_LEFT', 'ZONE_UNSAFE']);
/** Plain events (not alerts) that also push. */
export const PUSH_EVENT_TYPES = new Set(['BATTERY_LOW']);
/** Android notification channel the app creates. */
export const ANDROID_CHANNEL = 'bindu_alerts';
/** Only items created this recently are pushed (outbox/ack updates re-publish older alerts). */
const MAX_AGE_MS = 10 * 60_000;

export interface PushMessage {
  title: string;
  body: string;
  /** FCM data payload (string values only); the app opens /devices/<deviceId> on tap. */
  data: Record<string, string>;
  /** Collapse key / Android tag so repeats of one alert replace each other. */
  tag: string;
}

export interface PushSender {
  /** Returns the tokens FCM reported as invalid or unregistered (to delete). */
  send(tokens: string[], msg: PushMessage): Promise<{ invalid: string[] }>;
}

const INVALID_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

/**
 * FCM sender via firebase-admin, or null (push disabled) when no service-account file is set.
 * firebase-admin is loaded only when push is enabled.
 */
export async function createFcmSender(serviceAccountFile: string): Promise<PushSender | null> {
  if (!serviceAccountFile) {
    console.log('push: disabled');
    return null;
  }
  let projectId = 'unknown';
  try { projectId = String(JSON.parse(readFileSync(serviceAccountFile, 'utf8')).project_id || 'unknown'); } catch { /* cert() below reports the real problem */ }
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getMessaging } = await import('firebase-admin/messaging');
  const messaging = getMessaging(initializeApp({ credential: cert(serviceAccountFile) }, 'bindu-push'));
  console.log(`push: FCM enabled (project ${projectId})`);
  return {
    async send(tokens, msg) {
      const r = await messaging.sendEachForMulticast({
        tokens,
        notification: { title: msg.title, body: msg.body },
        data: msg.data,
        android: { priority: 'high', collapseKey: msg.tag, notification: { channelId: ANDROID_CHANNEL, sound: 'default', tag: msg.tag } },
        apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default' } } },
      });
      const invalid: string[] = [];
      r.responses.forEach((x, i) => {
        if (x.error && INVALID_CODES.has(x.error.code)) invalid.push(tokens[i]);
        else if (x.error) console.warn('[push] send failed:', x.error.code, x.error.message);
      });
      return { invalid };
    },
  };
}

const TITLES: Record<string, string> = { SOS: 'SOS', FALL: 'Possible fall', STRAP_OPEN: 'Watch removed', BATTERY_LOW: 'Low battery', MISSED_CALL: 'Missed call', CALL_RINGING: 'Incoming call', ZONE_LEFT: 'Left safe zone', ZONE_UNSAFE: 'Entered unsafe zone' };

/** Alert row or a plain event (BATTERY_LOW); alert_id is set only for alerts. */
export interface PushSource { id: number; device_id: string; event_id?: string; type: string; value?: number | null; zone?: string | null }

export function pushMessageFor(src: PushSource | Alert, deviceName: string, isAlert = true): PushMessage {
  const body = src.type === 'CALL_RINGING' ? `${deviceName} is calling you`
    : src.type === 'MISSED_CALL' ? `${deviceName} tried to call you`
    : src.type === 'FALL' ? `${deviceName}: possible fall detected. Please check now.`
    : src.type === 'STRAP_OPEN' ? `${deviceName}: watch strap opened / watch removed. Please check.`
    : src.type === 'BATTERY_LOW' ? `${deviceName}: battery low${src.value != null ? ` (${src.value}%)` : ''}. Please charge the watch.`
    : src.type === 'ZONE_LEFT' ? `${deviceName} left the safe zone "${src.zone ?? ''}". Please check now.`
    : src.type === 'ZONE_UNSAFE' ? `${deviceName} entered the unsafe zone "${src.zone ?? ''}". Please check now.`
    : `${deviceName} pressed SOS. Please check now.`;
  const data: Record<string, string> = { device_id: src.device_id, deviceId: src.device_id, type: src.type };
  if (src.event_id) data.eventId = src.event_id;
  if (isAlert) { data.alert_id = String(src.id); data.alertId = String(src.id); }
  return { title: `Bindu: ${TITLES[src.type] ?? src.type}`, body, data, tag: `${isAlert ? 'alert' : 'event'}-${src.id}` };
}

/**
 * Sends one push per new open SOS / FALL / STRAP_OPEN / MISSED_CALL alert and per BATTERY_LOW event to every
 * registered phone of the device owner and all its shared caregivers (caregiver_devices holds both roles).
 * Best-effort, fire-and-forget off the bus: it never blocks or fails the event response or the SMS outbox.
 * Returns an unsubscribe function. `onDone` (tests) is called after each send attempt.
 */
export function startPushNotifier(o: { db: Db; bus: Bus; sender: PushSender; onDone?: () => void }) {
  const q = o.db.query.bind(o.db) as Db['query'];
  const seen = new Set<string>();
  const handle = async (src: PushSource, isAlert: boolean) => {
    const names = await q('SELECT name FROM devices WHERE id = $1', [src.device_id]);
    const { rows } = await q(
      `SELECT p.token FROM push_tokens p JOIN caregiver_devices cd ON cd.caregiver_id = p.caregiver_id
       WHERE cd.device_id = $1`,
      [src.device_id],
    );
    const tokens = [...new Set(rows.map((r: { token: string }) => r.token))];
    if (!tokens.length) return;
    const { invalid } = await o.sender.send(tokens, pushMessageFor(src, names.rows[0]?.name || src.device_id, isAlert));
    for (const t of invalid) await q('DELETE FROM push_tokens WHERE token = $1', [t]);
  };
  const fire = (key: string, src: PushSource, isAlert: boolean) => {
    seen.add(key);
    if (seen.size > 1000) seen.delete(seen.values().next().value!);
    Promise.resolve().then(() => handle(src, isAlert)).catch((e) => console.error('[push]', e)).finally(() => o.onDone?.());
  };
  return o.bus.subscribe((m) => {
    if (m.kind === 'call') {
      // Wearer/watch started a call: ring the caregivers' phones even when the app is closed.
      const c = m.data as { device_id: string; state: string; initiator: string };
      if (c.state !== 'ringing' || c.initiator !== 'device') return;
      const id = Date.now();
      fire(`c${c.device_id}-${id}`, { id, device_id: c.device_id, type: 'CALL_RINGING' }, false);
    } else if (m.kind === 'alert') {
      const a = m.data as Alert;
      if (!PUSH_TYPES.has(a.type) || a.state !== 'open' || seen.has(`a${a.id}`)) return;
      if (!a.created_at || Date.now() - new Date(a.created_at).getTime() > MAX_AGE_MS) return;
      fire(`a${a.id}`, a, true);
    } else if (m.kind === 'event') {
      const e = m.data as { id: number; device_id: string; event_id: string; type: string; value: number | null; received_at: string | null };
      if (!PUSH_EVENT_TYPES.has(e.type) || seen.has(`e${e.id}`)) return;
      if (!e.received_at || Date.now() - new Date(e.received_at).getTime() > MAX_AGE_MS) return;
      fire(`e${e.id}`, e, false);
    }
  });
}
