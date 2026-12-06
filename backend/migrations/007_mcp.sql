-- Remote MCP servers a caregiver connected for a device, and the tools they expose. The voice
-- assistant may call enabled tools of enabled servers. auth_value_enc = AES-256-GCM
-- ('v1:iv:tag:ciphertext', base64) under MCP_SECRET_KEY; it is never returned by the API.
CREATE TABLE mcp_servers (
  id serial PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  auth_header_name text,
  auth_value_enc text,
  enabled boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'unknown',
  last_error text,
  last_checked_at timestamptz,
  created_by integer REFERENCES caregivers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mcp_servers_device_idx ON mcp_servers (device_id);

-- enabled defaults to false: the caregiver opts each tool in. is_action = "ask the wearer before
-- running"; true unless the server marks the tool readOnlyHint, overridable by the caregiver.
CREATE TABLE mcp_tools (
  id serial PRIMARY KEY,
  server_id integer NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  input_schema text NOT NULL DEFAULT '{"type":"object"}',
  enabled boolean NOT NULL DEFAULT false,
  is_action boolean NOT NULL DEFAULT true,
  is_action_overridden boolean NOT NULL DEFAULT false,
  read_only_hint boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (server_id, name)
);

-- Server-generated events with structured details (MCP_TOOL_CALL: {server, tool, ok, error, duration_ms}), JSON text.
ALTER TABLE events ADD COLUMN detail text;
