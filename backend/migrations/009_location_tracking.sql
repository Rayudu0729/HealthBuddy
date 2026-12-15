-- On-demand location: caregiver "Locate now" and live tracking sessions (contract in API.md).
-- location_requests: one row per device with the pending command state the watch polls.
CREATE TABLE location_requests (
  device_id text PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  locate_requested_at timestamptz,
  locate_requested_by integer REFERENCES caregivers(id) ON DELETE SET NULL,
  track_started_at timestamptz,
  track_started_by integer REFERENCES caregivers(id) ON DELETE SET NULL,
  track_until timestamptz,
  track_interval_s integer
);

-- Fixes (or "no fix" answers) uploaded by the watch for a locate request or a tracking session.
CREATE TABLE location_fixes (
  id serial PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  reason text NOT NULL,          -- 'locate' | 'track'
  status text NOT NULL,          -- 'fix' | 'no_fix' | 'disabled'
  lat double precision,
  lon double precision,
  fix_age_s integer,
  sats integer,
  hdop real,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX location_fixes_device_idx ON location_fixes (device_id, id);
