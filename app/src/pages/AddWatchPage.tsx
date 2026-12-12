import { ChevronDown, ChevronLeft, Info, Watch } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { apiErrorText, Field, FormError, INPUT } from '../components/AuthForms'
import { Spinner } from '../components/brand/Loader'
import { WATCH_LANGUAGES } from '../components/LanguageSelect'
import { devicePath } from '../components/Nav'
import { btn, Card, CardTitle, PageTitle, Reveal } from '../components/ui'
import { NATIVE_NAME } from '../i18n'
import { api } from '../lib/api'
import { useLive } from '../live'
import type { Language, PairInput } from '../types'

export const NOTES_MAX = 500

/** Parses an optional age field: '' -> null, a whole number 0..130 -> number, else undefined (invalid). */
export function parseAge(s: string): number | null | undefined {
  const v = s.trim()
  if (!v) return null
  if (!/^\d{1,3}$/.test(v)) return undefined
  const n = Number(v)
  return n <= 130 ? n : undefined
}

/** Pair a watch by the 6-digit code it says aloud / prints, and set up the wearer profile. */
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

  async function submit(e: FormEvent) {
    e.preventDefault()
    const v: typeof errs = {}
    if (!/^\d{6}$/.test(code)) v.code = t('pair.codeInvalid')
    if (!name.trim()) v.name = t('pair.nameRequired')
    const a = parseAge(age)
    if (a === undefined) v.age = t('wearer.ageInvalid')
    setErrs(v)
    setErr(null)
    if (Object.keys(v).length) return
    const body: PairInput = { code, name: name.trim(), language }
    if (a != null) body.age = a
    if (notes.trim()) body.notes = notes.trim()
    setBusy(true)
    try {
      const { device } = await api.pairDevice(body)
      upsertDevice(device)
      await refresh()
      navigate(devicePath(device.id), { replace: true })
    } catch (x) {
      setErr(apiErrorText(x, t, { 404: t('pair.notFound') }))
      setBusy(false)
    }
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
      </Card>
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
          <Field label={t('wearer.name')} hint={t('pair.nameHint')} error={errs.name}>
            {(p) => <input {...p} className={INPUT} required maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />}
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
            {(p) => <input {...p} className={`${INPUT} max-w-40`} inputMode="numeric" maxLength={3} value={age} onChange={(e) => setAge(e.target.value)} />}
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
