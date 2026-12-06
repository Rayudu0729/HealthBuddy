-- GPS location attached by the watch to SOS / FALL (lat, lon in degrees; fix_age_s = age of the
-- GPS fix when the event happened), and MISSED_CALL direction ('incoming' / 'outgoing').
ALTER TABLE events ADD COLUMN lat double precision;
ALTER TABLE events ADD COLUMN lon double precision;
ALTER TABLE events ADD COLUMN fix_age_s integer;
ALTER TABLE events ADD COLUMN direction text;

ALTER TABLE alerts ADD COLUMN lat double precision;
ALTER TABLE alerts ADD COLUMN lon double precision;
ALTER TABLE alerts ADD COLUMN fix_age_s integer;
