import { z } from 'zod';
import type { Db } from './db';
import type { LocationFix } from './location';

/** Safe / unsafe zones (circles) checked against every GPS fix the watch uploads (contract in API.md "Zones"). */
type Q = Db['query'];

export const MAX_ZONES = 10;
/** Watches with a zone upload their location this often, with no session time limit. */
export const ZONE_INTERVAL_S = 15;
/** Older fixes say where the wearer was, not where they are: not checked. */
export const MAX_FIX_AGE_S = 60;
/** GPS wanders by several metres, so leaving needs this many fixes in a row outside ... */
const OUT_FIXES = 2;
/** ... unless one fix is further outside the circle than GPS error explains. */
const CLEARLY_OUT_M = 30;

export const zoneBody = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(['safe', 'unsafe']),
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
  radius_m: z.number().int().min(5).max(5000),
}).strict();
export type ZoneInput = z.infer<typeof zoneBody>;

export function mapZone(r: any) {
  return {
    id: Number(r.id), device_id: r.device_id as string, name: r.name as string, kind: r.kind as 'safe' | 'unsafe',
    lat: Number(r.lat), lon: Number(r.lon), radius_m: Number(r.radius_m),
    inside: r.inside == null ? null : Boolean(r.inside),
    checked_at: r.checked_at == null ? null : new Date(r.checked_at).toISOString(),
  };
}
export type Zone = ReturnType<typeof mapZone>;
export interface ZoneChange { type: 'ZONE_LEFT' | 'ZONE_UNSAFE' | 'ZONE_BACK'; zone: Zone }

/** Great-circle distance in metres (haversine). */
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2
    + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLon - aLon) * rad) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function listZones(q: Q, deviceId: string): Promise<Zone[]> {
  const { rows } = await q('SELECT * FROM geofences WHERE device_id = $1 ORDER BY id', [deviceId]);
  return rows.map(mapZone);
}

export async function hasZones(q: Q, deviceId: string): Promise<boolean> {
  return (await q('SELECT 1 FROM geofences WHERE device_id = $1 LIMIT 1', [deviceId])).rows.length > 0;
}

export async function createZone(q: Q, deviceId: string, b: ZoneInput, now: Date): Promise<Zone> {
  const { rows } = await q(
    'INSERT INTO geofences (device_id, name, kind, lat, lon, radius_m, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [deviceId, b.name, b.kind, b.lat, b.lon, b.radius_m, now],
  );
  return mapZone(rows[0]);
}

export async function deleteZone(q: Q, deviceId: string, id: number): Promise<boolean> {
  return (await q('DELETE FROM geofences WHERE device_id = $1 AND id = $2 RETURNING id', [deviceId, id])).rows.length > 0;
}

/**
 * Checks one new fix against the watch's zones, stores the new inside / outside state and returns what changed:
 * ZONE_LEFT   was inside a safe zone, now outside it and in no other safe zone
 * ZONE_UNSAFE now inside an unsafe zone (at once, also on the first fix)
 * ZONE_BACK   inside a safe zone again after being outside
 */
export async function checkFix(q: Q, fix: LocationFix): Promise<ZoneChange[]> {
  if (fix.status !== 'fix' || fix.lat === null || fix.lon === null || (fix.fix_age_s ?? 0) > MAX_FIX_AGE_S) return [];
  const at = new Date(Date.parse(fix.received_at) - (fix.fix_age_s ?? 0) * 1000);
  const { rows } = await q('SELECT * FROM geofences WHERE device_id = $1 ORDER BY id', [fix.device_id]);
  const changes: ZoneChange[] = [];
  let inSafe = false;
  for (const r of rows) {
    const zone = mapZone(r);
    const beyond = distanceM(zone.lat, zone.lon, fix.lat, fix.lon) - zone.radius_m;
    if (zone.kind === 'safe' && beyond <= 0) inSafe = true;
    // The watch repeats its last fix until it has a new one: the same GPS reading must not count twice.
    if (zone.checked_at && at.getTime() - Date.parse(zone.checked_at) < 2000) continue;
    const outCount = beyond > 0 ? Number(r.out_count) + 1 : 0;
    const inside = beyond <= 0 || (zone.inside === true && outCount < OUT_FIXES && beyond <= CLEARLY_OUT_M);
    await q('UPDATE geofences SET inside = $2, out_count = $3, checked_at = $4 WHERE id = $1', [zone.id, inside, inside && beyond <= 0 ? 0 : outCount, at]);
    const now = { ...zone, inside, checked_at: at.toISOString() };
    if (zone.kind === 'unsafe') {
      if (inside && !zone.inside) changes.push({ type: 'ZONE_UNSAFE', zone: now });
    } else if (zone.inside === true && !inside) changes.push({ type: 'ZONE_LEFT', zone: now });
    else if (zone.inside === false && inside) changes.push({ type: 'ZONE_BACK', zone: now });
  }
  // Going from one safe zone straight into another is not leaving safety.
  return changes.filter((c) => c.type !== 'ZONE_LEFT' || !inSafe);
}
