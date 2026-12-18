import http from 'http';
import connectPgSimple from 'connect-pg-simple';
import session from 'express-session';
import { Pool } from 'pg';
import { createApp } from './app';
import { Bus } from './bus';
import { attachCallServer } from './call';
import { config } from './config';
import { attachLiveVoiceServer } from './live';
import { createMailer } from './mail';
import { startOutboxWorker } from './outbox';
import { createFcmSender, startPushNotifier } from './push';
import { HttpSmsAdapter, UnconfiguredSmsAdapter } from './sms';

const db = new Pool({ connectionString: config.databaseUrl });
const bus = new Bus();
const useHttp = !!config.httpsmsApiKey;
const sms = useHttp ? new HttpSmsAdapter(config.httpsmsApiKey, config.httpsmsFrom) : new UnconfiguredSmsAdapter();
const PgStore = connectPgSimple(session);

let pushOn = false;
createFcmSender(config.firebaseServiceAccountFile).then((sender) => {
  if (!sender) return;
  startPushNotifier({ db, bus, sender });
  pushOn = true;
}).catch((e) => console.error('push: disabled (FCM init failed):', (e as Error).message));
const app = createApp({ db, bus, config, sessionStore: new PgStore({ pool: db, tableName: 'session' }), pushEnabled: () => pushOn, mailer: createMailer(config.smtp) });
const worker = startOutboxWorker({ db, sms, bus });
const server = http.createServer(app);
const calls = attachCallServer(server, { db, bus, sessionMiddleware: app.locals.sessionMiddleware, dashboardOrigin: config.dashboardOrigin, nativeOrigins: config.nativeOrigins, caregiverSmsTo: config.caregiverSmsTo });
const live = attachLiveVoiceServer(server, {
  db, bus, apiKey: config.openrouterApiKey, live: config.voiceLive, mcp: app.locals.mcp, timeZone: config.voice.timeZone,
  provider: config.voiceLiveProvider, sarvam: config.sarvam, voice: config.voice, gemini: config.gemini,
});
server.listen(config.port, () => {
  console.log(`Bindu API on :${config.port} (SMS: ${useHttp ? 'httpSMS' : 'not set up'}, voice: ${config.voice.apiKey ? config.voice.provider : 'disabled'}, live voice: ${config.voiceLiveProvider}, mail: ${config.smtp.host ? 'SMTP' : 'log only'})`);
  if (config.sessionSecret === 'dev-only-insecure-secret') console.warn('SESSION_SECRET not set: using insecure dev secret');
  if (!useHttp) console.warn('HTTPSMS_API_KEY not set: alert SMS are not sent and show as failed');
  if (config.mcp.allowInsecure) console.warn('[mcp] MCP_ALLOW_INSECURE=1: http and private MCP server addresses allowed (dev only)');
});

function shutdown() {
  worker.stop();
  calls.close();
  live.close();
  server.close(() => db.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
