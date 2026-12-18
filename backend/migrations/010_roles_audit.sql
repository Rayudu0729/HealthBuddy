-- Account roles (R4): caregiver (default, signs up), wearer (created by a watch owner, linked to that
-- one watch with caregiver_devices.role = 'wearer'), admin (set with `npm run set-role`).
ALTER TABLE caregivers ADD COLUMN role text NOT NULL DEFAULT 'caregiver';

-- Critical actions, viewable by admins. Never holds passwords, tokens, phone numbers or coordinates.
CREATE TABLE audit_log (
  id serial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id integer REFERENCES caregivers(id) ON DELETE SET NULL,
  actor_email text,
  actor_role text,
  action text NOT NULL,
  device_id text,
  target text,
  outcome text NOT NULL DEFAULT 'ok',
  ip text
);
CREATE INDEX audit_log_at_idx ON audit_log (at);
