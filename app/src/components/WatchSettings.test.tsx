import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { Access, Device } from '../types'
import { WatchSettings } from './WatchSettings'

const live = vi.hoisted(() => ({ refresh: vi.fn(async () => {}), upsertDevice: vi.fn() }))
vi.mock('../live', () => ({ useLive: () => live }))
vi.mock('../auth', () => ({ useAuth: () => ({ caregiver: { id: 1, email: 'me@b.in', name: 'Me' } }) }))

const device: Device = {
  id: 'bindu-001', name: 'Amma', last_seen: null, status: 'offline', open_alerts: 0,
  battery: null, battery_at: null, language: 'en', vitals: null, age: 72, notes: 'Likes tea at 5',
}
const ownerAccess: Access = {
  role: 'owner',
  caregivers: [
    { id: 1, name: 'Me', email: 'me@b.in', role: 'owner' },
    { id: 2, name: 'Ravi', email: 'ravi@b.in', role: 'caregiver' },
  ],
  invites: [{ id: 5, email: 'sita@b.in', expires_at: '2026-12-19T10:00:00Z' }],
}
const res = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

type Handler = (method: string, url: string, body: unknown) => Response | undefined
function mockFetch(access: Access, contacts: { name: string; phone: string }[], extra: Handler = () => undefined) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const r = extra(method, url, body)
    if (r) return r
    if (url === '/api/v1/devices/bindu-001/access') return res(access)
    if (url === '/api/v1/devices/bindu-001/contacts' && method === 'GET') return res({ contacts })
    return res({ error: 'unexpected' }, 500)
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

function renderSettings() {
  const onSaved = vi.fn()
  render(
    <MemoryRouter initialEntries={['/devices/bindu-001']}>
      <Routes>
        <Route path="/devices/:deviceId" element={<WatchSettings device={device} onSaved={onSaved} />} />
        <Route path="/" element={<p>home</p>} />
      </Routes>
    </MemoryRouter>,
  )
  return onSaved
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  live.refresh.mockClear()
})

it('owner edits emergency contacts: validates, reorders and saves in SMS order', async () => {
  const fetchMock = mockFetch(ownerAccess, [], (method, url, body) =>
    method === 'PUT' && url.endsWith('/contacts') ? res(body) : undefined,
  )
  const user = userEvent.setup()
  renderSettings()
  expect(await screen.findByText('No contacts: alerts use the server default number.')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Add contact' }))
  await user.click(screen.getByRole('button', { name: 'Add contact' }))
  const [first, second] = screen.getAllByRole('listitem', { name: /Contact/ })
  await user.type(within(first).getByLabelText('Name'), 'Ravi')
  await user.type(within(first).getByLabelText('Phone'), '98450')
  await user.type(within(second).getByLabelText('Name'), 'Sita')
  await user.type(within(second).getByLabelText('Phone'), '+919845000002')
  await user.click(screen.getByRole('button', { name: 'Save contacts' }))
  expect(within(first).getByLabelText('Phone')).toHaveAccessibleDescription(/country code/)
  expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'PUT')).toBe(false)

  await user.clear(within(first).getByLabelText('Phone'))
  await user.type(within(first).getByLabelText('Phone'), '+919845000001')
  await user.click(screen.getByRole('button', { name: 'Move Sita up' }))
  await user.click(screen.getByRole('button', { name: 'Save contacts' }))
  expect(await screen.findByText('Saved', { selector: '[role=status]' })).toBeInTheDocument()
  const put = fetchMock.mock.calls.find(([, i]) => i?.method === 'PUT')!
  expect(JSON.parse(String(put[1]!.body))).toEqual({
    contacts: [
      { name: 'Sita', phone: '+919845000002' },
      { name: 'Ravi', phone: '+919845000001' },
    ],
  })
})

it('allows at most 5 contacts and flags duplicate numbers', async () => {
  const five = [1, 2, 3, 4, 5].map((n) => ({ name: `C${n}`, phone: `+9198450000${n.toString().padStart(2, '0')}` }))
  mockFetch(ownerAccess, five)
  const user = userEvent.setup()
  renderSettings()
  expect(await screen.findByDisplayValue('C5')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add contact' })).toBeDisabled()
  const rows = screen.getAllByRole('listitem', { name: /^C/ })
  await user.clear(within(rows[1]).getByLabelText('Phone'))
  await user.type(within(rows[1]).getByLabelText('Phone'), five[0].phone)
  await user.click(screen.getByRole('button', { name: 'Save contacts' }))
  expect(within(rows[1]).getByLabelText('Phone')).toHaveAccessibleDescription('This number is already in the list')
})

it('owner invites by email and sees the code and link to share', async () => {
  const fetchMock = mockFetch(ownerAccess, [], (method, url) =>
    method === 'POST' && url.endsWith('/invites')
      ? res({ invite: { id: 6, email: 'new@b.in', expires_at: '2026-12-19T10:00:00Z' }, code: 'K7Q2M9XD', link: 'https://bindu.example/invite?code=K7Q2M9XD', emailed: false }, 201)
      : undefined,
  )
  const user = userEvent.setup()
  renderSettings()
  expect(await screen.findByText('Pending invites')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Revoke\s+sita@b\.in/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Remove\s+Ravi/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Remove\s+Me/ })).toBeNull()

  await user.type(screen.getByLabelText('Invite by email'), 'new@b.in')
  await user.click(screen.getByRole('button', { name: 'Send invite' }))
  expect(await screen.findByText('K7Q2M9XD')).toBeInTheDocument()
  expect(screen.getByText('https://bindu.example/invite?code=K7Q2M9XD')).toBeInTheDocument()
  expect(screen.getByText(/Email is not set up on the server/)).toBeInTheDocument()
  const post = fetchMock.mock.calls.find(([u, i]) => u.endsWith('/invites') && i?.method === 'POST')!
  expect(JSON.parse(String(post[1]!.body))).toEqual({ email: 'new@b.in' })
})

it('owner removes the watch after confirming', async () => {
  const fetchMock = mockFetch(ownerAccess, [], (method, url) => (method === 'DELETE' && url === '/api/v1/devices/bindu-001' ? res(null, 204) : undefined))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const user = userEvent.setup()
  renderSettings()
  await user.click(await screen.findByRole('button', { name: 'Remove watch' }))
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/must be paired again/))
  expect(await screen.findByText('home')).toBeInTheDocument()
  expect(fetchMock.mock.calls.some(([u, i]) => u === '/api/v1/devices/bindu-001' && i?.method === 'DELETE')).toBe(true)
  expect(live.refresh).toHaveBeenCalled()
})

it('non-owner sees contacts read-only and can leave the watch', async () => {
  const access: Access = { role: 'caregiver', caregivers: ownerAccess.caregivers.map((c) => ({ ...c, role: c.id === 1 ? 'caregiver' : 'owner' })), invites: [] }
  const fetchMock = mockFetch(access, [{ name: 'Ravi', phone: '+919845000001' }], (method, url) =>
    method === 'DELETE' && url === '/api/v1/devices/bindu-001/caregivers/1' ? res(null, 204) : undefined,
  )
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const user = userEvent.setup()
  renderSettings()
  expect(await screen.findByText('+919845000001')).toBeInTheDocument()
  expect(screen.getByText('Only the watch owner can change contacts.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add contact' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remove watch' })).toBeNull()
  expect(screen.queryByLabelText('Invite by email')).toBeNull()

  await user.click(screen.getByRole('button', { name: 'Leave this watch' }))
  await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => u.endsWith('/caregivers/1') && i?.method === 'DELETE')).toBe(true))
  expect(await screen.findByText('home')).toBeInTheDocument()
})

it('saves the wearer profile with empty fields as null', async () => {
  const fetchMock = mockFetch(ownerAccess, [], (method, _url, body) =>
    method === 'PATCH' ? res({ device: { ...device, ...(body as object) } }) : undefined,
  )
  const user = userEvent.setup()
  const onSaved = renderSettings()
  const age = screen.getByLabelText('Age (optional)')
  expect(age).toHaveValue('72')
  expect(age).toHaveAttribute('inputmode', 'numeric')
  await user.clear(age)
  await user.clear(screen.getByLabelText('Notes (optional)'))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalled())
  const patch = fetchMock.mock.calls.find(([, i]) => i?.method === 'PATCH')!
  expect(JSON.parse(String(patch[1]!.body))).toEqual({ name: 'Amma', age: null, notes: null })
})
