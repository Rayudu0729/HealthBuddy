-- Vitals (VITALS events), battery (HEARTBEAT/BATTERY_LOW), per-device assistant language,
-- voice action, and the TTS cache for fixed device prompts.
CREATE TABLE vitals (
  id serial PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id),
  event_id text NOT NULL,
  hr integer NOT NULL,
  spo2 integer NOT NULL,
  measured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vitals_device_idx ON vitals (device_id, id);

ALTER TABLE devices ADD COLUMN battery integer;
ALTER TABLE devices ADD COLUMN battery_at timestamptz;
ALTER TABLE devices ADD COLUMN language text NOT NULL DEFAULT 'en';

ALTER TABLE voice_exchanges ADD COLUMN action text NOT NULL DEFAULT 'none';

-- Generated prompt audio (16 kHz mono 16-bit WAV, base64), keyed by the ETag of name+lang+text+model+voice.
CREATE TABLE voice_prompts (
  etag text PRIMARY KEY,
  name text NOT NULL,
  lang text NOT NULL,
  audio_b64 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
