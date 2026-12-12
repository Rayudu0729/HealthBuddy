-- Caregiver sign-up / password reset, watch pairing by code, sharing (owner/caregiver), emergency contacts.
-- Secrets (pairing secret, invite code, reset token) are stored only as SHA-256 hashes.
ALTER TABLE caregivers ADD COLUMN phone text;
ALTER TABLE caregivers ADD COLUMN password_changed_at timestamptz;
ALTER TABLE caregiver_devices ADD COLUMN role text NOT NULL DEFAULT 'owner';
ALTER TABLE devices ADD COLUMN hardware_id text;
ALTER TABLE devices ADD COLUMN wearer_age integer;
ALTER TABLE devices ADD COLUMN notes text;

CREATE TABLE pairing_requests (
  id serial PRIMARY KEY,
  hardware_id text NOT NULL,
  code text NOT NULL,
  secret_hash text NOT NULL UNIQUE,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  claimed_by integer REFERENCES caregivers(id) ON DELETE SET NULL,
  device_id text REFERENCES devices(id),
  token_id integer REFERENCES device_tokens(id)
);
CREATE INDEX pairing_requests_code_idx ON pairing_requests (code);
CREATE INDEX pairing_requests_hw_idx ON pairing_requests (hardware_id);

-- SMS recipients of a watch's alerts, in order (max 5, enforced by the API).
CREATE TABLE emergency_contacts (
  id serial PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  position integer NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX emergency_contacts_device_idx ON emergency_contacts (device_id, position);

CREATE TABLE device_invites (
  id serial PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  email text NOT NULL,
  code_hash text NOT NULL UNIQUE,
  invited_by integer REFERENCES caregivers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_by integer REFERENCES caregivers(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX device_invites_device_idx ON device_invites (device_id);

CREATE TABLE password_resets (
  id serial PRIMARY KEY,
  caregiver_id integer NOT NULL REFERENCES caregivers(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
