import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const TYPES = ['SOS', 'FALL', 'FALL_CANCELLED', 'HEARTBEAT', 'STRAP_OPEN', 'STRAP_CLOSED', 'VITALS', 'BATTERY_LOW', 'STANDUP_WARNING'];
const rnd = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
const opt = (args: string[], name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : undefined;
};

/** Extra body fields per type (demo values, overridable with --hr/--spo2/--battery). */
function extras(type: string, args: string[]): Record<string, unknown> {
  const battery = opt(args, '--battery');
  if (type === 'VITALS') {
    const hr = opt(args, '--hr') ?? rnd(62, 92);
    return { value: hr, hr, spo2: opt(args, '--spo2') ?? rnd(94, 99) };
  }
  if (type === 'HEARTBEAT') return { battery: battery ?? rnd(20, 100) };
  if (type === 'BATTERY_LOW') return { value: battery ?? 12 };
  return {};
}

async function main() {
  const args = process.argv.slice(2);
  const type = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'))?.toUpperCase();
  const count = opt(args, '--count') ?? 1;
  if (!type || !TYPES.includes(type) || !Number.isInteger(count) || count < 1) {
    console.error(`Usage: npm run simulate -- <${TYPES.join('|')}> [--count n] [--hr n] [--spo2 n] [--battery n]`);
    process.exit(1);
  }
  const file = path.join(__dirname, '..', '.device-token');
  const token = process.env.DEVICE_TOKEN || (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '');
  if (!token) { console.error('No token: set DEVICE_TOKEN or run npm run seed'); process.exit(1); }
  const url = (process.env.API_URL || 'http://localhost:3000').replace(/\/$/, '') + '/api/v1/events';
  for (let i = 0; i < count; i++) {
    const body = { event_id: crypto.randomUUID(), type, ts: new Date().toISOString(), source: 'simulated', ...extras(type, args) };
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    console.log(`${type} -> ${res.status} ${await res.text()}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
