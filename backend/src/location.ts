import { z } from 'zod';
import type { Db } from './db';

/**
 * On-demand location (contract in API.md): the caregiver asks for one fix ("Locate now") or starts a
 * tracking session; the watch polls POST /device/location/poll and uploads fixes to POST /device/location.
 */
type Q = Db['query'];
const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string | Date).toISOString());
const num = (v: unknown): number | null => (v == null ? null : Number(v));

/** A locate request the watch has not answered within this time is dropped. */
export const LOCATE_TTL_S = 300;
export const TRACK_DEFAULT_INTERVAL_S = 15;
export const TRACK_DEFAULT_DURATION_S = 600;
export const TRACK_MAX_DURATION_S = 900;

export const trackBody = z.object({
  interval_s: z.number().int().min(10).max(60).optional(),
  duration_s: z.number().int().min(60).max(TRACK_MAX_DURATION_S).optional(),
}).strict();

export const fixBody = z.object({
  reason: z.enum(['locate', 'track']),
  status: z.enum(['fix', 'no_fix', 'disabled']),
  lat: z.number().finite().min(-90).max(90).optional(),
  lon: z.number().finite().min(-180).max(180).optional(),
  fix_age_s: z.number().int().min(0).max(86400).optional(),
  sats: z.number().int().min(0).max(99).optional(),
  hdop: z.number().finite().min(0).max(99.9).optional(),
  /** npm run simulate -- LOCATION: zone alerts raised by this fix are marked simulated. */
  source: z.enum(['simulated']).optional(),
}).superRefine((b, ctx) => {
  const has = [b.lat, b.lon, b.fix_age_s].filter((v) => v !== undefined).length;
  if (b.status === 'fix' && has !== 3) {
    ctx.addIssue({ code: 'custom', path: ['lat'], message: 'status "fix" requires lat, lon and fix_age_s' });
  }
  if (b.status !== 'fix' && (has > 0 || b.sats !== undefined || b.hdop !== undefined)) {
    ctx.addIssue({ code: 'custom', path: ['status'], message: 'lat/lon/fix_age_s/sats/hdop only with status "fix"' });
  }
});
export type FixInput = z.infer<typeof fixBody>;

export interface LocationState {
  device_id: string;
  locate_pending: boolean;
  locate_requested_at: string | null;
  tracking: boolean;
  track_interval_s: number | null;
  track_started_at: string | null;
  track_until: string | null;
}

export function mapFix(r: any) {
  return {
    id: r.id as number, device_id: r.device_id as string, reason: r.reason as 'locate' | 'track',
    status: r.status as 'fix' | 'no_fix' | 'disabled',
    lat: num(r.lat), lon: num(r.lon), fix_age_s: num(r.fix_age_s), sats: num(r.sats), hdop: num(r.hdop),
    received_at: iso(r.received_at)!,
  };
}
export type LocationFix = ReturnType<typeof mapFix>;

async function row(q: Q, deviceId: string) {
  const { rows } = await q('SELECT * FROM location_requests WHERE device_id = $1', [deviceId]);
  return rows[0] ?? null;
}

/** Current command state; expired locate requests / sessions read as inactive. */
export async function getState(q: Q, deviceId: string, now: Date): Promise<LocationState> {
  const r = await row(q, deviceId);
  const t = now.getTime();
  const locAt = r?.locate_requested_at ? new Date(r.locate_requested_at).getTime() : 0;
  const until = r?.track_until ? new Date(r.track_until).getTime() : 0;
  const tracking = until > t;
  const pending = locAt > 0 && t - locAt < LOCATE_TTL_S * 1000;
  return {
    device_id: deviceId,
    locate_pending: pending,
    locate_requested_at: pending ? iso(r.locate_requested_at) : null,
    tracking,
    track_interval_s: tracking ? num(r.track_interval_s) : null,
    track_started_at: tracking ? iso(r.track_started_at) : null,
    track_until: tracking ? iso(r.track_until) : null,
  };
}

/**
 * What the watch should do now: {locate, track: {interval_s, remaining_s} | null}. A watch with zones
 * (zoneIntervalS set) keeps tracking without a session: every reply renews the full time.
 */
export function commands(s: LocationState, now: Date, zoneIntervalS: number | null = null) {
  if (!s.tracking && zoneIntervalS) return { locate: s.locate_pending, track: { interval_s: zoneIntervalS, remaining_s: TRACK_MAX_DURATION_S } };
  return {
    locate: s.locate_pending,
    track: s.tracking
      ? { interval_s: s.track_interval_s!, remaining_s: Math.max(1, Math.ceil((Date.parse(s.track_until!) - now.getTime()) / 1000)) }
      : null,
  };
}

/** Update columns of the device's row (created on first use; check first, pg-mem mishandles ON CONFLICT). */
async function setCols(q: Q, deviceId: string, cols: Record<string, unknown>) {
  const keys = Object.keys(cols);
  const vals = keys.map((k) => cols[k]);
  const u = await q(`UPDATE location_requests SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE device_id = $1 RETURNING device_id`, [deviceId, ...vals]);
  if (u.rows[0]) return;
  await q(`INSERT INTO location_requests (device_id, ${keys.join(', ')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')})`, [deviceId, ...vals])
    .catch(async (e) => {
      if (e?.code !== '23505') throw e;
      await q(`UPDATE location_requests SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE device_id = $1`, [deviceId, ...vals]);
    });
}

export const requestLocate = (q: Q, deviceId: string, caregiverId: number, now: Date) =>
  setCols(q, deviceId, { locate_requested_at: now, locate_requested_by: caregiverId });

export const startTracking = (q: Q, deviceId: string, caregiverId: number, now: Date, intervalS: number, durationS: number) =>
  setCols(q, deviceId, { track_started_at: now, track_started_by: caregiverId, track_until: new Date(now.getTime() + durationS * 1000), track_interval_s: intervalS });

export const stopTracking = (q: Q, deviceId: string) =>
  setCols(q, deviceId, { track_until: null, track_started_at: null, track_interval_s: null });

export const clearLocate = (q: Q, deviceId: string) => setCols(q, deviceId, { locate_requested_at: null });

export async function insertFix(q: Q, deviceId: string, b: FixInput, now: Date): Promise<LocationFix> {
  const { rows } = await q(
    `INSERT INTO location_fixes (device_id, reason, status, lat, lon, fix_age_s, sats, hdop, received_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [deviceId, b.reason, b.status, b.lat ?? null, b.lon ?? null, b.fix_age_s ?? null, b.sats ?? null, b.hdop ?? null, now],
  );
  return mapFix(rows[0]);
}

export async function listFixes(q: Q, deviceId: string, limit: number): Promise<LocationFix[]> {
  const { rows } = await q('SELECT * FROM location_fixes WHERE device_id = $1 ORDER BY id DESC LIMIT $2', [deviceId, limit]);
  return rows.map(mapFix);
}
