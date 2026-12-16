import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AddWatchPage from './AddWatchPage'

const live = vi.hoisted(() => ({
  refresh: vi.fn(async () => {}),
  upsertDevice: vi.fn(),
}))
vi.mock('../live', () => ({ useLive: () => live }))
vi.mock('../lib/platform', async (orig) => ({
  ...(await orig<typeof import('../lib/platform')>()),
  isNative: true,
}))
const ble = vi.hoisted(() => ({
  scanWatches: vi.fn<typeof import('../lib/bleProv').scanWatches>(async () => {}),
  stopScan: vi.fn(async () => {}),
  connectWatch: vi.fn(),
}))
vi.mock('../lib/bleProv', async (orig) => ({
  ...(await orig<typeof import('../lib/bleProv')>()),
  ...ble,
}))

it('offers Bluetooth setup in the native app, asks for the wearer first, and keeps the code fallback', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/watches/add']}>
      <Routes>
        <Route path="/watches/add" element={<AddWatchPage />} />
      </Routes>
    </MemoryRouter>,
  )
  expect(screen.queryByText(/needs the Android or iOS app/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Set up with Bluetooth' }))
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  expect(screen.getByLabelText("Wearer's name")).toHaveAccessibleDescription(/Enter a name/)
  expect(ble.scanWatches).not.toHaveBeenCalled()

  await user.type(screen.getByLabelText("Wearer's name"), 'Amma')
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByText('Find the watch')).toBeInTheDocument()
  expect(ble.scanWatches).toHaveBeenCalled()
  expect(await screen.findByText(/No watch found/)).toBeInTheDocument()

  await user.click(screen.getAllByRole('button', { name: 'Use a pairing code instead' })[0])
  expect(screen.getByLabelText('Pairing code')).toBeInTheDocument()
  expect(screen.getByLabelText("Wearer's name")).toHaveValue('Amma') // details carried over
})

it('shows the alphanumeric setup form as soon as a discovered watch is selected', async () => {
  const user = userEvent.setup()
  ble.scanWatches.mockImplementationOnce(async (found) => {
    found({ deviceId: 'watch-1', name: 'BINDU_123456' })
  })
  render(
    <MemoryRouter initialEntries={['/watches/add']}>
      <Routes>
        <Route path="/watches/add" element={<AddWatchPage />} />
      </Routes>
    </MemoryRouter>,
  )
  await user.click(screen.getByRole('button', { name: 'Set up with Bluetooth' }))
  await user.type(screen.getByLabelText("Wearer's name"), 'Amma')
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await user.click(await screen.findByRole('button', { name: 'BINDU_123456' }))

  const setupCode = screen.getByRole('textbox', { name: 'Setup code' })
  expect(setupCode).toBeVisible()
  await user.type(setupCode, 'AB2CD3EF')
  expect(setupCode).toHaveValue('AB2CD3EF')
  expect(ble.connectWatch).not.toHaveBeenCalled()
})
