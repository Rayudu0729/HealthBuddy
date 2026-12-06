import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Integrations } from './Integrations'
import type { Device, McpServer } from '../types'

const device: Device = {
  id: 'bindu-001', name: 'Amma', last_seen: null, status: 'offline', open_alerts: 0,
  battery: null, battery_at: null, language: 'en', vitals: null,
}
const server = (over: Partial<McpServer> = {}): McpServer => ({
  id: 7, device_id: 'bindu-001', name: 'Home', url: 'https://mcp.example.com/mcp', auth_header_name: 'Authorization',
  auth_header_value: '••••1234', enabled: true, status: 'unknown', last_error: null, last_checked_at: null, tools: [], ...over,
})
const tools = [
  { id: 1, name: 'get_weather', description: 'Current weather', input_schema: {}, enabled: false, is_action: false, read_only_hint: true },
  { id: 2, name: 'add_reminder', description: 'Add a reminder', input_schema: {}, enabled: false, is_action: true, read_only_hint: false },
]
const res = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

afterEach(() => {
  vi.unstubAllGlobals()
})

it('shows a notice when integrations are disabled on the server', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res({ error: 'MCP integrations are disabled: MCP_SECRET_KEY is not set on the server', code: 'mcp_disabled' }, 503)))
  render(<Integrations devices={[device]} />)
  expect(await screen.findByText('Integrations are turned off on the server.')).toBeInTheDocument()
  expect(screen.getByText(/MCP_SECRET_KEY is not set/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add server' })).toBeNull()
})

it('adds a server, tests it, lists tools and toggles them', async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/v1/devices/bindu-001/mcp/servers' && method === 'GET') return res({ servers: [] })
    if (url === '/api/v1/devices/bindu-001/mcp/servers' && method === 'POST') return res({ server: server() }, 201)
    if (url === '/api/v1/mcp/servers/7/refresh') return res({ server: server({ status: 'connected', last_checked_at: '2026-12-06T10:00:00Z', tools }) })
    if (url === '/api/v1/mcp/tools/1') return res({ tool: { ...tools[0], ...JSON.parse(String(init!.body)) } })
    if (url === '/api/v1/mcp/tools/2') return res({ error: 'nope' }, 500)
    return res({ error: 'unexpected' }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  render(<Integrations devices={[device]} />)

  expect(await screen.findByText('No servers connected yet.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add server' }))
  await user.type(screen.getByLabelText('Name'), 'Home')
  await user.type(screen.getByLabelText('Server URL'), 'https://mcp.example.com/mcp')
  await user.type(screen.getByLabelText('Token or key (optional)'), 'secret-1234')
  await user.click(screen.getByRole('button', { name: 'Add and test' }))

  const card = await screen.findByRole('listitem', { name: 'Home' })
  const post = fetchMock.mock.calls.find(([u, i]) => u.endsWith('/mcp/servers') && i?.method === 'POST')!
  expect(JSON.parse(String(post[1]!.body))).toEqual({ name: 'Home', url: 'https://mcp.example.com/mcp', header_name: null, header_value: 'secret-1234' })
  expect(within(card).getByText('Connected')).toBeInTheDocument()
  expect(within(card).getByText('Auth: Authorization ••••1234')).toBeInTheDocument()
  expect(within(card).queryByText(/secret-1234/)).toBeNull()
  expect(within(card).getByText('Tools (2)')).toBeInTheDocument()
  expect(within(card).getByText('read-only')).toBeInTheDocument()

  const switches = within(card).getAllByRole('switch', { name: 'Use this tool' })
  const askFirst = within(card).getAllByRole('switch', { name: 'Ask wearer before running' })
  expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual(['false', 'false'])
  expect(askFirst.map((s) => s.getAttribute('aria-checked'))).toEqual(['false', 'true'])

  await user.click(switches[0])
  await waitFor(() => expect(switches[0]).toHaveAttribute('aria-checked', 'true'))
  expect(fetchMock).toHaveBeenCalledWith('/api/v1/mcp/tools/1', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ enabled: true }) }))

  // a failed save reverts the switch and shows the error
  await user.click(askFirst[1])
  expect(await within(card).findByText('nope')).toBeInTheDocument()
  expect(askFirst[1]).toHaveAttribute('aria-checked', 'true')
})

it('shows the error status and deletes a server after confirmation', async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') return res(null, 204)
    if (url.endsWith('/refresh')) return res({ server: server({ status: 'error', last_error: 'HTTP 401' }) })
    return res({ servers: [server({ tools })] })
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('confirm', vi.fn(() => true))
  const user = userEvent.setup()
  render(<Integrations devices={[device]} />)

  const card = await screen.findByRole('listitem', { name: 'Home' })
  expect(within(card).getByText('Not tested')).toBeInTheDocument()
  await user.click(within(card).getByRole('button', { name: /Test \/ refresh/ }))
  expect(await within(card).findByText('HTTP 401')).toBeInTheDocument()
  expect(within(card).getByText('Error')).toBeInTheDocument()

  await user.click(within(card).getByRole('button', { name: 'Delete Home' }))
  expect(fetchMock).toHaveBeenCalledWith('/api/v1/mcp/servers/7', expect.objectContaining({ method: 'DELETE' }))
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Home' })).toBeNull())
  expect(screen.getByText('No servers connected yet.')).toBeInTheDocument()
})
