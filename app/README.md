# Bindu caregiver dashboard (Member 1)

Reviewed 13 November 2026. [Current project status](../docs/current-status.md). The caregiver dashboard prototype is implemented here (login, device list, device page with live alerts).

## Selected stack

- React and TypeScript, built with Vite.
- Responsive web interface for caregiver phones and laptops; static frontend container deployed to the existing Kubernetes VM.
- Backend-managed caregiver sign-in and authenticated API access; Server-Sent Events for live device state and alert updates.
- In-dashboard alert banners and acknowledgement history while the dashboard is open and connected. The native app (below) adds local notifications and optional FCM push.

The planned backend must enforce caregiver/device ownership. Caregivers can read assigned devices and acknowledge alerts but cannot forge device telemetry. SMS gateway credentials remain on the server. Device provisioning and caregiver assignments are maintained through a trusted administration workflow. Display last-update time, unknown/stale readings and device connectivity explicitly. Do not present mock or missing readings as live measurements.

Use open-source frontend dependencies and the existing infrastructure; no Firebase subscription is required. SMS alerts will be sent by the backend through the selected HTTP gateway, subject to its connectivity and credit limits. Local watch warnings are intended to work independently; integration is pending. Report stale/disconnected dashboard state and support reconnecting the live event stream.

## Run

1. Start the backend first (see [../backend/README.md](../backend/README.md)); it listens on port 3000.
2. In `app/`: `npm install && npm run dev`, then open http://localhost:5173 (Vite proxies `/api` to `localhost:3000`).
3. Demo login: `demo@bindu.local` / `bindu-demo-123`.
4. Trigger a test alert: `npm run simulate -- SOS` in `backend/`; the banner appears live. Simulated data is badged SIMULATED.

Scripts: `npm run build`, `npm run lint`, `npm test`.

## Look, motion and languages

- **Design:** teal/green palette (red only for SOS/FALL, amber for warnings), Tailwind v4 tokens in `src/styles.css` (light and dark via `prefers-color-scheme`). Self-hosted fonts (@fontsource): Atkinson Hyperlegible Next (body), Fraunces (headings), Noto Sans Devanagari/Telugu/Tamil/Kannada (loaded per script via `unicode-range`). Screenshots: [docs/ui](../docs/ui/).
- **Motion** (`motion/react`, helpers in `src/components/ui.tsx`): page fade/rise with staggered cards, springy alert entry/exit, tweened vitals/battery numbers, sparkline draw-in, call ringing pulse and mic meter, shared-layout nav indicators. Only transform/opacity animate. `MotionConfig reducedMotion="user"` plus a reduced-motion CSS block make everything instant for users who ask for it. **Alerts are never hidden or delayed by animation:** banners render at full opacity on first paint and only slide in.
- **UI languages:** English, हिन्दी, తెలుగు, मराठी, தமிழ், ಕನ್ನಡ (i18next + react-i18next + browser language detector). Strings live in `src/locales/*.json`; English is bundled and the rest are lazy-loaded chunks. The choice is saved in `localStorage` (`bindu.lang`) and otherwise taken from the browser/webview language; switch it in Settings or on the sign-in screen. Dates, times, relative times and numbers use `Intl` with Western digits (`-u-nu-latn`). SOS, SpO₂ and GPS stay untranslated.
- **Translations need review by native speakers** before any real use: they were machine-assisted and have not been checked by fluent readers.
- The **watch voice language** (English/Hindi/Telugu per watch, on the device page) is separate from the app language.

## Live vs stubbed

- Live: login/session, device list with online/stale/offline status (recomputed every second), device page with alert banner and acknowledge, alert history with SMS status, recent events, SSE connection indicator (full refetch on reconnect).
- Live: watch-strap alerts (STRAP_OPEN, cancelled by STRAP_CLOSED), "Recent assistant conversations" on the device page (AI voice assistant transcripts/replies, live via SSE).
- Live caregiver call: **Call watch** button on the device page, incoming-call banner (Accept/Reject) on any page when the watch calls, in-call bar with Mute and Hang up. Audio: `getUserMedia` (echo cancellation + noise suppression) -> AudioWorklet `public/worklets/pcm-capture.js` (16 kHz s16le, 20 ms frames) -> WebSocket `/api/v1/call/ws`; playback through `public/worklets/pcm-playback.js` (~120 ms jitter buffer). The Vite dev proxy forwards the WebSocket (`ws: true`).
- **Microphone access needs a secure context**: use `http://localhost:5173` in development or HTTPS when deployed (a LAN IP over plain HTTP will not get the mic). A deployment proxy must forward WebSocket upgrades on `/api/v1/call/ws`.
- Live: heart rate / SpO2 panel on the device page (latest reading with age, inline SVG sparklines, history; labelled "uncalibrated demo readings", live via SSE `vitals`), battery level on the list and device page with a warning badge below 15 %, watch language selector (English / Hindi / Telugu -> `PATCH /devices/:id`), assistant action badges (SOS requested / measure vitals), STANDUP_WARNING and BATTERY_LOW in the event history.
- Live: **Settings → Integrations** (`src/components/Integrations.tsx`): per watch, add a remote MCP server (name, URL, optional auth header; the secret is only shown masked), **Test / refresh** to list its tools, per tool an on/off switch and "Ask wearer before running", delete, connected/error status. Shows a notice when the backend has no `MCP_SECRET_KEY`. Assistant tool runs appear in the event timeline as "Assistant tool: server · tool". See [backend/README](../backend/README.md).
- Production: `npm run build`, then the backend serves `dist/` on the same origin when `APP_DIST` is set (see `backend/deploy/README.md`).
- Not built: map, medicine log, fall-risk trends, contacts/settings screens. On the web, alerts show only while the dashboard is open; the native app adds notifications (see Mobile app).

## Mobile app (Capacitor)

The same React build wrapped with Capacitor 9 (`appId` `in.bindu.caregiver`, `webDir` `dist`); projects in `android/` and `ios/`. Untested on a real phone so far.

- **Scripts:** `npm run cap:sync` (build + `npx cap sync`), `npm run cap:android` (open in Android Studio). Needs Node 24+.
- **Backend URL:** the native build talks to `VITE_API_BASE` (baked in at build time; must be HTTPS for a phone, e.g. the Cloudflare tunnel). The web build ignores it and stays same-origin. Example (PowerShell): `$env:VITE_API_BASE='https://bindu.example.com'; $env:VITE_PUSH_ENABLED='true'; npm run cap:sync`.
- **Auth:** the app signs in with `{client:'native'}` and keeps a 30-day bearer token in the webview's localStorage (no cookies cross-origin). SSE and the call WebSocket pass it as `?access_token=`. The backend allows `capacitor://localhost` and `https://localhost` via `NATIVE_ORIGINS`.
- **Notifications:** SOS / FALL / MISSED_CALL alerts arriving over SSE show a local notification with sound (channel `alerts`); tapping opens the device page. When the OS kills the app, only FCM push reaches the phone.
- **FCM push (Android, optional):** build with `VITE_PUSH_ENABLED=true` **only** when `android/app/google-services.json` exists (without it registering crashes the app; without the flag the app builds and runs without Firebase). The app posts its token to `POST /api/v1/push/register`; the backend sends with `FIREBASE_SERVICE_ACCOUNT_FILE` (e.g. `backend/secrets/firebase-adminsdk.json`).
- **Firebase files are git-ignored, never commit them:** `app/android/app/google-services.json`, `app/ios/App/App/GoogleService-Info.plist`, the service-account JSON (`backend/secrets/`, `*firebase-adminsdk*.json`). Get them from the Firebase console (Android app id `in.bindu.caregiver`; Project settings → Service accounts → Generate key).
- **Mic:** Android declares `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` (Capacitor's `BridgeWebChromeClient` asks at runtime when the call starts and grants the WebView request); `POST_NOTIFICATIONS` for Android 13+. iOS has `NSMicrophoneUsageDescription`.

### Android device

1. Install Android Studio (JDK 21) and the SDK platform **android-37** (`compileSdk` 37, min SDK 26).
2. `npm run cap:sync` with `VITE_API_BASE` set, then `cd android; .\gradlew assembleDebug` → `android/app/build/outputs/apk/debug/app-debug.apk`, or `npm run cap:android` and Run on a USB-debugging phone.

### iOS (needs a Mac)

1. `npm install`, `npm run cap:sync` (with `VITE_API_BASE`), `npx cap open ios`; set the signing team in Xcode and run on a device.
2. Local notifications and the mic work as is. FCM push on iOS is not wired: the push plugin returns an APNs token, so it needs the Firebase iOS SDK (`GoogleService-Info.plist`, Push Notifications + Background Modes capabilities, APNs key in Firebase) and an app change to send the FCM token. Until then the app skips push registration on iOS.
## Planned screens
- Live vitals and map (last known location)
- Alerts and history
- Experimental fall-risk trends; do not present correlations as proven medical causes
- Medicine log
- Caregiver contacts and alert settings
- Watch worn/removed/unknown state, charging exceptions and worn-again history
- Alert acknowledgement and connection status

## References

- [React with Vite and TypeScript](https://react.dev/learn/build-a-react-app-from-scratch)
- [Express API backend](https://expressjs.com/)
