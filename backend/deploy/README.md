# Hosting the Bindu backend + dashboard

One container runs the API **and** serves the built dashboard (`app/dist`) at `/`. Because both share one origin, the session cookie, SSE (`/api/v1/stream`) and the call WebSocket (`/api/v1/call/ws`) work with no CORS setup. Postgres runs next to it with a named volume (`pgdata`). Nothing here creates accounts or deploys anything by itself.

Files:

| File | Purpose |
| - | - |
| `Dockerfile` | Multi-stage: builds `app/`, builds `backend/`, slim runtime. Applies migrations on every start, then runs the server. Build context = **repo root**. |
| `Dockerfile.dockerignore` | Keeps `node_modules`, `dist`, `firmware/`, `.env` and the device token out of the build context. |
| `docker-compose.prod.yml` | `db` (postgres:16 + volume), `backend`, and the optional `cloudflared` quick tunnel (profile `tunnel`). |
| `.env.example` | Settings for the compose file; copy to `backend/deploy/.env` (git-ignored). |

Run from the repo root; `C` = the compose file:

```sh
C="docker compose -f backend/deploy/docker-compose.prod.yml"
docker build -f backend/deploy/Dockerfile -t bindu-backend .    # image only (optional; compose builds it too)
```

## (a) Laptop + Cloudflare quick tunnel (free, no account)

For demos: watch and caregivers reach the laptop via a public `https://<random>.trycloudflare.com` URL.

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

## Kubernetes

Manifests in [`k8s/`](k8s) (Kustomize): namespace `bindu`, Postgres StatefulSet (5Gi PVC), backend Deployment (+ dashboard, same image), Service, Ingress (nginx + cert-manager), NetworkPolicy. Nothing here has been applied to a real cluster.

- **One replica only.** `replicas: 1` + `Recreate`: call state, live voice sessions, pending MCP confirmations and the sign-up/login/pairing rate limits are in process memory. No HPA.
- **Mail (password reset, invites):** set `SMTP_HOST`/`SMTP_PORT`/`SMTP_FROM` in `configmap.yaml` and `SMTP_USER`/`SMTP_PASS` in the Secret. Any SMTP server works, e.g. Gmail (`smtp.gmail.com`, port 587, an app password). `SMTP_HOST` empty = no mail is sent; links appear only in the server log. Links use `DASHBOARD_ORIGIN`, so it must be the public URL.
- `CAREGIVER_SMS_TO` is only a fallback for watches with no emergency contacts.
- Probes use `GET /health`. A wait-for-Postgres initContainer is needed because the image runs migrations once without retry.

Prerequisites: a cluster with a default StorageClass, [ingress-nginx](https://kubernetes.github.io/ingress-nginx/) and [cert-manager](https://cert-manager.io/), DNS for your host pointing at the ingress.

```sh
# 1. build + push the image (repo root)
docker build -f backend/deploy/Dockerfile -t <registry>/bindu-backend:<tag> .
docker push <registry>/bindu-backend:<tag>

# 2. edit k8s/kustomization.yaml (images: newName/newTag), k8s/ingress.yaml (host, tls) and
#    k8s/configmap.yaml (DASHBOARD_ORIGIN=https://<host>); same image in k8s/seed-job.yaml

# 3. Let's Encrypt issuer (once; set your email first)
kubectl apply -f backend/deploy/k8s/clusterissuer.example.yaml

# 4. secret from an env file (git-ignored: k8s/secret.env). Keys: see k8s/secret.example.yaml
kubectl apply -f backend/deploy/k8s/namespace.yaml
kubectl -n bindu create secret generic bindu-secrets --from-env-file=backend/deploy/k8s/secret.env

# 5. deploy
kubectl apply -k backend/deploy/k8s
kubectl -n bindu rollout status deploy/backend

# 6. demo caregiver + device token (run once; re-running ROTATES the token)
kubectl apply -f backend/deploy/k8s/seed-job.yaml
kubectl -n bindu logs job/bindu-seed
kubectl -n bindu delete job bindu-seed

# URL
kubectl -n bindu get ingress bindu
```

Watch: set `CONFIG_BINDU_BACKEND_URL` to `https://<host>` (see "Point the watch at the server" above); the call WebSocket is `wss://<host>/api/v1/call/ws`.

Logs: `kubectl -n bindu logs deploy/backend -f`. Upgrade: push a new tag, change `newTag`, `kubectl apply -k backend/deploy/k8s` (migrations run on start; brief downtime because of `Recreate`). Backups of the Postgres volume are **not** included (e.g. `kubectl -n bindu exec postgres-0 -- pg_dump -U bindu bindu > backup.sql`).

### NodePort variant (single-node k3s, no ingress/TLS)

`kubectl apply -k backend/deploy/k8s-nodeport` uses image `mrrayudu/bindu-backend:<tag>` (set `newTag`) and exposes the dashboard + API on `http://<node-ip>:30300`. Create the `bindu-secrets` Secret first (see above), then run `seed-job.yaml` with the same image. Plain HTTP: the browser microphone needs HTTPS, so use the ingress variant or a tunnel for in-browser calls.

### Firebase push (FCM, Android)

1. Firebase console → Project settings → Service accounts → **Generate new private key**; save it as `backend/service-account.json` (git-ignored; also excluded from the Docker build context). Cloud Messaging API (V1) must be enabled.
2. Create the Secret (if it exists: add `--dry-run=client -o yaml | kubectl apply -f -`):
   `kubectl --context pocket-k3s -n bindu create secret generic bindu-firebase --from-file=service-account.json=backend/service-account.json`
3. The `k8s-nodeport` overlay mounts it at `/etc/bindu/firebase` and sets `FIREBASE_SERVICE_ACCOUNT_FILE=/etc/bindu/firebase/service-account.json` (for the base `k8s/`, uncomment the volume lines in `backend.yaml`).
4. Apply; the startup log shows `push: FCM enabled (project <id>)` (`push: disabled` when no file is set).

The Android app needs `app/android/app/google-services.json` for package `com.rayudu.bindu` and a build with `VITE_PUSH_ENABLED=true`. iOS push is not done (needs APNs).
