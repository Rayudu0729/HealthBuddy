import { LogOut, RefreshCw, ScrollText } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../auth'
import { apiErrorText, Field, FormError, INPUT } from '../components/AuthForms'
import { Logo } from '../components/brand/Logo'
import { Spinner } from '../components/brand/Loader'
import { btn, Card, CardTitle, PageTitle, Pill, type PillTone } from '../components/ui'
import { api } from '../lib/api'
import { fmtTime } from '../lib/time'
import type { AuditEntry } from '../types'

/** Audit actions the backend writes (R4); the filter offers these. */
export const AUDIT_ACTIONS = [
  'auth.login', 'auth.login_failed', 'auth.signup', 'auth.password_reset', 'access.denied',
  'device.pair', 'device.update', 'device.remove', 'contacts.update', 'invite.create', 'invite.revoke', 'invite.accept',
  'access.remove', 'access.leave', 'wearer.create', 'location.locate', 'location.track_start', 'location.track_stop',
  'alert.acknowledge', 'sos.app', 'integration.add', 'integration.remove',
] as const

const TONE: Record<AuditEntry['outcome'], PillTone> = { ok: 'ok', denied: 'alert', failed: 'warn' }
/** yyyy-mm-dd from a date input -> ISO at the start (or end) of that local day. */
const dayIso = (d: string, end = false) => (d ? new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString() : undefined)

/** Admin home (R4): the audit log only. Admins never see watch, health or location data. */
export default function AdminPage() {
  const { t } = useTranslation()
  const { caregiver, logout } = useAuth()
  const [action, setAction] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [entries, setEntries] = useState<AuditEntry[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (f: { action: string; from: string; to: string }) => {
    setBusy(true)
    setErr(null)
    try {
      setEntries((await api.audit({ action: f.action || undefined, from: dayIso(f.from), to: dayIso(f.to, true), limit: 200 })).entries)
    } catch (x) {
      setErr(apiErrorText(x, t, {}, t('common.loadFailed')))
    } finally {
      setBusy(false)
    }
  }, [t])

  useEffect(() => {
    void load({ action: '', from: '', to: '' })
  }, [load])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void load({ action, from, to })
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="glass pt-safe sticky top-0 z-20 border-b border-line/70">
        <div className="px-safe mx-auto flex min-h-16 w-full max-w-6xl items-center justify-between gap-3 lg:px-8">
          <Logo variant="horizontal" size={32} title="Bindu" />
          <div className="flex min-w-0 items-center gap-3">
            <span className="hidden truncate font-semibold sm:block">{caregiver?.name ?? caregiver?.email}</span>
            <button className={btn('secondary')} onClick={() => void logout()}>
              <LogOut className="size-5" aria-hidden />
              {t('common.logout')}
            </button>
          </div>
        </div>
      </header>
      <main className="px-safe mx-auto flex w-full max-w-6xl flex-col gap-4 py-4 sm:gap-5 lg:px-8 lg:py-6">
        <PageTitle subtitle={t('admin.help')}>{t('admin.title')}</PageTitle>
        <Card>
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
            <Field label={t('admin.action')} className="mt-0">
              {(p) => (
                <select {...p} className={INPUT} value={action} onChange={(e) => setAction(e.target.value)}>
                  <option value="">{t('admin.allActions')}</option>
                  {AUDIT_ACTIONS.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('admin.from')} className="mt-0">
              {(p) => <input {...p} className={INPUT} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
            </Field>
            <Field label={t('admin.to')} className="mt-0">
              {(p) => <input {...p} className={INPUT} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
            </Field>
            <button type="submit" className={btn('primary')} disabled={busy}>
              {busy ? <Spinner /> : <RefreshCw className="size-5" aria-hidden />}
              {t('admin.show')}
            </button>
          </form>
          <FormError message={err} />
        </Card>
        <Card>
          <CardTitle icon={ScrollText}>{t('admin.log')}</CardTitle>
          {entries && entries.length === 0 && <p className="text-muted">{t('admin.empty')}</p>}
          {entries && entries.length > 0 && (
            <ul className="divide-y divide-line">
              {entries.map((e) => (
                <li key={e.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-4">
                  <div className="shrink-0 text-sm text-muted tabular-nums sm:w-44">{fmtTime(e.at)}</div>
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{e.action}</strong>
                      <Pill tone={TONE[e.outcome] ?? 'neutral'}>{t(`admin.outcome.${e.outcome}`, { defaultValue: e.outcome })}</Pill>
                    </div>
                    <div className="text-sm text-muted">
                      {t('admin.by', { who: e.actor_email ?? t('admin.unknown'), role: e.actor_role ?? '—' })}
                      {e.device_id && ` · ${t('admin.watch', { id: e.device_id })}`}
                      {e.target && ` · ${e.target}`}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </main>
    </div>
  )
}
