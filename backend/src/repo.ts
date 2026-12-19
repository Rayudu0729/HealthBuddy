import type { Db } from './db';

type Q = Db['query'];
const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string | Date).toISOString());
const num = (v: unknown): number | null => (v == null ? null : Number(v));
/** lat / lon / fix_age_s columns (events and alerts); all null when no GPS fix was attached. */
const location = (r: any) => ({ lat: num(r.lat), lon: num(r.lon), fix_age_s: num(r.fix_age_s) });

export function deviceStatus(lastSeen: Date | string | null, now = Date.now()): 'online' | 'stale' | 'offline' {
  if (!lastSeen) return 'offline';
  const age = now - new Date(lastSeen).getTime();
  return age < 2 * 60_000 ? 'online' : age < 10 * 60_000 ? 'stale' : 'offline';
}

const DEVICE_SQL = 'SELECT d.id, d.name, d.last_seen, d.battery, d.battery_at, d.language, d.wearer_age, d.notes FROM devices d';
export const LANGUAGES = ['en', 'hi', 'te'] as const;
export type Language = (typeof LANGUAGES)[number];
export const asLanguage = (v: unknown): Language => ((LANGUAGES as readonly unknown[]).includes(v) ? (v as Language) : 'en');

async function withOpenAlerts(q: Q, rows: any[]) {
  if (!rows.length) return [];
  const { rows: counts } = await q(
    "SELECT device_id, COUNT(*) AS n FROM alerts WHERE state = 'open' GROUP BY device_id",
  );
  const byId = new Map(counts.map((c) => [c.device_id, Number(c.n)]));
  const out = [];
  for (const r of rows) {
    const v = await latestVitals(q, r.id);
    // R3 live status: worn = last strap event (CLOSED = worn, OPEN = removed, none = unknown); last event = newest non-heartbeat.
    const strap = await q("SELECT type FROM events WHERE device_id = $1 AND type IN ('STRAP_OPEN','STRAP_CLOSED') ORDER BY id DESC LIMIT 1", [r.id]);
    const last = await q("SELECT type, received_at FROM events WHERE device_id = $1 AND type <> 'HEARTBEAT' ORDER BY id DESC LIMIT 1", [r.id]);
    out.push({
      worn: strap.rows[0] ? strap.rows[0].type === 'STRAP_CLOSED' : null,
      last_event: last.rows[0] ? { type: last.rows[0].type as string, at: iso(last.rows[0].received_at) } : null,
      id: r.id as string, name: r.name as string, last_seen: iso(r.last_seen), status: deviceStatus(r.last_seen),
      open_alerts: byId.get(r.id) ?? 0,
      battery: r.battery == null ? null : Number(r.battery), battery_at: iso(r.battery_at),
      language: asLanguage(r.language),
      age: r.wearer_age == null ? null : Number(r.wearer_age), notes: (r.notes as string | null) ?? null,
      vitals: v ? { hr: v.hr, spo2: v.spo2, measured_at: v.measured_at } : null,
    });
  }
  return out;
}

export async function getDevice(q: Q, id: string) {
  const { rows } = await q(`${DEVICE_SQL} WHERE d.id = $1`, [id]);
  return (await withOpenAlerts(q, rows))[0] ?? null;
}

export async function listDevices(q: Q, caregiverId: number) {
  const { rows } = await q(
    `${DEVICE_SQL} JOIN caregiver_devices cd ON cd.device_id = d.id WHERE cd.caregiver_id = $1 ORDER BY d.id`,
    [caregiverId],
  );
  return withOpenAlerts(q, rows);
}

export async function caregiverOwnsDevice(q: Q, caregiverId: number, deviceId: string) {
  const { rows } = await q('SELECT 1 FROM caregiver_devices WHERE caregiver_id = $1 AND device_id = $2', [caregiverId, deviceId]);
  return rows.length > 0;
}

export type Role = 'owner' | 'caregiver' | 'wearer';
/** Account-wide role (caregivers.role). */
export type AccountRole = 'caregiver' | 'wearer' | 'admin';
export const asAccountRole = (v: unknown): AccountRole => (v === 'wearer' || v === 'admin' ? v : 'caregiver');
export const asRole = (v: unknown): Role => (v === 'caregiver' || v === 'wearer' ? v : 'owner');

/** Caller's role on the device, or null when not linked to it. */
export async function caregiverRole(q: Q, caregiverId: number, deviceId: string): Promise<Role | null> {
  const { rows } = await q('SELECT role FROM caregiver_devices WHERE caregiver_id = $1 AND device_id = $2', [caregiverId, deviceId]);
  if (!rows[0]) return null;
  return asRole(rows[0].role);
}

/** True for the watch's owner or caregivers (not its wearer): may call, locate, change settings. */
export async function caregiverCanCare(q: Q, caregiverId: number, deviceId: string) {
  const role = await caregiverRole(q, caregiverId, deviceId);
  return role === 'owner' || role === 'caregiver';
}

// ---- audit log (R4) ----
export interface AuditEntry {
  actor?: { id: number; email: string; role: AccountRole } | null;
  action: string; deviceId?: string | null; target?: string | null; outcome?: 'ok' | 'denied' | 'failed'; ip?: string | null;
}
export async function writeAudit(q: Q, e: AuditEntry, at = new Date()) {
  await q('INSERT INTO audit_log (at, actor_id, actor_email, actor_role, action, device_id, target, outcome, ip) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [at, e.actor?.id ?? null, e.actor?.email ?? null, e.actor?.role ?? null, e.action, e.deviceId ?? null, e.target ?? null, e.outcome ?? 'ok', e.ip ?? null]);
}
export async function listAudit(q: Q, f: { limit: number; action?: string; from?: Date; to?: Date }) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.action) { args.push(f.action); where.push(`action = $${args.length}`); }
  if (f.from) { args.push(f.from); where.push(`at >= $${args.length}`); }
  if (f.to) { args.push(f.to); where.push(`at <= $${args.length}`); }
  args.push(f.limit);
  const { rows } = await q(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY at DESC, id DESC LIMIT $${args.length}`, args);
  return rows.map((r) => ({
    id: r.id as number, at: iso(r.at), actor_id: num(r.actor_id), actor_email: (r.actor_email as string | null) ?? null,
    actor_role: (r.actor_role as string | null) ?? null, action: r.action as string, device_id: (r.device_id as string | null) ?? null,
    target: (r.target as string | null) ?? null, outcome: r.outcome as string, ip: (r.ip as string | null) ?? null,
  }));
}

/** Emergency contacts in SMS order. */
export async function listContacts(q: Q, deviceId: string): Promise<{ name: string; phone: string }[]> {
  const { rows } = await q('SELECT name, phone FROM emergency_contacts WHERE device_id = $1 ORDER BY position, id', [deviceId]);
  return rows.map((r) => ({ name: r.name as string, phone: r.phone as string }));
}

/** SMS numbers for an alert of deviceId: its emergency contacts, else the phones of accounts linked
 *  to it, else the server fallback (CAREGIVER_SMS_TO) if set. */
export async function smsRecipients(q: Q, deviceId: string, fallback: string): Promise<string[]> {
  const phones = (await listContacts(q, deviceId)).map((c) => c.phone);
  if (phones.length) return phones;
  const { rows } = await q(
    `SELECT c.phone FROM caregiver_devices cd JOIN caregivers c ON c.id = cd.caregiver_id
     WHERE cd.device_id = $1 AND c.phone IS NOT NULL AND c.phone <> '' ORDER BY c.id`,
    [deviceId],
  );
  const linked = [...new Set(rows.map((r) => r.phone as string))];
  if (linked.length) return linked;
  return fallback ? [fallback] : [];
}

/** Queue one SMS (same text) per recipient for a new alert. */
export async function queueAlertSms(q: Q, alertId: number, deviceId: string, content: string, fallback: string) {
  const now = new Date();
  for (const to of await smsRecipients(q, deviceId, fallback)) {
    await q('INSERT INTO sms_outbox (alert_id, to_number, content, next_attempt_at) VALUES ($1,$2,$3,$4)', [alertId, to, content, now]);
  }
}

export async function caregiverDeviceIds(q: Q, caregiverId: number): Promise<string[]> {
  const { rows } = await q('SELECT device_id FROM caregiver_devices WHERE caregiver_id = $1', [caregiverId]);
  return rows.map((r) => r.device_id);
}

export function mapEvent(r: any) {
  return {
    id: r.id, device_id: r.device_id, event_id: r.event_id, type: r.type,
    value: r.value == null ? null : Number(r.value), mode: r.mode ?? null, source: r.source,
    device_ts: iso(r.device_ts), received_at: iso(r.received_at),
    ...location(r), direction: r.direction ?? null, detail: parseDetail(r.detail),
  };
}

function parseDetail(v: unknown): Record<string, unknown> | null {
  if (v == null) return null;
  try { return JSON.parse(String(v)); } catch { return null; }
}

/** Event history, newest first; optional filters (R3): types, received_at from / to (inclusive). */
export async function listEvents(q: Q, deviceId: string, limit: number, f: { types?: string[]; from?: Date; to?: Date } = {}) {
  const where = ['device_id = $1'];
  const args: unknown[] = [deviceId];
  if (f.types?.length) {
    where.push(`type IN (${f.types.map((t) => { args.push(t); return `$${args.length}`; }).join(',')})`);
  }
  if (f.from) { args.push(f.from); where.push(`received_at >= $${args.length}`); }
  if (f.to) { args.push(f.to); where.push(`received_at <= $${args.length}`); }
  args.push(limit);
  const { rows } = await q(`SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${args.length}`, args);
  return rows.map(mapEvent);
}

const ALERT_SQL = `SELECT a.*, c.email AS acked_by_email
  FROM alerts a
  LEFT JOIN caregivers c ON c.id = a.acknowledged_by`;

type Sms = { status: 'none' | 'pending' | 'sent' | 'failed'; attempts: number; last_error: string | null; sent_at: string | null; sent: number; total: number };
const NO_SMS: Sms = { status: 'none', attempts: 0, last_error: null, sent_at: null, sent: 0, total: 0 };

/** SMS state of one alert from its outbox rows (one per recipient). */
function aggregateSms(rows: any[]): Sms {
  if (!rows.length) return NO_SMS;
  const status = rows.some((r) => r.status === 'pending') ? 'pending' : rows.some((r) => r.status === 'sent') ? 'sent' : 'failed';
  const sentAt = rows.filter((r) => r.sent_at != null).map((r) => new Date(r.sent_at).getTime());
  const errored = rows.filter((r) => r.last_error != null).sort((a, b) => Number(b.id) - Number(a.id));
  return {
    status, attempts: Math.max(...rows.map((r) => Number(r.attempts ?? 0))),
    last_error: errored[0]?.last_error ?? null, sent_at: sentAt.length ? new Date(Math.min(...sentAt)).toISOString() : null,
    sent: rows.filter((r) => r.status === 'sent').length, total: rows.length,
  };
}

/** Alert rows -> alerts with SMS state (second query: a join would repeat an alert per recipient). */
async function withSms(q: Q, rows: any[]) {
  if (!rows.length) return [];
  const ids = rows.map((r) => Number(r.id));
  const { rows: sms } = await q(
    `SELECT id, alert_id, status, attempts, last_error, sent_at FROM sms_outbox WHERE alert_id IN (${ids.map((_, i) => '$' + (i + 1)).join(',')})`,
    ids,
  );
  const byAlert = new Map<number, any[]>();
  for (const s of sms) {
    const k = Number(s.alert_id);
    if (!byAlert.has(k)) byAlert.set(k, []);
    byAlert.get(k)!.push(s);
  }
  return rows.map((r) => mapAlert(r, aggregateSms(byAlert.get(Number(r.id)) ?? [])));
}

export function mapAlert(r: any, sms: Sms = NO_SMS) {
  return {
    id: r.id, device_id: r.device_id, event_id: r.event_id, type: r.type,
    value: r.value == null ? null : Number(r.value), source: r.source, state: r.state,
    created_at: iso(r.created_at), acknowledged_at: iso(r.acknowledged_at), acknowledged_by: r.acked_by_email ?? null,
    ...location(r), zone: (r.zone as string | null) ?? null,
    sms,
  };
}

export async function getAlert(q: Q, id: number) {
  const { rows } = await q(`${ALERT_SQL} WHERE a.id = $1`, [id]);
  return (await withSms(q, rows))[0] ?? null;
}

export async function getAlertByEvent(q: Q, deviceId: string, eventId: string) {
  const { rows } = await q(`${ALERT_SQL} WHERE a.device_id = $1 AND a.event_id = $2`, [deviceId, eventId]);
  return (await withSms(q, rows))[0] ?? null;
}

export async function listAlerts(q: Q, deviceId: string, limit: number) {
  const { rows } = await q(`${ALERT_SQL} WHERE a.device_id = $1 ORDER BY a.id DESC LIMIT $2`, [deviceId, limit]);
  return withSms(q, rows);
}

export function mapVoice(r: any) {
  return {
    id: r.id, device_id: r.device_id, transcript: r.transcript ?? null, reply: r.reply ?? null,
    error: r.error ?? null, action: r.action ?? 'none', created_at: iso(r.created_at),
  };
}

export async function insertVoice(q: Q, deviceId: string, v: { transcript: string | null; reply: string | null; error: string | null; action?: string }) {
  const { rows } = await q(
    'INSERT INTO voice_exchanges (device_id, transcript, reply, error, action, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [deviceId, v.transcript, v.reply, v.error, v.action ?? 'none', new Date()],
  );
  return mapVoice(rows[0]);
}

export async function listVoice(q: Q, deviceId: string, limit: number) {
  const { rows } = await q('SELECT * FROM voice_exchanges WHERE device_id = $1 ORDER BY id DESC LIMIT $2', [deviceId, limit]);
  return rows.map(mapVoice);
}

/** Server-generated event (e.g. CALL_STARTED / CALL_ENDED / MISSED_CALL / MCP_TOOL_CALL): no alert, no SMS. */
export async function insertServerEvent(q: Q, deviceId: string, type: string, value: number | null, eventId: string, direction: string | null = null,
  detail: Record<string, unknown> | null = null) {
  const now = new Date();
  const { rows } = await q(
    `INSERT INTO events (device_id, event_id, type, value, mode, source, device_ts, received_at, direction, detail)
     VALUES ($1,$2,$3,$4,NULL,'device',$5,$5,$6,$7) RETURNING *`,
    [deviceId, eventId, type, value, now, direction, detail ? JSON.stringify(detail) : null],
  );
  return mapEvent(rows[0]);
}

/** Newest location the watch reported (any event carrying lat/lon), or null. */
export async function lastLocation(q: Q, deviceId: string) {
  const { rows } = await q(
    'SELECT lat, lon, fix_age_s, device_ts FROM events WHERE device_id = $1 AND lat IS NOT NULL ORDER BY id DESC LIMIT 1',
    [deviceId],
  );
  return rows[0] ? { lat: Number(rows[0].lat), lon: Number(rows[0].lon), at: iso(rows[0].device_ts)! } : null;
}

export function mapVitals(r: any) {
  return {
    id: r.id as number, device_id: r.device_id as string, event_id: r.event_id as string, hr: Number(r.hr),
    spo2: r.spo2 == null ? null : Number(r.spo2),
    measured_at: iso(r.measured_at)!, received_at: iso(r.received_at)!,
  };
}
export type Vitals = ReturnType<typeof mapVitals>;

export async function latestVitals(q: Q, deviceId: string): Promise<Vitals | null> {
  const { rows } = await q('SELECT * FROM vitals WHERE device_id = $1 ORDER BY id DESC LIMIT 1', [deviceId]);
  return rows[0] ? mapVitals(rows[0]) : null;
}

export async function listVitals(q: Q, deviceId: string, limit: number) {
  const { rows } = await q('SELECT * FROM vitals WHERE device_id = $1 ORDER BY id DESC LIMIT $2', [deviceId, limit]);
  return rows.map(mapVitals);
}
