-- Safe / unsafe zones per watch. While a watch has a zone it is asked for its location all the time (API.md "Zones").
CREATE TABLE geofences (
  id serial PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL,                 -- 'safe' | 'unsafe'
  lat double precision NOT NULL,
  lon double precision NOT NULL,
  radius_m integer NOT NULL,
  inside boolean,                     -- last known state, NULL = no fix checked yet
  out_count integer NOT NULL DEFAULT 0, -- fixes in a row outside while inside = true
  checked_at timestamptz,             -- GPS time of the last fix checked
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX geofences_device_idx ON geofences (device_id);

-- Zone name on ZONE_LEFT / ZONE_UNSAFE alerts (kept after the zone is deleted).
ALTER TABLE alerts ADD COLUMN zone text;
