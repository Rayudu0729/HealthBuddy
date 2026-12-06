import type { Bus } from './bus';
import type { Db } from './db';
import type { mapAlert } from './repo';

type Alert = ReturnType<typeof mapAlert>;

/** Alert types that get an FCM push to the caregiver's phone. */
export const PUSH_TYPES = new Set(['SOS', 'FALL', 'MISSED_CALL']);
/** Only alerts created this recently are pushed (outbox/ack updates re-publish older alerts). */
const MAX_AGE_MS = 10 * 60_000;

export interface PushMessage {
  title: string;
  body: string;
  /** FCM data payload (string values only); the app opens /devices/<device_id> on tap. */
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
    console.log('[push] FIREBASE_SERVICE_ACCOUNT_FILE not set: push notifications disabled');
    return null;
  }
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getMessaging } = await import('firebase-admin/messaging');
  const messaging = getMessaging(initializeApp({ credential: cert(serviceAccountFile) }, 'bindu-push'));
  return {
    async send(tokens, msg) {
      const r = await messaging.sendEachForMulticast({
        tokens,
        notification: { title: msg.title, body: msg.body },
        data: msg.data,
        android: { priority: 'high', collapseKey: msg.tag, notification: { channelId: 'alerts', sound: 'default', tag: msg.tag } },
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

const TITLES: Record<string, string> = { SOS: 'SOS', FALL: 'Possible fall', MISSED_CALL: 'Missed call' };

export function pushMessageFor(alert: Alert, deviceName: string): PushMessage {
  const body = alert.type === 'MISSED_CALL' ? `${deviceName} tried to call you`
    : alert.type === 'FALL' ? `${deviceName}: possible fall detected. Please check now.`
    : `${deviceName} pressed SOS. Please check now.`;
  return {
    title: `Bindu: ${TITLES[alert.type] ?? alert.type}`,
    body,
    data: { device_id: alert.device_id, alert_id: String(alert.id), type: alert.type },
    tag: `alert-${alert.id}`,
  };
}

/**
 * Sends one push per new open SOS / FALL / MISSED_CALL alert to every phone of every caregiver of
 * that device. Listens on the bus, so it covers alerts from /events and from the call server.
 * Returns an unsubscribe function. `onDone` (tests) is called after each send attempt.
 */
export function startPushNotifier(o: { db: Db; bus: Bus; sender: PushSender; onDone?: () => void }) {
  const q = o.db.query.bind(o.db) as Db['query'];
  const seen = new Set<number>();
  const handle = async (alert: Alert) => {
    const names = await q('SELECT name FROM devices WHERE id = $1', [alert.device_id]);
    const { rows } = await q(
      `SELECT p.token FROM push_tokens p JOIN caregiver_devices cd ON cd.caregiver_id = p.caregiver_id
       WHERE cd.device_id = $1`,
      [alert.device_id],
    );
    const tokens = [...new Set(rows.map((r: { token: string }) => r.token))];
    if (!tokens.length) return;
    const { invalid } = await o.sender.send(tokens, pushMessageFor(alert, names.rows[0]?.name || alert.device_id));
    for (const t of invalid) await q('DELETE FROM push_tokens WHERE token = $1', [t]);
  };
  return o.bus.subscribe((m) => {
    if (m.kind !== 'alert') return;
    const a = m.data as Alert;
    if (!PUSH_TYPES.has(a.type) || a.state !== 'open' || seen.has(a.id)) return;
    if (!a.created_at || Date.now() - new Date(a.created_at).getTime() > MAX_AGE_MS) return;
    seen.add(a.id);
    if (seen.size > 1000) seen.delete(seen.values().next().value!);
    handle(a).catch((e) => console.error('[push]', e)).finally(() => o.onDone?.());
  });
}
