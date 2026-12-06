import { MotionConfig } from 'motion/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './auth'
import { i18nReady } from './i18n'
import './styles.css'

const root = createRoot(document.getElementById('root')!)

// Render at once (the splash draws while /me loads), then again when the saved / detected UI language
// is ready (non-English locales are lazy chunks) so content never paints English-then-swap.
// Same tree both times: the splash keeps animating and AuthProvider is not remounted.
const render = (ready: boolean) =>
  root.render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <AuthProvider>
            <App ready={ready} />
          </AuthProvider>
        </BrowserRouter>
      </MotionConfig>
    </StrictMode>,
  )

render(false)
void i18nReady.finally(() => render(true))
