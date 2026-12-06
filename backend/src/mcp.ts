import crypto from 'crypto';
import dns from 'dns';
import net from 'net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Agent, fetch as undiciFetch } from 'undici';
import { z } from 'zod';
import type { Bus } from './bus';
import type { Db } from './db';
import * as repo from './repo';
import type { PendingToolCall, ToolHost, ToolSpec } from './voice';

/**
 * Remote MCP servers (Streamable HTTP only, no stdio, no OAuth) that a caregiver connects per device.
 * The backend is the MCP client; the watch only talks to /voice/ask. SDK: @modelcontextprotocol/sdk 1.x
 * (Client + StreamableHTTPClientTransport). Connections are short-lived: connect, list or call, close.
 */
type Q = Db['query'];
type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;

export const CONNECT_TIMEOUT_MS = 10_000;
export const CALL_TIMEOUT_MS = 15_000;
export const MAX_RESPONSE_BYTES = 1_000_000;
export const MAX_TOOLS_EXPOSED = 32;
export const MAX_SERVERS_PER_DEVICE = 10;
const MAX_TOOLS_PER_SERVER = 100;
export const PENDING_TTL_MS = 60_000;
export const RESULT_MAX_CHARS = 2000;
const MAX_SCHEMA_CHARS = 8000;

export interface McpConfig {
  /** 32-byte key, 64 hex chars or base64. Empty = MCP integrations disabled. */
  secretKey: string;
  /** Dev only: allow http:// to localhost / private addresses and skip the SSRF address guard. */
  allowInsecure: boolean;
}

export class McpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

// ---- secrets: AES-256-GCM, stored as 'v1:iv:tag:ciphertext' (base64) ----
export function parseKey(raw: string | undefined): Buffer | null {
  const s = (raw ?? '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex');
  if (!/^[A-Za-z0-9+/_-]{42,44}={0,2}$/.test(s)) return null;
  const b = Buffer.from(s, 'base64');
  return b.length === 32 ? b : null;
}

export function encryptSecret(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function decryptSecret(enc: string, key: Buffer): string {
  const [v, iv, tag, ct] = enc.split(':');
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('Unknown secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

/** Masked form for API responses: the last 4 characters only for long values. */
export const maskSecret = (plain: string) => (plain.length >= 12 ? `••••${plain.slice(-4)}` : '••••');

// ---- URL validation and SSRF guard ----
const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) {
  blocked.addSubnet(a, p, 'ipv6');
}

/** Private, loopback, link-local (incl. 169.254.169.254 cloud metadata), CGNAT, multicast, reserved. */
export function isBlockedIp(ip: string): boolean {
  const addr = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const fam = net.isIP(addr);
  if (fam === 4) return blocked.check(addr, 'ipv4');
  if (fam !== 6) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  if (mapped) return blocked.check(mapped[1], 'ipv4');
  return blocked.check(addr, 'ipv6');
}

const bareHost = (h: string) => h.replace(/^\[|\]$/g, '').toLowerCase();
const isLocalName = (h: string) => h === 'localhost' || h.endsWith('.localhost');
const BLOCKED_MSG = 'URL points to a private, loopback, link-local or metadata address';

/** Synchronous checks (scheme, credentials, literal addresses). */
export function parseServerUrl(raw: string, allowInsecure: boolean): URL {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new McpError(400, 'Invalid URL'); }
  if (u.username || u.password) throw new McpError(400, 'URL must not contain a user name or password; use the auth header instead');
  const host = bareHost(u.hostname);
  const local = isLocalName(host) || (net.isIP(host) !== 0 && isBlockedIp(host));
  if (u.protocol === 'http:') {
    if (!(allowInsecure && local)) throw new McpError(400, 'URL must use https (http is only allowed for localhost or private addresses with MCP_ALLOW_INSECURE=1)');
  } else if (u.protocol !== 'https:') {
    throw new McpError(400, 'URL must use https');
  }
  if (!allowInsecure && local) throw new McpError(400, BLOCKED_MSG);
  u.hash = '';
  return u;
}

/** parseServerUrl + DNS resolution: every resolved address must be public (unless allowInsecure). */
export async function checkServerUrl(raw: string, allowInsecure: boolean): Promise<URL> {
  const u = parseServerUrl(raw, allowInsecure);
  const host = bareHost(u.hostname);
  if (allowInsecure || net.isIP(host)) return u;
  let addrs: dns.LookupAddress[];
  try { addrs = await dns.promises.lookup(host, { all: true, verbatim: true }); } catch { throw new McpError(400, `Cannot resolve host ${host}`); }
  if (!addrs.length || addrs.some((a) => isBlockedIp(a.address))) throw new McpError(400, BLOCKED_MSG);
  return u;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;
/** net.connect lookup that refuses blocked addresses at connect time (no DNS-rebinding window). */
export function guardedLookup(hostname: string, options: dns.LookupOptions | number, cb: LookupCb): void {
  const opts = typeof options === 'number' ? { family: options } : (options ?? {});
  dns.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = addrs as dns.LookupAddress[];
    if (!list.length || list.some((a) => isBlockedIp(a.address))) {
      return cb(Object.assign(new Error(`${BLOCKED_MSG} (${hostname})`), { code: 'EMCPBLOCKED' }));
    }
    if (opts.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  });
}

const guardedAgent = new Agent({ connect: { lookup: guardedLookup as never }, connectTimeout: CONNECT_TIMEOUT_MS });
const plainAgent = new Agent({ connectTimeout: CONNECT_TIMEOUT_MS });

/** Body capped at maxBytes; an over-size body errors the stream. */
function capResponse(res: Response, maxBytes: number): Response {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > maxBytes) {
    res.body?.cancel().catch(() => {});
    throw new Error(`MCP response larger than ${maxBytes} bytes`);
  }
  if (!res.body || [101, 204, 205, 304].includes(res.status)) return res;
  let seen = 0;
  const body = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctrl) {
      seen += chunk.byteLength;
      if (seen > maxBytes) ctrl.error(new Error(`MCP response larger than ${maxBytes} bytes`));
      else ctrl.enqueue(chunk);
    },
  }));
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** fetch for the MCP transport: URL re-checked per request (redirects included), guarded DNS, size cap. */
export function makeMcpFetch(allowInsecure: boolean, maxBytes = MAX_RESPONSE_BYTES): FetchLike {
  return async (url, init) => {
    const u = parseServerUrl(String(url), allowInsecure);
    const res = await undiciFetch(u, { ...(init as object), redirect: 'manual', dispatcher: allowInsecure ? plainAgent : guardedAgent } as never);
    return capResponse(res as unknown as Response, maxBytes);
  };
}

// ---- MCP client ----
export interface ServerConn { url: string; headers: Record<string, string> }
export interface ListedTool { name: string; description: string; inputSchema: unknown; readOnly: boolean }

async function withClient<T>(conn: ServerConn, allowInsecure: boolean, fn: (c: Client) => Promise<T>): Promise<T> {
  const transport = new StreamableHTTPClientTransport(new URL(conn.url), {
    fetch: makeMcpFetch(allowInsecure),
    requestInit: { headers: conn.headers },
    reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
  });
  const client = new Client({ name: 'bindu-backend', version: '0.1.0' });
  try {
    await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

export async function listServerTools(conn: ServerConn, allowInsecure: boolean): Promise<ListedTool[]> {
  return withClient(conn, allowInsecure, async (c) => {
    const out: ListedTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5 && out.length < MAX_TOOLS_PER_SERVER; page++) {
      const r = await c.listTools(cursor ? { cursor } : undefined, { timeout: CONNECT_TIMEOUT_MS });
      for (const t of r.tools) {
        if (typeof t.name !== 'string' || !t.name || t.name.length > 128 || out.some((o) => o.name === t.name)) continue;
        out.push({ name: t.name, description: String(t.description ?? t.title ?? ''), inputSchema: t.inputSchema, readOnly: t.annotations?.readOnlyHint === true });
      }
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    return out.slice(0, MAX_TOOLS_PER_SERVER);
  });
}

/** Tool result as plain text for the model (text blocks; structured content as JSON), truncated. */
export function resultToText(r: any): { ok: boolean; text: string } {
  const parts: string[] = [];
  for (const c of Array.isArray(r?.content) ? r.content : []) {
    if (c?.type === 'text' && typeof c.text === 'string') parts.push(c.text);
    else if (c?.type === 'resource' && typeof c.resource?.text === 'string') parts.push(c.resource.text);
    else if (typeof c?.type === 'string') parts.push(`[${c.type}]`);
  }
  if (!parts.length && r?.structuredContent != null) parts.push(JSON.stringify(r.structuredContent));
  if (!parts.length && r?.toolResult !== undefined) parts.push(JSON.stringify(r.toolResult));
  return { ok: !r?.isError, text: truncate(parts.join('\n').trim() || '(no content)', RESULT_MAX_CHARS) };
}

export async function callServerTool(conn: ServerConn, allowInsecure: boolean, name: string, args: Record<string, unknown>) {
  return withClient(conn, allowInsecure, async (c) => resultToText(await c.callTool({ name, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS })));
}

// ---- API bodies ----
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding', 'te', 'upgrade',
  'cookie', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id', 'origin']);
export const serverBody = z.object({
  name: z.string().trim().min(1).max(40),
  url: z.string().trim().min(1).max(2000),
  header_name: z.string().trim().max(64).nullish(),
  header_value: z.string().max(4096).nullish(),
  enabled: z.boolean().optional(),
}).strict();
export const serverPatch = serverBody.partial().strict();
export const toolPatch = z.object({ enabled: z.boolean().optional(), is_action: z.boolean().optional() }).strict();

/** Header name defaults to Authorization; a bare token then gets a "Bearer " prefix. */
function normalizeAuth(name: string | null | undefined, value: string | null | undefined): { name: string | null; value: string | null } {
  const v = (value ?? '').trim();
  const n = (name ?? '').trim();
  if (!v) {
    if (n) throw new McpError(400, 'header_value is required when header_name is set');
    return { name: null, value: null };
  }
  if (/[\r\n\0]/.test(v)) throw new McpError(400, 'header_value must be a single line');
  if (!n || n.toLowerCase() === 'authorization') return { name: n || 'Authorization', value: /^(Bearer|Basic|Token)\s/i.test(v) ? v : `Bearer ${v}` };
  if (!HEADER_NAME.test(n) || FORBIDDEN_HEADERS.has(n.toLowerCase())) throw new McpError(400, `header_name "${n}" is not allowed`);
  return { name: n, value: v };
}

// ---- tools for the model ----
const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_').replace(/_{2,}/g, '_').replace(/^_+|_+$/g, '') || 'x';
/** OpenAI-style function name `<server>__<tool>` (^[A-Za-z0-9_-]{1,64}$), unique within `used`. */
export function functionName(server: string, tool: string, used: Set<string>): string {
  const base = `${clean(server).slice(0, 24)}__${clean(tool)}`.slice(0, 64);
  let name = base;
  for (let i = 2; used.has(name); i++) name = base.slice(0, 64 - String(i).length - 1) + `_${i}`;
  used.add(name);
  return name;
}

function toParameters(schemaText: string): Record<string, unknown> {
  try {
    const s = JSON.parse(schemaText);
    if (s && typeof s === 'object' && !Array.isArray(s) && s.type === 'object' && schemaText.length <= MAX_SCHEMA_CHARS) {
      const { $schema: _drop, ...rest } = s;
      return { properties: {}, ...rest };
    }
  } catch { /* fall through */ }
  return { type: 'object', properties: {} };
}

const errText = (e: unknown, secret?: string | null) => {
  let m = String((e as Error)?.message ?? e ?? 'error');
  if (secret) m = m.split(secret).join('••••');
  return truncate(m.replace(/\s+/g, ' ').trim(), 300);
};

interface Binding { fn: string; serverName: string; tool: string; conn: ServerConn; secret: string | null }

export class McpService {
  readonly key: Buffer | null;
  readonly disabledReason: string;
  readonly allowInsecure: boolean;
  private pending = new Map<string, PendingToolCall & { expiresAt: number }>();

  constructor(private q: Q, private bus: Bus, cfg: McpConfig | undefined) {
    this.key = parseKey(cfg?.secretKey);
    this.allowInsecure = !!cfg?.allowInsecure;
    this.disabledReason = !cfg?.secretKey
      ? 'MCP integrations are disabled: MCP_SECRET_KEY is not set on the server'
      : 'MCP integrations are disabled: MCP_SECRET_KEY must be 32 bytes (64 hex characters or base64)';
  }

  get enabled() { return this.key !== null; }
  assertEnabled() { if (!this.key) throw new McpError(503, this.disabledReason, 'mcp_disabled'); }

  private secretOf(row: any): string | null {
    if (!row.auth_value_enc || !this.key) return null;
    try { return decryptSecret(row.auth_value_enc, this.key); } catch { return null; }
  }
  private connOf(row: any): ServerConn {
    const secret = this.secretOf(row);
    return { url: row.url, headers: row.auth_header_name && secret ? { [row.auth_header_name]: secret } : {} };
  }

  mapTool(r: any) {
    let schema: unknown = {};
    try { schema = JSON.parse(r.input_schema); } catch { /* keep {} */ }
    return {
      id: r.id as number, server_id: r.server_id as number, name: r.name as string, description: r.description ?? '',
      input_schema: schema, enabled: !!r.enabled, is_action: !!r.is_action, read_only_hint: !!r.read_only_hint,
    };
  }
  mapServer(r: any, tools: any[]) {
    const secret = r.auth_value_enc ? this.secretOf(r) : null;
    return {
      id: r.id as number, device_id: r.device_id as string, name: r.name as string, url: r.url as string,
      auth_header_name: r.auth_header_name ?? null,
      auth_header_value: r.auth_value_enc ? (secret ? maskSecret(secret) : '••••') : null,
      enabled: !!r.enabled, status: r.status as 'unknown' | 'connected' | 'error', last_error: r.last_error ?? null,
      last_checked_at: r.last_checked_at ? new Date(r.last_checked_at).toISOString() : null,
      created_at: new Date(r.created_at).toISOString(), updated_at: new Date(r.updated_at).toISOString(),
      tools: tools.filter((t) => t.server_id === r.id).map((t) => this.mapTool(t)),
    };
  }

  async listServers(deviceId: string) {
    const { rows } = await this.q('SELECT * FROM mcp_servers WHERE device_id = $1 ORDER BY id', [deviceId]);
    const { rows: tools } = await this.q(
      'SELECT t.* FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id WHERE s.device_id = $1 ORDER BY t.id', [deviceId]);
    return rows.map((r) => this.mapServer(r, tools));
  }

  private async serverWithTools(id: number) {
    const { rows } = await this.q('SELECT * FROM mcp_servers WHERE id = $1', [id]);
    const { rows: tools } = await this.q('SELECT * FROM mcp_tools WHERE server_id = $1 ORDER BY id', [id]);
    return this.mapServer(rows[0], tools);
  }

  /** Server row if it belongs to one of the caregiver's devices. */
  async ownedServerRow(caregiverId: number, serverId: number) {
    if (!Number.isInteger(serverId)) return null;
    const { rows } = await this.q(
      'SELECT s.* FROM mcp_servers s JOIN caregiver_devices cd ON cd.device_id = s.device_id WHERE s.id = $1 AND cd.caregiver_id = $2',
      [serverId, caregiverId]);
    return rows[0] ?? null;
  }

  private async assertNameFree(deviceId: string, name: string, exceptId = 0) {
    const { rows } = await this.q('SELECT id, name FROM mcp_servers WHERE device_id = $1', [deviceId]);
    if (rows.some((r) => r.id !== exceptId && String(r.name).toLowerCase() === name.toLowerCase())) {
      throw new McpError(409, `A server named "${name}" already exists for this device`);
    }
    return rows.length;
  }

  async createServer(deviceId: string, caregiverId: number, b: z.infer<typeof serverBody>) {
    const count = await this.assertNameFree(deviceId, b.name);
    if (count >= MAX_SERVERS_PER_DEVICE) throw new McpError(400, `At most ${MAX_SERVERS_PER_DEVICE} servers per device`);
    const url = (await checkServerUrl(b.url, this.allowInsecure)).href;
    const auth = normalizeAuth(b.header_name, b.header_value);
    const now = new Date();
    const { rows } = await this.q(
      `INSERT INTO mcp_servers (device_id, name, url, auth_header_name, auth_value_enc, enabled, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
      [deviceId, b.name, url, auth.name, auth.value ? encryptSecret(auth.value, this.key!) : null, b.enabled ?? true, caregiverId, now]);
    return this.serverWithTools(rows[0].id);
  }

  async updateServer(row: any, b: z.infer<typeof serverPatch>) {
    const name = b.name ?? row.name;
    if (b.name !== undefined) await this.assertNameFree(row.device_id, name, row.id);
    const url = b.url !== undefined ? (await checkServerUrl(b.url, this.allowInsecure)).href : row.url;
    let authName = row.auth_header_name as string | null;
    let authEnc = row.auth_value_enc as string | null;
    if (b.header_value !== undefined) {
      const a = normalizeAuth(b.header_name !== undefined ? b.header_name : (b.header_value ? authName : null), b.header_value);
      authName = a.name;
      authEnc = a.value ? encryptSecret(a.value, this.key!) : null;
    } else if (b.header_name !== undefined) {
      if (!authEnc) throw new McpError(400, 'header_value is required when header_name is set');
      authName = normalizeAuth(b.header_name || 'Authorization', 'x').name;
    }
    const connChanged = url !== row.url || authName !== row.auth_header_name || authEnc !== row.auth_value_enc;
    await this.q(
      `UPDATE mcp_servers SET name = $2, url = $3, auth_header_name = $4, auth_value_enc = $5, enabled = $6, updated_at = $7,
       status = $8, last_error = $9 WHERE id = $1`,
      [row.id, name, url, authName, authEnc, b.enabled ?? row.enabled, new Date(),
        connChanged ? 'unknown' : row.status, connChanged ? null : row.last_error]);
    return this.serverWithTools(row.id);
  }

  async deleteServer(row: any) {
    await this.q('DELETE FROM mcp_tools WHERE server_id = $1', [row.id]);
    await this.q('DELETE FROM mcp_servers WHERE id = $1', [row.id]);
  }

  /** Connect, list tools, upsert them keeping caregiver toggles; status connected / error. */
  async refresh(row: any) {
    const secret = this.secretOf(row);
    try {
      await checkServerUrl(row.url, this.allowInsecure);
      const listed = await listServerTools(this.connOf(row), this.allowInsecure);
      const { rows: existing } = await this.q('SELECT * FROM mcp_tools WHERE server_id = $1', [row.id]);
      const byName = new Map(existing.map((t) => [t.name as string, t]));
      const now = new Date();
      for (const t of listed) {
        let schema = JSON.stringify(t.inputSchema ?? { type: 'object' });
        if (schema.length > 32_000) schema = '{"type":"object"}';
        const desc = truncate(t.description, 1000);
        const old = byName.get(t.name);
        if (old) {
          byName.delete(t.name);
          await this.q(
            'UPDATE mcp_tools SET description = $2, input_schema = $3, read_only_hint = $4, is_action = $5, updated_at = $6 WHERE id = $1',
            [old.id, desc, schema, t.readOnly, old.is_action_overridden ? old.is_action : !t.readOnly, now]);
        } else {
          await this.q(
            `INSERT INTO mcp_tools (server_id, name, description, input_schema, enabled, is_action, read_only_hint, updated_at)
             VALUES ($1,$2,$3,$4,false,$5,$6,$7)`,
            [row.id, t.name, desc, schema, !t.readOnly, t.readOnly, now]);
        }
      }
      for (const gone of byName.values()) await this.q('DELETE FROM mcp_tools WHERE id = $1', [gone.id]);
      await this.q("UPDATE mcp_servers SET status = 'connected', last_error = NULL, last_checked_at = $2 WHERE id = $1", [row.id, now]);
    } catch (e) {
      const msg = errText(e, secret);
      console.warn(`[mcp] refresh of server ${row.id} failed: ${msg}`);
      await this.q("UPDATE mcp_servers SET status = 'error', last_error = $2, last_checked_at = $3 WHERE id = $1", [row.id, msg, new Date()]);
    }
    return this.serverWithTools(row.id);
  }

  async updateTool(caregiverId: number, toolId: number, b: z.infer<typeof toolPatch>) {
    if (!Number.isInteger(toolId)) return null;
    const { rows } = await this.q(
      `SELECT t.* FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id
       JOIN caregiver_devices cd ON cd.device_id = s.device_id WHERE t.id = $1 AND cd.caregiver_id = $2`, [toolId, caregiverId]);
    const t = rows[0];
    if (!t) return null;
    const overridden = b.is_action !== undefined ? true : !!t.is_action_overridden;
    const { rows: out } = await this.q(
      'UPDATE mcp_tools SET enabled = $2, is_action = $3, is_action_overridden = $4, updated_at = $5 WHERE id = $1 RETURNING *',
      [t.id, b.enabled ?? t.enabled, b.is_action ?? t.is_action, overridden, new Date()]);
    return this.mapTool(out[0]);
  }

  // ---- voice ----
  getPending(deviceId: string): PendingToolCall | null {
    const p = this.pending.get(deviceId);
    if (!p) return null;
    if (p.expiresAt <= Date.now()) { this.pending.delete(deviceId); return null; }
    return p;
  }

  /** Tools for the voice assistant: enabled tools of enabled servers, at most 32; null when MCP is disabled. */
  async voiceHost(deviceId: string): Promise<ToolHost | null> {
    if (!this.key) return null;
    const { rows } = await this.q(
      `SELECT t.name AS tool_name, t.description, t.input_schema, t.is_action, s.*
       FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id
       WHERE s.device_id = $1 AND s.enabled = true AND t.enabled = true ORDER BY s.id, t.id`, [deviceId]);
    const used = new Set<string>();
    const specs: ToolSpec[] = [];
    const bindings = new Map<string, Binding>();
    for (const r of rows.slice(0, MAX_TOOLS_EXPOSED)) {
      const fn = functionName(r.name, r.tool_name, used);
      specs.push({ name: fn, description: truncate(r.description || r.tool_name, 500), parameters: toParameters(r.input_schema), isAction: !!r.is_action });
      bindings.set(fn, { fn, serverName: r.name, tool: r.tool_name, conn: this.connOf(r), secret: this.secretOf(r) });
    }
    return {
      tools: specs,
      run: (name, args) => this.runTool(deviceId, bindings.get(name), args),
      pending: {
        get: () => this.getPending(deviceId),
        set: (p) => { this.pending.set(deviceId, { ...p, expiresAt: Date.now() + PENDING_TTL_MS }); },
        clear: () => { this.pending.delete(deviceId); },
      },
    };
  }

  /** Runs one tool and logs an MCP_TOOL_CALL event (server, tool, ok, error, duration; never the arguments). */
  private async runTool(deviceId: string, b: Binding | undefined, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
    if (!b) return { ok: false, text: 'Error: this tool is no longer available.' };
    const start = Date.now();
    let out: { ok: boolean; text: string };
    let error: string | null = null;
    try {
      out = await callServerTool(b.conn, this.allowInsecure, b.tool, args);
      if (!out.ok) error = truncate(out.text, 200);
    } catch (e) {
      error = errText(e, b.secret);
      out = { ok: false, text: `Error: ${error}` };
    }
    const ms = Date.now() - start;
    try {
      const ev = await repo.insertServerEvent(this.q, deviceId, 'MCP_TOOL_CALL', ms, crypto.randomUUID(), null,
        { server: b.serverName, tool: b.tool, ok: out.ok, error, duration_ms: ms });
      this.bus.publish({ kind: 'event', deviceId, data: ev });
    } catch (e) {
      console.warn('[mcp] could not log tool call:', (e as Error).message);
    }
    return out;
  }
}
