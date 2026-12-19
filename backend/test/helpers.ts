import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { newDb } from 'pg-mem';
import { createApp, hashToken } from '../src/app';
import { Bus } from '../src/bus';
import type { Mailer, MailMessage } from '../src/mail';
import { runMigrations } from '../src/migrate';
import { FakeSmsAdapter } from '../src/sms';
import type { Config } from '../src/config';
import type { Db } from '../src/db';
import type { FetchFn, VoiceConfig } from '../src/voice';

export const testVoice: VoiceConfig = {
  provider: 'openrouter', apiKey: 'test-key', baseUrl: 'https://or.test/api/v1', sttModel: 'stt-m', chatModel: 'chat-m',
  ttsModel: 'tts-m', ttsVoice: 'v1', ttsFormat: 'wav', ttsPcmRate: 24000, language: '', timeZone: 'Asia/Kolkata',
};

export const NATIVE_ORIGINS = ['capacitor://localhost', 'https://localhost'];

/** Captures mail instead of sending it. */
export class FakeMailer implements Mailer {
  readonly delivers = true;
  sent: MailMessage[] = [];
  async send(m: MailMessage) { this.sent.push(m); }
}

export async function setup(opts: { smsTo?: string; voice?: VoiceConfig; fetch?: FetchFn; config?: Partial<Pick<Config, 'trustProxy' | 'cookieSecure' | 'appDist' | 'nativeOrigins' | 'mcp' | 'pairTestCode' | 'rateLimitPerMin' | 'mapsApiKey'>>; pushEnabled?: boolean; now?: () => number } = {}) {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const db = new Pool() as unknown as Db;
  await runMigrations(db);
  const bus = new Bus();
  const sms = new FakeSmsAdapter();
  const mailer = new FakeMailer();
  const smsTo = opts.smsTo ?? '+15550001111';
  const app = createApp({ db, bus, config: { sessionSecret: 't', dashboardOrigin: 'http://localhost:5173', caregiverSmsTo: smsTo, voice: opts.voice, nativeOrigins: NATIVE_ORIGINS, ...opts.config }, fetch: opts.fetch, pushEnabled: () => !!opts.pushEnabled, mailer, now: opts.now });
  const q = db.query.bind(db) as Db['query'];

  async function addDevice(id: string) {
    await q('INSERT INTO devices (id, name) VALUES ($1, $2)', [id, 'Watch ' + id]);
    const token = crypto.randomBytes(16).toString('hex');
    await q('INSERT INTO device_tokens (device_id, token_hash) VALUES ($1, $2)', [id, hashToken(token)]);
    return token;
  }
  async function addCaregiver(email: string, devices: string[], role: 'owner' | 'caregiver' = 'owner') {
    const r = await q('INSERT INTO caregivers (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id', [email, email, await bcrypt.hash('pw12345', 4)]);
    for (const d of devices) await q('INSERT INTO caregiver_devices (caregiver_id, device_id, role) VALUES ($1, $2, $3)', [r.rows[0].id, d, role]);
    return { id: r.rows[0].id as number, email, password: 'pw12345' };
  }
  return { app, db, q, bus, sms, mailer, addDevice, addCaregiver, outboxOpts: { db, sms, bus, backoffMs: 0, skipLocked: false } };
}

export const ev = (type: string, extra: object = {}) => ({ event_id: crypto.randomUUID(), type, ts: new Date().toISOString(), ...extra });
