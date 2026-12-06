# Hosting the Bindu backend + dashboard

One container runs the API **and** serves the built dashboard (`app/dist`) at `/`. Because both share one origin, the session cookie, SSE (`/api/v1/stream`) and the call WebSocket (`/api/v1/call/ws`) work with no CORS setup. Postgres runs next to it with a named volume (`pgdata`). Nothing here creates accounts or deploys anything by itself.

Files:

| File | Purpose |
| - | - |
| `Dockerfile` | Multi-stage: builds `app/`, builds `backend/`, slim runtime. Applies migrations on every start, then runs the server. Build context = **repo root**. |
| `Dockerfile.dockerignore` | Keeps `node_modules`, `dist`, `firmware/`, `.env` and the device token out of the build context. |
| `docker-compose.prod.yml` | `db` (postgres:16 + volume), `backend`, and the optional `cloudflared` quick tunnel (profile `tunnel`). |
| `.env.example` | Settings for the compose file; copy to `backend/deploy/.env` (git-ignored). |

Commands below run from the repo root. `C` is short for the compose file:

```sh
C="docker compose -f backend/deploy/docker-compose.prod.yml"
docker build -f backend/deploy/Dockerfile -t bindu-backend .    # image only (optional; compose builds it too)
```

## (a) Laptop + Cloudflare quick tunnel (free, no account)

Good for demos: the watch and caregivers reach the laptop over a public `https://<random>.trycloudflare.com` URL.

1. `cp backend/deploy/.env.example backend/deploy/.env` and set `POSTGRES_PASSWORD`, `SESSION_SECRET`, `SEED_CAREGIVER_PASSWORD`, and optionally `OPENROUTER_API_KEY` / httpSMS settings.
2. Start everything with the tunnel:
   ```sh
   $C --profile tunnel up -d --build
   ```
3. Create the demo caregiver and the device token (run once; running it again **rotates** the token):
   ```sh
   $C exec backend node dist/seed.js
   ```
   It prints the caregiver login and `Device bindu-001 token`. Keep the token secret.
4. Get the public URL:
   ```sh
   $C logs cloudflared 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com'
   ```
   Open it in a browser and log in. HTTPS is terminated by Cloudflare. cloudflared sends `X-Forwarded-Proto: https`, the backend trusts private-network proxies (`TRUST_PROXY`), so the session cookie is marked `Secure` (`COOKIE_SECURE=auto`). The browser microphone works too, because the page is HTTPS.

Notes:
- The quick-tunnel URL changes whenever the `cloudflared` container is recreated (laptop reboot, `down`/`up`). The watch must then be reconfigured, see "Point the watch at the server" below. For a stable URL use a named Cloudflare tunnel (needs an account) or option (b).
- Quick tunnels are for testing (no uptime guarantee, rate limits). Keep the laptop awake.
- Without the tunnel (`$C up -d --build`) the dashboard is at `http://localhost:3000`. Set `BIND_ADDR=0.0.0.0` in `.env` if a watch on the same Wi-Fi should use `http://<laptop-LAN-IP>:3000`.

## (b) Cheap VPS (any 1 vCPU / 1 GB Linux box with Docker)

1. Point a DNS name at the VPS (e.g. `bindu.example.com`). Install Docker Engine + compose plugin. Clone the repo.
2. `cp backend/deploy/.env.example backend/deploy/.env`, fill it in, set `PUBLIC_URL=https://bindu.example.com`. Keep `BIND_ADDR=127.0.0.1`.
3. `$C up -d --build`, then `$C exec backend node dist/seed.js` once.
4. Put HTTPS in front with a reverse proxy on the host. Caddy (automatic Let's Encrypt) is the shortest option:
   ```
   # /etc/caddy/Caddyfile
   bindu.example.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```
   Caddy passes WebSocket upgrades and `X-Forwarded-Proto` by default. nginx works too: forward `Upgrade`/`Connection` headers for `/api/v1/call/ws`, set `X-Forwarded-Proto $scheme`, and turn off buffering for `/api/v1/stream`.
   Requests from the host reach the container through the Docker bridge (a private address), which the default `TRUST_PROXY` trusts.
5. Open only ports 80/443 (and SSH) in the firewall. Back up the `pgdata` volume (e.g. a nightly `$C exec db pg_dump -U bindu bindu > backup.sql`).
6. Update: `git pull && $C up -d --build` (migrations run automatically on start).

The call relay keeps state in memory, so run **one** backend replica.

## Point the watch at the server (firmware menuconfig)

In `firmware/`, run `idf.py menuconfig` and open **Bindu alert uplink**:

| Option | Value |
| - | - |
| `CONFIG_BINDU_BACKEND_URL` ("Backend base URL") | The base URL **without** `/api/v1` and without a trailing slash, e.g. `https://abc-def.trycloudflare.com`, `https://bindu.example.com` or `http://192.168.1.20:3000` (LAN). `https://` uses the ESP-IDF certificate bundle (Cloudflare and Let's Encrypt certificates are covered). |
| `CONFIG_BINDU_DEVICE_ID` | `bindu-001` (the seeded device) |
| `CONFIG_BINDU_DEVICE_TOKEN` | The token printed by `node dist/seed.js` |

Then rebuild and flash. `firmware/sdkconfig` is git-ignored, so the token stays out of git. The call WebSocket URL is the same host: `wss://<host>/api/v1/call/ws`.

## Environment variables used here

`POSTGRES_PASSWORD`, `SESSION_SECRET` (both required), `PUBLIC_URL` (→ `DASHBOARD_ORIGIN`), `TRUST_PROXY`, `COOKIE_SECURE`, `BIND_ADDR`, `HOST_PORT`, `OPENROUTER_API_KEY`, `HTTPSMS_API_KEY`, `HTTPSMS_FROM`, `CAREGIVER_SMS_TO`, `VOICE_TIMEZONE`, `SEED_CAREGIVER_EMAIL`, `SEED_CAREGIVER_PASSWORD`, `CLOUDFLARED_IMAGE`. Everything else uses the defaults in [../README.md](../README.md).
