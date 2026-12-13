import fs from 'fs';
import path from 'path';
import { WebSocket } from 'ws';
import { bytesToInt16, int16ToBytes, resampleLinear } from './resample';
import { parseWav, toMonoInt16, writeWav } from './wav';

/**
 * PC test for the live voice assistant: acts as the watch on /api/v1/voice/live.
 *   npm run voice:live -- <file.wav> [--out reply.wav] [--url ws://localhost:3000] [--token <device token>]
 * Streams the WAV (converted to 16 kHz mono 16-bit) in 20 ms frames at real-time pace, then 1.5 s of silence so the
 * server VAD ends the turn; prints transcripts, actions and latency; saves the reply audio as a WAV.
 * Token: --token, else DEVICE_TOKEN, else backend/.device-token (npm run seed). The token is never printed.
 */
const RATE = 16000;
const FRAME = 640;
const SILENCE_MS = 1500;
const TURN_TIMEOUT_MS = 30_000;

const opt = (args: string[], name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

function loadPcm(file: string): Buffer {
  const pcm = parseWav(fs.readFileSync(file));
  if (pcm.bitsPerSample !== 16) throw new Error(`need 16-bit PCM WAV, got ${pcm.bitsPerSample}-bit (convert with e.g. ffmpeg -i in.wav -ar 16000 -ac 1 -sample_fmt s16 out.wav)`);
  let s = toMonoInt16(pcm);
  if (pcm.sampleRate !== RATE) {
    console.log(`converting ${pcm.sampleRate} Hz ${pcm.channels} ch -> 16000 Hz mono`);
    s = resampleLinear(s, pcm.sampleRate, RATE);
  }
  return int16ToBytes(s);
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
  if (!file) {
    console.error('Usage: npm run voice:live -- <file.wav> [--out reply.wav] [--url ws://localhost:3000] [--token <device token>]');
    process.exit(1);
  }
  const tokenFile = path.join(__dirname, '..', '.device-token');
  const token = opt(args, '--token') || process.env.DEVICE_TOKEN || (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : '');
  if (!token) { console.error('No token: pass --token, set DEVICE_TOKEN or run npm run seed'); process.exit(1); }
  const out = opt(args, '--out') || 'reply.wav';
  const base = (opt(args, '--url') || process.env.API_URL || 'ws://localhost:3000').replace(/^http/, 'ws').replace(/\/$/, '');

  let pcm: Buffer;
  try { pcm = loadPcm(file); } catch (e) { console.error(`Cannot use ${file}: ${(e as Error).message}`); process.exit(1); }

  const ws = new WebSocket(`${base}/api/v1/voice/live`, { headers: { Authorization: `Bearer ${token}` } });
  const reply: Buffer[] = [];
  let speechEndAt = 0;
  let stoppedAt = 0;
  let firstAudioAt = 0;
  let resolveReady!: () => void;
  let resolveTurn!: () => void;
  const ready = new Promise<void>((r) => { resolveReady = r; });
  const turn = new Promise<void>((r) => { resolveTurn = r; });
  const closed = new Promise<void>((r) => ws.on('close', (code, why) => { console.log(`closed ${code} ${why.toString()}`); resolveReady(); resolveTurn(); r(); }));

  ws.on('unexpected-response', (_req, res) => { console.error(`HTTP ${res.statusCode} (bad token?)`); process.exit(1); });
  ws.on('error', (e) => console.error('socket error:', e.message));
  ws.on('message', (d, isBinary) => {
    if (isBinary) {
      if (!firstAudioAt && speechEndAt) firstAudioAt = Date.now();
      reply.push(Buffer.from(d as Buffer));
      return;
    }
    const m = JSON.parse(d.toString());
    switch (m.type) {
      case 'ready': console.log(`ready (provider: ${m.provider ?? 'unknown'})`); resolveReady(); break;
      case 'speech_stopped': stoppedAt = Date.now(); console.log('speech_stopped'); break;
      case 'transcript': console.log(`${m.role === 'user' ? 'you' : 'bindu'}: ${m.text}`); break;
      case 'action': console.log(`ACTION: ${m.action}`); break;
      case 'turn_done': console.log('turn_done'); resolveTurn(); break;
      case 'error': console.error(`error: ${m.message}`); break;
      case 'end': console.log(`end: ${m.reason}`); break;
      default: console.log(m.type);
    }
  });

  await new Promise<void>((r, j) => { ws.once('open', () => r()); ws.once('error', j); });
  ws.send(JSON.stringify({ type: 'start' }));
  await ready;
  if (ws.readyState !== WebSocket.OPEN) process.exit(1);

  // Real-time pace: frame i goes out at t0 + i * 20 ms.
  const silence = Buffer.alloc((SILENCE_MS / 20) * FRAME);
  const all = Buffer.concat([pcm, silence]);
  const t0 = Date.now();
  for (let i = 0, off = 0; off < all.length && ws.readyState === WebSocket.OPEN; i++, off += FRAME) {
    if (off >= pcm.length && !speechEndAt) speechEndAt = Date.now();
    await sleep(t0 + i * 20 - Date.now());
    ws.send(all.subarray(off, off + FRAME), { binary: true });
  }
  console.log(`sent ${(pcm.length / 2 / RATE).toFixed(1)} s of speech + ${SILENCE_MS / 1000} s silence`);
  await Promise.race([turn, sleep(TURN_TIMEOUT_MS)]);
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
  await Promise.race([closed, sleep(3000)]);
  ws.terminate();

  const samples = bytesToInt16(Buffer.concat(reply));
  fs.writeFileSync(out, writeWav(samples, RATE));
  console.log(`reply: ${(samples.length / RATE).toFixed(1)} s -> ${out}`);
  if (firstAudioAt) {
    console.log(`latency: end of speech -> first reply audio ${firstAudioAt - speechEndAt} ms`
      + (stoppedAt ? ` (VAD speech_stopped -> first audio ${firstAudioAt - stoppedAt} ms)` : ''));
  } else {
    console.log('latency: no reply audio received');
  }
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
