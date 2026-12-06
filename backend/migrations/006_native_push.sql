-- Native app (Capacitor) sign-in: bearer tokens instead of the session cookie, which a
-- cross-origin webview (capacitor://localhost, https://localhost) can't rely on.
-- Only the SHA-256 of the token is stored.
CREATE TABLE caregiver_tokens (
  id serial PRIMARY KEY,
  caregiver_id integer NOT NULL REFERENCES caregivers(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

-- FCM registration tokens of the caregiver's phones (one row per phone; re-registering moves it).
CREATE TABLE push_tokens (
  token text PRIMARY KEY,
  caregiver_id integer NOT NULL REFERENCES caregivers(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_tokens_caregiver_idx ON push_tokens (caregiver_id);
