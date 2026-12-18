import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthProvider } from '../auth'
import type { AuditEntry } from '../types'
import AdminPage from './AdminPage'

const entry = (id: number, action: string, outcome: AuditEntry['outcome'] = 'ok'): AuditEntry => ({
  id, at: '2026-12-18T10:00:00Z', actor_id: 2, actor_email: 'owner@x.io', actor_role: 'caregiver',
  action, device_id: 'bindu-001', target: null, outcome, ip: null,
})

function mockApi(entries: AuditEntry[]) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me')) return new Response(JSON.stringify({ caregiver: { id: 1, email: 'admin@x.io', name: 'Admin', role: 'admin' } }))
    return new Response(JSON.stringify({ entries }))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

it('lists audit entries with who, watch and outcome', async () => {
  mockApi([entry(2, 'access.denied', 'denied'), entry(1, 'location.locate')])
  render(<AuthProvider><AdminPage /></AuthProvider>)
  expect(await screen.findByText('location.locate')).toBeInTheDocument()
  // "access.denied" is also a filter option: look for the list entry's <strong>
  expect(screen.getAllByText('access.denied').some((el) => el.tagName === 'STRONG')).toBe(true)
  expect(screen.getByText('Denied')).toBeInTheDocument()
  expect(screen.getAllByText(/owner@x\.io \(caregiver\) · watch bindu-001/)).toHaveLength(2)
})

it('filters by action', async () => {
  const fetchMock = mockApi([])
  render(<AuthProvider><AdminPage /></AuthProvider>)
  expect(await screen.findByText('No entries match.')).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByLabelText('Action'), 'auth.login_failed')
  await userEvent.click(screen.getByRole('button', { name: 'Show' }))
  const urls = fetchMock.mock.calls.map((c) => String(c[0]))
  expect(urls.some((u) => u.includes('/admin/audit?action=auth.login_failed'))).toBe(true)
})
