import { UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { apiErrorText, Field, FormError, INPUT } from '../components/AuthForms'
import { Spinner } from '../components/brand/Loader'
import { devicePath } from '../components/Nav'
import { btn, Card, CardTitle, PageTitle } from '../components/ui'
import { api } from '../lib/api'
import { useLive } from '../live'

/** Accept an invite to help look after a watch (code from the invite link or typed in). */
export default function InvitePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { caregiver } = useAuth()
  const { refresh, upsertDevice } = useLive()
  const [params] = useSearchParams()
  const [code, setCode] = useState((params.get('code') ?? '').toUpperCase())
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const c = code.trim()
    if (!c) {
      setErr(t('invite.codeRequired'))
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const { device } = await api.acceptInvite(c)
      upsertDevice(device)
      await refresh()
      navigate(devicePath(device.id), { replace: true })
    } catch (x) {
      setErr(apiErrorText(x, t, { 404: t('invite.notFound', { email: caregiver?.email ?? '' }) }))
      setBusy(false)
    }
  }

  return (
    <section className="flex max-w-2xl flex-col gap-4 sm:gap-5">
      <PageTitle subtitle={t('invite.subtitle')}>{t('invite.title')}</PageTitle>
      <Card>
        <CardTitle icon={UserPlus}>{t('invite.formTitle')}</CardTitle>
        <form onSubmit={submit} noValidate>
          <Field label={t('invite.code')} hint={t('invite.codeHint', { email: caregiver?.email ?? '' })} className="mt-0">
            {(p) => (
              <input
                {...p}
                className={`${INPUT} font-mono text-xl tracking-[0.25em] uppercase`}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                maxLength={16}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            )}
          </Field>
          <FormError message={err} />
          <button type="submit" disabled={busy} className={btn('primary', 'mt-6 min-h-13 w-full text-lg')}>
            {busy && <Spinner />}
            {busy ? t('invite.busy') : t('invite.submit')}
          </button>
        </form>
      </Card>
    </section>
  )
}
