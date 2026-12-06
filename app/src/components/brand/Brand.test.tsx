import { render, screen, waitFor } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import { AppSplash, CardsSkeleton, PageLoader, Spinner } from './Loader'
import { Logo } from './Logo'

const reduced = ({ children }: { children: ReactNode }) => <MotionConfig reducedMotion="always">{children}</MotionConfig>

it('renders every logo lockup with an accessible name when titled', () => {
  for (const variant of ['icon', 'horizontal', 'stacked', 'wordmark'] as const) {
    const { unmount } = render(<Logo variant={variant} title="Bindu" />)
    const svg = screen.getByRole('img', { name: 'Bindu' })
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(0)
    unmount()
  }
})

it('is decorative without a title and keeps the icon square', () => {
  const { container } = render(<Logo size={40} />)
  const svg = container.querySelector('svg')!
  expect(svg).toHaveAttribute('aria-hidden', 'true')
  expect(svg).toHaveAttribute('width', '40')
  expect(svg).toHaveAttribute('height', '40')
})

it('animates the logo only when asked and motion is allowed', () => {
  const { container, rerender } = render(<Logo animated />)
  expect(container.querySelector('svg')).toHaveAttribute('data-animated', 'true')
  rerender(<Logo />)
  expect(container.querySelector('svg')).toHaveAttribute('data-animated', 'false')
})

it('keeps the logo and loaders static under reduced motion', () => {
  const { container } = render(
    <>
      <Logo animated variant="stacked" />
      <PageLoader />
      <Spinner />
    </>,
    { wrapper: reduced },
  )
  expect(container.querySelector('svg[data-animated]')).toHaveAttribute('data-animated', 'false')
  // loaders fall back to an opacity fade: no rotation, scale or ripple
  for (const el of container.querySelectorAll('[data-motion]')) expect(el).toHaveAttribute('data-motion', 'fade')
})

it('renders the loaders with a loading label and no visible text', () => {
  render(
    <>
      <AppSplash show />
      <PageLoader />
      <CardsSkeleton count={2} />
    </>,
  )
  const statuses = screen.getAllByRole('status', { name: 'Loading…' })
  expect(statuses).toHaveLength(3)
  for (const s of statuses) expect(s.textContent).toBe('')
})

it('removes the splash once start-up is done', async () => {
  const { rerender } = render(<AppSplash show />, { wrapper: reduced })
  expect(screen.getByTestId('app-splash')).toBeInTheDocument()
  rerender(<AppSplash show={false} />)
  await waitFor(() => expect(screen.queryByTestId('app-splash')).toBeNull())
})
