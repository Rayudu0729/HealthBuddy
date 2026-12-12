import { CheckCircle2, ChevronLeft } from 'lucide-react'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useAuth } from '../auth'
import { api, ApiError } from '../lib/api'
import { E164 } from '../types'
import { Spinner } from './brand/Loader'
import { btn } from './ui'

export const INPUT =
  'mt-1.5 block min-h-12 w-full rounded-xl border border-line bg-surface px-4 text-base text-ink shadow-xs placeholder:text-muted ' +
  'transition-shadow focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 focus-visible:border-primary ' +
  'aria-[invalid=true]:border-alert'

/** Ids/ARIA wiring handed to the input inside a <Field>. */
export interface FieldProps {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

/** Labelled form field with an optional hint and an inline error tied to the input via aria-describedby. */
export function Field({
  label,
  hint,
  error,
  className = 'mt-5',
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: string | null
  className?: string
  children: (p: FieldProps) => ReactNode
}) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errId = error ? `${id}-err` : undefined
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined
  return (
    <div className={className}>
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <p id={hintId} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="mt-1 text-sm font-semibold text-alert-ink">
          {error}
        </p>
      )}
    </div>
  )
}

/** Form-level error / notice boxes (never animated, so they are visible at once). */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-5 rounded-xl bg-alert-soft px-4 py-3 font-semibold text-alert-ink">
      {message}
    </p>
  )
}

export function FormNotice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="mt-5 flex items-start gap-2.5 rounded-xl bg-ok-soft px-4 py-3 font-semibold text-ok-ink">
      <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  )
}

/** Translated message for an API failure: rate limit and known statuses first, then the server text. */
export function apiErrorText(e: unknown, t: TFunction, byStatus: Record<number, string> = {}, fallback = t('common.saveFailed')): string {
  if (e instanceof ApiError) {
    if (byStatus[e.status]) return byStatus[e.status]
    if (e.status === 429) return t('common.tooMany')
  }
  return e instanceof Error && e.message ? e.message : fallback
}

export const PASSWORD_MIN = 8
const PASSWORD_MAX = 128

function SubmitButton({ busy, label, busyLabel }: { busy: boolean; label: string; busyLabel: string }) {
  return (
    <button type="submit" disabled={busy} className={btn('primary', 'mt-8 min-h-13 w-full text-lg')}>
      {busy && <Spinner />}
      {busy ? busyLabel : label}
    </button>
  )
}

/** Text button under a form: "Back to sign in", "Create an account", … */
export function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-11 cursor-pointer items-center gap-1 font-semibold text-primary hover:underline">
      {children}
    </button>
  )
}

function BackToSignIn({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="mt-4 text-center">
      <LinkButton onClick={onClick}>
        <ChevronLeft className="size-5" aria-hidden />
        {t('signup.backToSignIn')}
      </LinkButton>
    </div>
  )
}

/** New caregiver account: name, email, phone (E.164) and password; signs in on success. */
export function SignupForm({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation()
  const { signup } = useAuth()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [errs, setErrs] = useState<{ name?: string; phone?: string; password?: string }>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const p = phone.replace(/[\s-]/g, '')
    const v: typeof errs = {}
    if (!name.trim()) v.name = t('signup.nameRequired')
    if (!E164.test(p)) v.phone = t('signup.phoneInvalid')
    if (password.length < PASSWORD_MIN) v.password = t('signup.passwordShort', { count: PASSWORD_MIN })
    setErrs(v)
    setErr(null)
    if (Object.keys(v).length) return
    setBusy(true)
    try {
      await signup({ name: name.trim(), email: email.trim(), phone: p, password })
    } catch (x) {
      setErr(apiErrorText(x, t, { 409: t('signup.exists') }, t('signup.failed')))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-display">{t('signup.title')}</h1>
      <p className="mt-1 text-lg text-muted">{t('signup.subtitle')}</p>
      <Field label={t('signup.name')} error={errs.name} className="mt-8">
        {(p) => <input {...p} className={INPUT} required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label={t('login.email')}>
        {(p) => <input {...p} className={INPUT} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <Field label={t('signup.phone')} hint={t('common.phoneHint')} error={errs.phone}>
        {(p) => (
          <input
            {...p}
            className={INPUT}
            type="tel"
            inputMode="tel"
            required
            autoComplete="tel"
            placeholder="+919876543210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        )}
      </Field>
      <Field label={t('login.password')} hint={t('signup.passwordHint', { count: PASSWORD_MIN })} error={errs.password}>
        {(p) => (
          <input
            {...p}
            className={INPUT}
            type="password"
            required
            minLength={PASSWORD_MIN}
            maxLength={PASSWORD_MAX}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      <FormError message={err} />
      <SubmitButton busy={busy} label={t('signup.submit')} busyLabel={t('signup.busy')} />
      <div className="mt-4 text-center text-muted">
        {t('signup.haveAccount')} <LinkButton onClick={onSignIn}>{t('login.submit')}</LinkButton>
      </div>
    </form>
  )
}

/** Asks for a reset link; the answer is the same whether or not the email has an account. */
export function ForgotForm({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      await api.forgotPassword(email.trim())
      setSent(true)
    } catch (x) {
      setErr(apiErrorText(x, t, {}, t('common.loadFailed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <h1 className="text-display">{t('forgot.title')}</h1>
      <p className="mt-1 text-lg text-muted">{t('forgot.subtitle')}</p>
      {sent ? (
        <FormNotice>{t('forgot.sent')}</FormNotice>
      ) : (
        <>
          <Field label={t('login.email')} className="mt-8">
            {(p) => <input {...p} className={INPUT} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <FormError message={err} />
          <SubmitButton busy={busy} label={t('forgot.submit')} busyLabel={t('forgot.busy')} />
        </>
      )}
      <BackToSignIn onClick={onSignIn} />
    </form>
  )
}

/** Sets a new password from the emailed link's token. */
export function ResetForm({ token, onDone, onSignIn }: { token: string; onDone: () => void; onSignIn: () => void }) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errs, setErrs] = useState<{ password?: string; confirm?: string }>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const v: typeof errs = {}
    if (password.length < PASSWORD_MIN) v.password = t('signup.passwordShort', { count: PASSWORD_MIN })
    else if (password !== confirm) v.confirm = t('reset.mismatch')
    setErrs(v)
    setErr(null)
    if (Object.keys(v).length) return
    setBusy(true)
    try {
      await api.resetPassword(token, password)
      onDone()
    } catch (x) {
      setErr(apiErrorText(x, t, { 400: t('reset.invalid') }, t('common.saveFailed')))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-display">{t('reset.title')}</h1>
      <p className="mt-1 text-lg text-muted">{t('reset.subtitle')}</p>
      <Field label={t('reset.password')} hint={t('signup.passwordHint', { count: PASSWORD_MIN })} error={errs.password} className="mt-8">
        {(p) => (
          <input
            {...p}
            className={INPUT}
            type="password"
            required
            minLength={PASSWORD_MIN}
            maxLength={PASSWORD_MAX}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      <Field label={t('reset.confirm')} error={errs.confirm}>
        {(p) => (
          <input
            {...p}
            className={INPUT}
            type="password"
            required
            maxLength={PASSWORD_MAX}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        )}
      </Field>
      <FormError message={err} />
      <SubmitButton busy={busy} label={t('reset.submit')} busyLabel={t('reset.busy')} />
      <BackToSignIn onClick={onSignIn} />
    </form>
  )
}
