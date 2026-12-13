import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import type { Device } from '../types'
import AddWatchPage from './AddWatchPage'
import InvitePage from './InvitePage'

const live = vi.hoisted(() => ({ refresh: vi.fn(async () => {}), upsertDevice: vi.fn() }))
vi.mock('../live', () => ({ useLive: () => live }))
vi.mock('../auth', () => ({ useAuth: () => ({ caregiver: { id: 1, email: 'me@b.in', name: 'Me' } }) }))

const device: Device = {
  id: 'bindu-3fa2c1', name: 'Amma', last_seen: null, status: 'offline', open_alerts: 0,
  battery: null, battery_at: null, language: 'te', vitals: null, age: 72, notes: null,
}
const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function DeviceStub() {
  return <p>device page {useParams().deviceId}</p>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/watches/add" element={<AddWatchPage />} />
        <Route path="/invite" element={<InvitePage />} />
        <Route path="/devices/:deviceId" element={<DeviceStub />} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('pairs a watch with its 6-digit code and opens the device page', async () => {
  const fetchMock = vi.fn().mockResolvedValue(res({ device }, 201))
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  renderAt('/watches/add')
  expect(screen.getByText(/it says its code aloud and prints it in the serial log/)).toBeInTheDocument()
  expect(screen.getByText(/Bluetooth setup needs the Android or iOS app/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Set up with Bluetooth' })).not.toBeInTheDocument()

  const code = screen.getByLabelText('Pairing code')
  expect(code).toHaveAttribute('inputmode', 'numeric')
  expect(code).toHaveAttribute('autocomplete', 'one-time-code')
  await user.type(code, '48a2')
  expect(code).toHaveValue('482') // digits only
  await user.click(screen.getByRole('button', { name: 'Add watch' }))
  expect(code).toHaveAttribute('aria-invalid', 'true')
  expect(code).toHaveAccessibleDescription(/Enter the 6-digit code/)
  expect(screen.getByLabelText("Wearer's name")).toHaveAccessibleDescription(/Enter a name/)
  expect(fetchMock).not.toHaveBeenCalled()

  await user.type(code, '1900')
  expect(code).toHaveValue('482190')
  await user.type(screen.getByLabelText("Wearer's name"), 'Amma')
  await user.selectOptions(screen.getByLabelText('Watch voice language'), 'te')
  await user.type(screen.getByLabelText('Age (optional)'), '72')
  await user.click(screen.getByRole('button', { name: 'Add watch' }))

  expect(await screen.findByText('device page bindu-3fa2c1')).toBeInTheDocument()
  expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/devices/pair')
  expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ code: '482190', name: 'Amma', language: 'te', age: 72 })
  expect(live.upsertDevice).toHaveBeenCalledWith(device)
  expect(live.refresh).toHaveBeenCalled()
})

it('explains an unknown or expired code', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res({ error: 'Code not found or expired' }, 404)))
  const user = userEvent.setup()
  renderAt('/watches/add')
  await user.type(screen.getByLabelText('Pairing code'), '000000')
  await user.type(screen.getByLabelText("Wearer's name"), 'Amma')
  await user.click(screen.getByRole('button', { name: 'Add watch' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Restart pairing on the watch')
})

it('accepts an invite from the link code', async () => {
  const fetchMock = vi.fn().mockResolvedValue(res({ device }))
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  renderAt('/invite?code=k7q2m9xd')
  expect(screen.getByLabelText('Code')).toHaveValue('K7Q2M9XD')
  await user.click(screen.getByRole('button', { name: 'Accept invite' }))
  expect(await screen.findByText('device page bindu-3fa2c1')).toBeInTheDocument()
  expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/invites/accept')
  expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ code: 'K7Q2M9XD' })
})

it('explains an invite for another email', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res({ error: 'Invite not found or expired' }, 404)))
  const user = userEvent.setup()
  renderAt('/invite?code=K7Q2M9XD')
  await user.click(screen.getByRole('button', { name: 'Accept invite' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Check that it was sent to me@b.in')
})
