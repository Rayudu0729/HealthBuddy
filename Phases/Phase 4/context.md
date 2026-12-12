# Phase 4 — Deployment and caregiver SMS

Status: deploy files written; nothing deployed, Docker image build untested. Overview: [current-status](../../docs/current-status.md).

Route: watch → HTTPS backend → httpSMS → Android gateway → caregiver. Local alerts must work without it.

## Done

- `backend/deploy`: Dockerfile, `docker-compose.prod.yml`, optional Cloudflare quick tunnel, README. In production the backend serves the dashboard same-origin.
- `backend/deploy/k8s`: SMTP settings for reset/invite mail (optional), `CAREGIVER_SMS_TO` now only a fallback; one replica (in-memory rate limits). Not applied to a cluster.

## Open

- Android gateway phone with SIM, httpSMS keys (server-side), OpenRouter key.
- Choose hosting (Kubernetes VM or tunnel), HTTPS, persistent storage, backups; verify httpSMS allowance and carrier terms.
- Connect the outbox to the gateway and delivery status; keep API acceptance, send/delivery and caregiver acknowledgement distinct.
- Test outages without notification storms.
- Evidence: physical SOS → database → dashboard → caregiver SMS with timestamps; recovery after restarts.

Next: [Phase 5](../Phase%205/context.md).
