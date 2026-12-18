import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * NFR performance script: `npm run latency -- [--runs 10] [--load 50] [--out file.json]` against a running API.
 *
 * Alert latency: posts a simulated SOS as the watch and times
 *   - POST /events answered (watch -> backend),
 *   - the alert arriving on the caregiver's live stream (backend -> app, what the dashboard shows),
 *   - the alert's SMS marked "sent" (outbox -> httpSMS; needs HTTPSMS_API_KEY on the server; 15 s budget).
 * Each test alert is acknowledged afterwards. --load N also posts N concurrent HEARTBEATs and reports throughput.
 * Needs: API_URL (default http://localhost:3000), DEVICE_TOKEN or backend/.device-token (npm run seed),
 * CAREGIVER_EMAIL / CAREGIVER_PASSWORD (default: the seed's demo account). Exit 1 if p95 stream latency >= 10 s.
 * The SOS events are labelled "simulated"; SMS go to the watch's emergency contacts, so use test numbers.
 */
const args = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const API = (process.env.API_URL || 'http://localhost:3000').replace(/\/$/, '') + '/api/v1';
const RUNS = Number(opt('--runs', '10'));
const LOAD = Number(opt('--load', '0'));
const SMS_BUDGET_MS = 15_000;

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const stats = (xs: number[]) => ({ n: xs.length, min: Math.min(...xs), p50: pct(xs, 50), p95: pct(xs, 95), max: Math.max(...xs) });
const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v)]));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const file = path.join(__dirname, '..', '.device-token');
  const deviceToken = process.env.DEVICE_TOKEN || (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '');
  if (!deviceToken) throw new Error('No device token: set DEVICE_TOKEN or run npm run seed');
  if (!Number.isInteger(RUNS) || RUNS < 1 || RUNS > 50) throw new Error('--runs must be 1..50');

  // Caregiver session (native bearer token, so the stream can use ?access_token=).
  const login = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.CAREGIVER_EMAIL || 'demo@bindu.local', password: process.env.CAREGIVER_PASSWORD || 'bindu-demo-123', client: 'native' }),
  });
  if (!login.ok) throw new Error(`caregiver login failed: HTTP ${login.status}`);
  const cgToken = (await login.json()).token as string;
  const cg = (p: string, init: RequestInit = {}) => fetch(`${API}${p}`, { ...init, headers: { Authorization: `Bearer ${cgToken}`, 'Content-Type': 'application/json' } });

  // Live stream: remember when each alert (by event_id) first arrived.
  const seen = new Map<string, number>();
  const ctl = new AbortController();
  const stream = await fetch(`${API}/stream?access_token=${encodeURIComponent(cgToken)}`, { signal: ctl.signal });
  if (!stream.ok || !stream.body) throw new Error(`stream failed: HTTP ${stream.status}`);
  void (async () => {
    const dec = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of stream.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (!/^event: alert$/m.test(block)) continue;
          const data = JSON.parse(/^data: (.+)$/m.exec(block)?.[1] ?? '{}');
          if (data.event_id && !seen.has(data.event_id)) seen.set(data.event_id, performance.now());
        }
      }
    } catch { /* aborted at the end */ }
  })();
  await sleep(300);

  const post = (body: object) => fetch(`${API}/events`, { method: 'POST', headers: { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const ingest: number[] = [], live: number[] = [], sms: number[] = [];
  let smsMissing = 0;
  for (let r = 1; r <= RUNS; r++) {
    const eventId = crypto.randomUUID();
    const t0 = performance.now();
    const res = await post({ event_id: eventId, type: 'SOS', ts: new Date().toISOString(), source: 'simulated' });
    const t1 = performance.now();
    if (res.status !== 201) throw new Error(`POST /events -> HTTP ${res.status} ${await res.text()}`);
    const alert = (await res.json()).alert;
    ingest.push(t1 - t0);
    while (!seen.has(eventId) && performance.now() - t0 < 10_000) await sleep(5);
    const liveMs = seen.has(eventId) ? seen.get(eventId)! - t0 : NaN;
    if (!Number.isNaN(liveMs)) live.push(liveMs);
    // SMS: poll the alert until its SMS is sent (worker runs every 3 s).
    let smsMs = NaN;
    while (performance.now() - t0 < SMS_BUDGET_MS) {
      const a = (await (await cg(`/devices/${alert.device_id}/alerts?limit=20`)).json()).alerts.find((x: any) => x.id === alert.id);
      if (a?.sms?.status === 'sent') { smsMs = performance.now() - t0; break; }
      if (a?.sms?.status === 'none' || a?.sms?.status === 'failed') break;
      await sleep(200);
    }
    if (Number.isNaN(smsMs)) smsMissing++; else sms.push(smsMs);
    await cg(`/alerts/${alert.id}/acknowledge`, { method: 'POST' });
    console.log(`run ${r}/${RUNS}: POST ${Math.round(t1 - t0)} ms · on caregiver stream ${Number.isNaN(liveMs) ? 'not seen' : Math.round(liveMs) + ' ms'} · SMS ${Number.isNaN(smsMs) ? 'not sent in 15 s' : Math.round(smsMs) + ' ms'}`);
  }

  let load: object | undefined;
  if (LOAD > 0) {
    const t0 = performance.now();
    const results = await Promise.all(Array.from({ length: LOAD }, async () => {
      const s = performance.now();
      const r = await post({ event_id: crypto.randomUUID(), type: 'HEARTBEAT', ts: new Date().toISOString(), source: 'simulated' });
      return { ms: performance.now() - s, status: r.status };
    }));
    const total = performance.now() - t0;
    const ok = results.filter((x) => x.status === 201);
    load = { requests: LOAD, ok: ok.length, rate_limited: results.filter((x) => x.status === 429).length, total_ms: Math.round(total), per_s: Math.round((LOAD / total) * 1000), latency_ms: round(stats(ok.map((x) => x.ms))) };
  }
  ctl.abort();

  const report = {
    api: API, at: new Date().toISOString(), runs: RUNS,
    post_events_ms: round(stats(ingest)),
    alert_on_caregiver_stream_ms: live.length ? round(stats(live)) : null,
    sms_sent_ms: sms.length ? round(stats(sms)) : null, sms_not_sent_within_15s: smsMissing,
    load,
  };
  console.log(JSON.stringify(report, null, 2));
  const out = opt('--out');
  if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  const p95 = report.alert_on_caregiver_stream_ms?.p95 ?? Infinity;
  console.log(p95 < 10_000 ? `PASS: alert reaches the caregiver app in p95 ${p95} ms (< 10 s)` : 'FAIL: alert p95 >= 10 s or not seen');
  if (p95 >= 10_000) process.exitCode = 1;
}
main().catch((e) => { console.error((e as Error).message); process.exitCode = 1; });
