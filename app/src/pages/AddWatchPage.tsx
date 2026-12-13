import { Bluetooth, ChevronDown, ChevronLeft, Info, UserRound, Watch } from 'lucide-react'
import { lazy, Suspense, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { apiErrorText, Field, FormError, INPUT } from '../components/AuthForms'
import { PanelSkeleton, Spinner } from '../components/brand/Loader'
import { WATCH_LANGUAGES } from '../components/LanguageSelect'
import { devicePath } from '../components/Nav'
import { btn, Card, CardTitle, PageTitle, Reveal } from '../components/ui'
import { NATIVE_NAME } from '../i18n'
import { api } from '../lib/api'
import { isNative } from '../lib/platform'
import { useLive } from '../live'
import type { Device, Language, PairInput } from '../types'

// Bluetooth + crypto code only loads when native setup starts
const BleSetup = lazy(() => import('../components/BleSetup').then((m) => ({ default: m.BleSetup })))

export const NOTES_MAX = 500

/** Parses an optional age field: '' -> null, a whole number 0..130 -> number, else undefined (invalid). */
export function parseAge(s: string): number | null | undefined {
  const v = s.trim()
  if (!v) return null
  if (!/^\d{1,3}$/.test(v)) return undefined
  const n = Number(v)
  return n <= 130 ? n : undefined
}

/**
 * Pair a watch by the 6-digit code it says aloud / prints, and set up the wearer profile.
 * In the native app, Bluetooth setup (Wi-Fi + automatic pairing) is offered first; the code
 * form stays as the fallback.
 */
export default function AddWatchPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { refresh, upsertDevice } = useLive()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [language, setLanguage] = useState<Language>('en')
  const [age, setAge] = useState('')
  const [notes, setNotes] = useState('')
  const [errs, setErrs] = useState<{ code?: string; name?: string; age?: string }>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** code: pairing-code form; details/ble: Bluetooth setup (native only) */
  const [mode, setMode] = useState<'code' | 'details' | 'ble'>('code')

  /** Validates the wearer fields (and the code when asked); returns the pair body without the code. */
  function validate(withCode: boolean): Omit<PairInput, 'code'> | null {
    const v: typeof errs = {}
    if (withCode && !/^\d{6}$/.test(code)) v.code = t('pair.codeInvalid')
    if (!name.trim()) v.name = t('pair.nameRequired')
    const a = parseAge(age)
    if (a === undefined) v.age = t('wearer.ageInvalid')
    setErrs(v)
    setErr(null)
    if (Object.keys(v).length) return null
    const body: Omit<PairInput, 'code'> = { name: name.trim(), language }
    if (a != null) body.age = a
    if (notes.trim()) body.notes = notes.trim()
    return body
  }

  async function finish(device: Device) {
    upsertDevice(device)
    await refresh()
    navigate(devicePath(device.id), { replace: true })
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const details = validate(true)
    if (!details) return
    setBusy(true)
    try {
      const { device } = await api.pairDevice({ ...details, code })
      await finish(device)
    } catch (x) {
      setErr(apiErrorText(x, t, { 404: t('pair.notFound') }))
      setBusy(false)
    }
  }

  const wearerFields: ReactNode = (
    <>
      <Field label={t('wearer.name')} hint={t('pair.nameHint')} error={errs.name} className={mode === 'code' ? undefined : 'mt-0'}>
        {(p) => (
          <input
            {...p}
            className={INPUT}
            required
            maxLength={60}
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Field label={t('watchLang.title')} hint={t('watchLang.help')}>
        {(p) => (
          <span className="relative mt-1.5 block">
            <select
              {...p}
              className="min-h-12 w-full cursor-pointer appearance-none rounded-xl border border-line bg-surface py-2 pr-11 pl-4 text-base text-ink"
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
            >
              {WATCH_LANGUAGES.map((l) => (
                <option key={l} value={l} lang={l}>
                  {l === 'en' ? NATIVE_NAME.en : `${NATIVE_NAME[l]} (${t(`lang.${l}`)})`}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-5 -translate-y-1/2 text-muted" aria-hidden />
          </span>
        )}
      </Field>
      <Field label={t('wearer.ageOptional')} error={errs.age}>
        {(p) => (
          <input
            {...p}
            className={`${INPUT} max-w-40`}
            inputMode="numeric"
            maxLength={3}
            value={age}
            onChange={(e) => setAge(e.target.value)}
          />
        )}
      </Field>
      <Field label={t('wearer.notesOptional')} hint={t('wearer.notesHint')}>
        {(p) => (
          <textarea
            {...p}
            className={`${INPUT} min-h-24 py-3`}
            maxLength={NOTES_MAX}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </Field>
    </>
  )

  const useCode = () => {
    setErr(null)
    setMode('code')
  }

  if (mode !== 'code') {
    return (
      <section className="flex max-w-2xl flex-col gap-4 sm:gap-5">
        <Reveal className="self-start">
          <button type="button" onClick={useCode} className="group inline-flex min-h-11 items-center gap-1 font-semibold text-primary">
            <ChevronLeft className="size-5 transition-transform duration-200 group-hover:-translate-x-0.5" aria-hidden />
            {t('ble.useCode')}
          </button>
        </Reveal>
        <PageTitle subtitle={t('ble.intro')}>{t('ble.title')}</PageTitle>
        {mode === 'details' ? (
          <Card>
            <CardTitle icon={UserRound}>{t('ble.detailsTitle')}</CardTitle>
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault()
                if (validate(false)) setMode('ble')
              }}
            >
              {wearerFields}
              <button type="submit" className={btn('primary', 'mt-6 min-h-13 w-full text-lg')}>
                {t('ble.continue')}
              </button>
            </form>
          </Card>
        ) : (
          <Suspense fallback={<PanelSkeleton />}>
            <BleSetup
              pair={async (pairCode) => {
                const details = validate(false)
                if (!details) throw new Error(t('pair.nameRequired'))
                const { device } = await api.pairDevice({
                  ...details,
                  code: pairCode,
                })
                upsertDevice(device)
                return device
              }}
              onOpen={(device) => void finish(device)}
              onUseCode={useCode}
            />
          </Suspense>
        )}
      </section>
    )
  }

  return (
    <section className="flex max-w-2xl flex-col gap-4 sm:gap-5">
      <Reveal className="self-start">
        <Link to="/" className="group inline-flex min-h-11 items-center gap-1 font-semibold text-primary">
          <ChevronLeft className="size-5 transition-transform duration-200 group-hover:-translate-x-0.5" aria-hidden />
          {t('device.back')}
        </Link>
      </Reveal>
      <PageTitle subtitle={t('pair.subtitle')}>{t('pair.title')}</PageTitle>
      <Card>
        <CardTitle icon={Info}>{t('pair.howTitle')}</CardTitle>
        <p className="text-muted">{t('pair.help')}</p>
        {!isNative && <p className="mt-2 text-sm text-muted">{t('ble.webOnly')}</p>}
      </Card>
      {isNative && (
        <Card>
          <CardTitle icon={Bluetooth}>{t('ble.title')}</CardTitle>
          <p className="text-muted">{t('ble.intro')}</p>
          <button type="button" onClick={() => setMode('details')} className={btn('primary', 'mt-4 min-h-13 w-full text-lg')}>
            <Bluetooth className="size-5" aria-hidden />
            {t('ble.start')}
          </button>
        </Card>
      )}
      <Card>
        <CardTitle icon={Watch}>{t('pair.formTitle')}</CardTitle>
        <form onSubmit={submit} noValidate>
          <Field label={t('pair.code')} hint={t('pair.codeHint')} error={errs.code} className="mt-0">
            {(p) => (
              <input
                {...p}
                className={`${INPUT} font-mono text-2xl tracking-[0.4em] tabular-nums`}
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            )}
          </Field>
          {wearerFields}
          <FormError message={err} />
          <button type="submit" disabled={busy} className={btn('primary', 'mt-6 min-h-13 w-full text-lg')}>
            {busy && <Spinner />}
            {busy ? t('pair.busy') : t('pair.submit')}
          </button>
        </form>
      </Card>
    </section>
  )
}
