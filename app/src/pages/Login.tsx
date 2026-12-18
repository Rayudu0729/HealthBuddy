import { BellRing, ChevronDown, Globe, HeartPulse, Phone } from 'lucide-react'
import { motion } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { apiErrorText, ForgotForm, FormError, FormNotice, INPUT, LinkButton, ResetForm, SignupForm } from '../components/AuthForms'
import { Spinner } from '../components/brand/Loader'
import { Logo } from '../components/brand/Logo'
import { Scene } from '../components/brand/Scene'
import { btn, EASE_OUT } from '../components/ui'
import i18n, { currentLanguage, NATIVE_NAME, UI_LANGUAGES, type UiLanguage } from '../i18n'

const rise = (delay: number) => ({
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, ease: EASE_OUT, delay },
})

/** Compact app-language picker for the sign-in screen (each language in its own script). */
function LoginLanguage() {
  const { t } = useTranslation()
  return (
    <label className="relative inline-flex min-h-11 items-center rounded-full border border-line bg-surface/80 shadow-xs">
      <span className="sr-only">{t('lang.label')}</span>
      <Globe className="pointer-events-none absolute left-3 size-5 text-muted" aria-hidden />
      <select
        className="min-h-11 cursor-pointer appearance-none rounded-full bg-transparent py-1 pr-10 pl-10 text-base font-semibold text-ink"
        value={currentLanguage()}
        onChange={(e) => void i18n.changeLanguage(e.target.value as UiLanguage)}
      >
        {UI_LANGUAGES.map((l) => (
          <option key={l} value={l} lang={l}>
            {NATIVE_NAME[l]}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 size-4 text-muted" aria-hidden />
    </label>
  )
}

function SignInForm({ notice, onSignup, onForgot }: { notice: string | null; onSignup: () => void; onForgot: () => void }) {
  const { t } = useTranslation()
  const { login } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      await login(email, password)
    } catch (x) {
      setErr(apiErrorText(x, t, {}, t('login.failed')))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <h1 className="text-display">{t('login.title')}</h1>
      <p className="mt-1 text-lg text-muted">{t('login.subtitle')}</p>
      {notice && <FormNotice>{notice}</FormNotice>}
      <label className="mt-8 block font-semibold">
        {t('login.email')}
        <input className={INPUT} type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="mt-5 block font-semibold">
        {t('login.password')}
        <input
          className={INPUT}
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <div className="mt-1 flex justify-end">
        <LinkButton onClick={onForgot}>{t('forgot.link')}</LinkButton>
      </div>
      <FormError message={err} />
      <button type="submit" disabled={busy} className={btn('primary', 'mt-6 min-h-13 w-full text-lg')}>
        {busy && <Spinner />}
        {busy ? t('login.busy') : t('login.submit')}
      </button>
      <div className="mt-4 text-center text-muted">
        {t('signup.prompt')} <LinkButton onClick={onSignup}>{t('signup.link')}</LinkButton>
      </div>
    </form>
  )
}

type Mode = 'signin' | 'signup' | 'forgot' | 'reset'

export default function Login() {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const resetToken = location.pathname === '/reset-password' ? new URLSearchParams(location.search).get('token') : null
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : 'signin')
  const [notice, setNotice] = useState<string | null>(null)
  const go = (m: Mode) => {
    setNotice(null)
    // leaving the reset form drops the token from the address bar
    if (mode === 'reset') navigate('/', { replace: true })
    setMode(m)
  }

  const features = [
    { icon: BellRing, text: t('login.feature1') },
    { icon: HeartPulse, text: t('login.feature2') },
    { icon: Phone, text: t('login.feature3') },
  ]

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="login-hero pt-safe relative isolate min-h-88 overflow-hidden lg:flex lg:w-[46%] lg:flex-col lg:justify-between lg:p-12">
        <Scene className="absolute inset-x-0 bottom-12 -z-10 h-56 w-full lg:bottom-0 lg:h-[58%]" />
        <div className="absolute inset-x-0 bottom-0 -z-20 h-14 bg-(--scene-hill-c) lg:hidden" aria-hidden="true" />
        <div className="px-safe relative flex flex-col gap-4 pt-6 lg:gap-0 lg:p-0">
          <Logo variant="horizontal" size={44} animated title="Bindu" className="self-start max-lg:h-9 max-lg:w-auto" />
          <motion.p className="max-w-sm font-display text-2xl leading-snug font-semibold tracking-[-0.01em] lg:hidden" {...rise(0.5)}>
            {t('login.headline')}
          </motion.p>
          <div className="mt-10 hidden max-w-lg lg:block">
            <motion.span className="mb-5 block h-0.5 w-12 origin-left rounded-full bg-gold" aria-hidden="true" {...rise(0.6)} />
            <motion.h2 className="text-display-lg" {...rise(0.65)}>
              {t('login.headline')}
            </motion.h2>
            <ul className="mt-7 flex flex-col gap-3 text-lg">
              {features.map(({ icon: I, text }, i) => (
                <motion.li key={i} className="flex items-center gap-3.5" {...rise(0.8 + i * 0.08)}>
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-on-primary">
                    <I className="size-5" aria-hidden />
                  </span>
                  {text}
                </motion.li>
              ))}
            </ul>
          </div>
        </div>
      </aside>

      <main className="px-safe relative flex flex-1 flex-col items-center pt-0 pb-[max(2rem,env(safe-area-inset-bottom))] lg:justify-center lg:p-12">
        <div className="px-safe absolute -top-[20.75rem] right-0 z-10 flex justify-end lg:top-8 lg:right-8">
          <LoginLanguage />
        </div>
        <motion.div
          className="relative -mt-14 w-full max-w-md rounded-card border border-line/80 bg-surface p-6 shadow-card sm:p-8 lg:mt-0"
          {...rise(0.05)}
        >
          {/* Form swap: instant, then a short fade-in (no movement, so it suits reduced motion too). */}
          <motion.div key={mode} initial={{ opacity: 0.4 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, ease: EASE_OUT }}>
            {mode === 'signin' && <SignInForm notice={notice} onSignup={() => go('signup')} onForgot={() => go('forgot')} />}
            {mode === 'signup' && <SignupForm onSignIn={() => go('signin')} />}
            {mode === 'forgot' && <ForgotForm onSignIn={() => go('signin')} />}
            {mode === 'reset' && resetToken && (
              <ResetForm
                token={resetToken}
                onSignIn={() => go('signin')}
                onDone={() => {
                  navigate('/', { replace: true })
                  setMode('signin')
                  setNotice(t('reset.done'))
                }}
              />
            )}
          </motion.div>
        </motion.div>
        <p className="mt-6 text-center text-sm text-muted">{t('app.disclaimer')}</p>
      </main>
    </div>
  )
}
