-- AI voice assistant exchanges (one row per POST /api/v1/voice/ask)
CREATE TABLE voice_exchanges (
  id serial PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id),
  transcript text,
  reply text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX voice_exchanges_device_idx ON voice_exchanges (device_id, id);
