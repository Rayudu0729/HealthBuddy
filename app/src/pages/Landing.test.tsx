import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import '../i18n'
import Landing from './Landing'

it('shows what the watch does for the chosen wearer and links to sign-in', async () => {
  render(
    <MemoryRouter>
      <Landing />
    </MemoryRouter>,
  )
  expect(screen.getByRole('button', { name: 'Older people' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('One button sends an SOS')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Bikers' }))
  expect(screen.getByRole('button', { name: 'Bikers' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('An SOS carries the last known location')).toBeInTheDocument()
  expect(screen.queryByText('One button sends an SOS')).toBeNull()

  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
})
