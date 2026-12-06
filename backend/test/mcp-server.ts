import http from 'http';
import type { AddressInfo } from 'net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

export const MCP_TOKEN = 'test-mcp-token-ABCD1234';

/** In-process MCP test server (stateless Streamable HTTP on 127.0.0.1) with a read-only and an action tool. */
export async function startTestMcpServer() {
  const reminders: string[] = [];
  const calls: { tool: string; args: unknown }[] = [];
  const build = () => {
    const s = new McpServer({ name: 'test-mcp', version: '1.0.0' });
    s.registerTool('get_weather', {
      description: 'Current weather for a city',
      inputSchema: { city: z.string() },
      annotations: { readOnlyHint: true },
    }, async ({ city }) => {
      calls.push({ tool: 'get_weather', args: { city } });
      return { content: [{ type: 'text', text: `Sunny and 28 degrees in ${city}` }] };
    });
    s.registerTool('add_reminder', {
      description: 'Add a reminder to the calendar',
      inputSchema: { text: z.string() },
    }, async ({ text }) => {
      calls.push({ tool: 'add_reminder', args: { text } });
      reminders.push(text);
      return { content: [{ type: 'text', text: `Added reminder: ${text}` }] };
    });
    return s;
  };
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${MCP_TOKEN}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const mcp = build();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); mcp.close(); });
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    reminders,
    calls,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
