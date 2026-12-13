import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AuthProvider } from '../auth'
import Login from '../pages/Login'

const res = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status })

function Where() {
  const l = useLocation()
  return <output data-testid="where">{l.pathname + l.search}</output>
}

function renderLogin(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Login />
        <Where />
      </AuthProvider>
    </MemoryRouter>,
  )
}

/** fetch mock: /auth/me is signed out; other routes from the handler. */
function mockFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => (url.endsWith('/auth/me') ? res({ error: 'Unauthorized' }, 401) : handler(url, init)))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('signs up: checks the phone format first, then posts the new account', async () => {
  const fetchMock = mockFetch((url) =>
    url.endsWith('/auth/signup') ? res({ caregiver: { id: 9, email: 'a@b.in', name: 'Asha', phone: '+919876543210' } }, 201) : res({}, 404),
  )
  const user = userEvent.setup()
  renderLogin()
  await user.click(screen.getByRole('button', { name: 'Create an account' }))
  expect(screen.getByRole('heading', { name: 'Create account' })).toBeInTheDocument()

  await user.type(screen.getByLabelText('Your name'), 'Asha')
  await user.type(screen.getByLabelText('Email'), 'a@b.in')
  const phone = screen.getByLabelText('Mobile number')
  expect(phone).toHaveAttribute('type', 'tel')
  expect(phone).toHaveAccessibleDescription(/International format/)
  await user.type(phone, '9876543210')
  await user.type(screen.getByLabelText('Password'), 'longenough')
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  expect(phone).toHaveAttribute('aria-invalid', 'true')
  expect(phone).toHaveAccessibleDescription(/Enter the number with \+ and country code/)
  expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/auth/signup'))).toBe(false)

  await user.clear(phone)
  await user.type(phone, '+91 98765 43210')
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  const call = fetchMock.mock.calls.find(([u]) => u.endsWith('/auth/signup'))!
  expect(call[1]!.method).toBe('POST')
  expect(JSON.parse(String(call[1]!.body))).toEqual({ name: 'Asha', email: 'a@b.in', phone: '+919876543210', password: 'longenough' })
})

it('shows a friendly message when the email is already registered, and the rate-limit message on 429', async () => {
  let status = 409
  mockFetch(() => res({ error: 'x' }, status))
  const user = userEvent.setup()
  renderLogin()
  await user.click(screen.getByRole('button', { name: 'Create an account' }))
  await user.type(screen.getByLabelText('Your name'), 'Asha')
  await user.type(screen.getByLabelText('Email'), 'a@b.in')
  await user.type(screen.getByLabelText('Mobile number'), '+919876543210')
  await user.type(screen.getByLabelText('Password'), 'longenough')
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('This email is already registered')
  status = 429
  await user.click(screen.getByRole('button', { name: 'Create account' }))
  expect(await screen.findByText(/Too many tries/)).toBeInTheDocument()
})

it('forgot password always shows the same neutral confirmation', async () => {
  const fetchMock = mockFetch((url) => (url.endsWith('/auth/password/forgot') ? res({ ok: true }, 202) : res({}, 404)))
  const user = userEvent.setup()
  renderLogin()
  await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
  await user.type(screen.getByLabelText('Email'), 'nobody@b.in')
  await user.click(screen.getByRole('button', { name: 'Send reset link' }))
  expect(await screen.findByText(/If an account exists for that email/)).toBeInTheDocument()
  const call = fetchMock.mock.calls.find(([u]) => u.endsWith('/auth/password/forgot'))!
  expect(JSON.parse(String(call[1]!.body))).toEqual({ email: 'nobody@b.in' })
  await user.click(screen.getByRole('button', { name: 'Back to sign in' }))
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
})

it('reset link: validates, sets the password, clears the token from the URL and asks to sign in', async () => {
  const fetchMock = mockFetch((url) => (url.endsWith('/auth/password/reset') ? res(null, 204) : res({}, 404)))
  const user = userEvent.setup()
  renderLogin('/reset-password?token=tok123')
  expect(screen.getByRole('heading', { name: 'Set a new password' })).toBeInTheDocument()

  await user.type(screen.getByLabelText('New password'), 'newpass123')
  await user.type(screen.getByLabelText('Repeat new password'), 'different1')
  await user.click(screen.getByRole('button', { name: 'Save new password' }))
  expect(screen.getByLabelText('Repeat new password')).toHaveAccessibleDescription('The passwords do not match')

  await user.clear(screen.getByLabelText('Repeat new password'))
  await user.type(screen.getByLabelText('Repeat new password'), 'newpass123')
  await user.click(screen.getByRole('button', { name: 'Save new password' }))
  expect(await screen.findByText('Password changed. Sign in with your new password.')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
  const call = fetchMock.mock.calls.find(([u]) => u.endsWith('/auth/password/reset'))!
  expect(JSON.parse(String(call[1]!.body))).toEqual({ token: 'tok123', password: 'newpass123' })
})

it('reset link that is used or expired shows a clear error', async () => {
  mockFetch(() => res({ error: 'Invalid or expired link' }, 400))
  const user = userEvent.setup()
  renderLogin('/reset-password?token=old')
  await user.type(screen.getByLabelText('New password'), 'newpass123')
  await user.type(screen.getByLabelText('Repeat new password'), 'newpass123')
  await user.click(screen.getByRole('button', { name: 'Save new password' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('This link is invalid or has expired')
})
