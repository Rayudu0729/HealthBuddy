import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { processOutboxOnce } from '../src/outbox';
import { ev, setup } from './helpers';

// NFR end-to-end: the main user flow through the real HTTP API.
// Caregiver signs up -> pairs a watch by code -> sets an emergency contact -> watches the live stream.
// Watch is put on, sends SOS with GPS -> caregiver gets the alert on the stream, SMS goes out, status shows
// worn / battery / last event -> history filter finds the SOS -> caregiver acknowledges -> watch taken off.
type Ctx = Awaited<ReturnType<typeof setup>>;
let c: Ctx;
let server: http.Server;
let base: string;

beforeEach(async () => {
  c = await setup();
  server = http.createServer(c.app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

/** Opens GET /stream with the session cookie; collects {event, data} until closed. */
function openStream(cookie: string) {
  const got: { event: string; data: any; at: number }[] = [];
  const waiters: (() => void)[] = [];
  let buf = '';
  const ready = new Promise<http.ClientRequest>((resolve) => {
    const req = http.get(`${base}/api/v1/stream`, { headers: { Cookie: cookie } }, (res) => {
      expect(res.statusCode).toBe(200);
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const event = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          if (event && data) got.push({ event, data: JSON.parse(data), at: Date.now() });
          waiters.splice(0).forEach((w) => w());
        }
      });
      resolve(req);
    });
  });
  const waitFor = async (pred: (m: { event: string; data: any }) => boolean, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = got.find(pred);
      if (hit) return hit;
      if (Date.now() > deadline) throw new Error('stream: timed out');
      await new Promise<void>((r) => { waiters.push(r); setTimeout(r, 50); });
    }
  };
  return { ready, waitFor };
}

it('main flow: pair, SOS with location, live alert, SMS, status, history filter, acknowledge, removal', async () => {
  // 1. caregiver signs up (web session)
  const cg = request.agent(c.app);
  const signup = await cg.post('/api/v1/auth/signup').send({ name: 'Ravi', email: 'ravi@x.io', phone: '+919800000001', password: 'longpassword' });
  expect(signup.status).toBe(201);
  const cookie = signup.headers['set-cookie'][0].split(';')[0];

  // 2. watch asks for a pairing code, caregiver claims it, watch gets its token
  const start = await request(c.app).post('/api/v1/pair/start').send({ hardware_id: 'a1b2c3d4e5f6' });
  expect(start.status).toBe(201);
  const claim = await cg.post('/api/v1/devices/pair').send({ code: start.body.code, name: 'Amma', language: 'te' });
  expect(claim.status).toBe(201);
  const deviceId = claim.body.device.id as string;
  const paired = await request(c.app).post('/api/v1/pair/status').send({ hardware_id: 'a1b2c3d4e5f6', secret: start.body.secret });
  expect(paired.body).toMatchObject({ status: 'paired', device_id: deviceId });
  const watch = (body: object) => request(c.app).post('/api/v1/events').set('Authorization', `Bearer ${paired.body.token}`).send(body);

  // 3. emergency contact
  expect((await cg.put(`/api/v1/devices/${deviceId}/contacts`).send({ contacts: [{ name: 'Son', phone: '+919811111111' }] })).status).toBe(200);

  // 4. caregiver app is open (live stream)
  const stream = openStream(cookie);
  const req = await stream.ready;

  // 5. watch is put on, then SOS with a GPS fix
  expect((await watch(ev('STRAP_CLOSED', { battery: 82 }))).status).toBe(201);
  const sentAt = Date.now();
  const sos = await watch(ev('SOS', { lat: 17.385, lon: 78.4867, fix_age_s: 12 }));
  expect(sos.status).toBe(201);
  const live = await stream.waitFor((m) => m.event === 'alert' && m.data.type === 'SOS');
  expect(live.data).toMatchObject({ device_id: deviceId, state: 'open', lat: 17.385, lon: 78.4867 });
  // In-process latency: watch POST -> alert on the caregiver stream (target: well under 10 s end to end).
  expect(live.at - sentAt).toBeLessThan(2000);

  // 6. SMS to the emergency contact with the map link
  expect(await processOutboxOnce(c.outboxOpts)).toBe(1);
  expect(c.sms.sent).toHaveLength(1);
  expect(c.sms.sent[0].to).toBe('+919811111111');
  expect(c.sms.sent[0].content).toContain('https://maps.google.com/?q=17.385000,78.486700');
  const alerts = (await cg.get(`/api/v1/devices/${deviceId}/alerts`)).body.alerts;
  expect(alerts[0].sms).toMatchObject({ status: 'sent', sent: 1, total: 1 });

  // 7. live status: worn, battery, last event
  const dev = (await cg.get(`/api/v1/devices/${deviceId}`)).body.device;
  expect(dev).toMatchObject({ worn: true, battery: 82, status: 'online', open_alerts: 1 });
  expect(dev.last_event.type).toBe('SOS');

  // 8. history filter by type and date
  const only = (await cg.get(`/api/v1/devices/${deviceId}/events?type=SOS`)).body.events;
  expect(only.map((e: any) => e.type)).toEqual(['SOS']);
  expect(only[0]).toMatchObject({ lat: 17.385, lon: 78.4867 });
  const today = new Date().toISOString().slice(0, 10);
  expect((await cg.get(`/api/v1/devices/${deviceId}/events?type=SOS,STRAP_CLOSED&from=${today}&to=${today}`)).body.events).toHaveLength(2);
  expect((await cg.get(`/api/v1/devices/${deviceId}/events?from=2099-01-01`)).body.events).toHaveLength(0);

  // 9. caregiver acknowledges
  const ack = await cg.post(`/api/v1/alerts/${alerts[0].id}/acknowledge`);
  expect(ack.body.alert.state).toBe('acknowledged');
  await stream.waitFor((m) => m.event === 'alert' && m.data.state === 'acknowledged');

  // 10. watch removed: removal alert and "not worn"
  await watch(ev('STRAP_OPEN'));
  await stream.waitFor((m) => m.event === 'alert' && m.data.type === 'STRAP_OPEN');
  expect((await cg.get(`/api/v1/devices/${deviceId}`)).body.device.worn).toBe(false);
  req.destroy();
});

it('history filter validates its query', async () => {
  await c.addDevice('w1');
  await c.addCaregiver('a@x.io', ['w1']);
  const agent = request.agent(c.app);
  await agent.post('/api/v1/auth/login').send({ email: 'a@x.io', password: 'pw12345' });
  expect((await agent.get('/api/v1/devices/w1/events?type=sos')).status).toBe(400);
  expect((await agent.get('/api/v1/devices/w1/events?from=yesterday')).status).toBe(400);
  expect((await agent.get('/api/v1/devices/w1/events?limit=0')).body).toEqual({ error: 'Invalid limit' });
  expect((await agent.get('/api/v1/devices/w1')).body.device).toMatchObject({ worn: null, last_event: null });
});
