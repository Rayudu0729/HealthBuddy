import { Filter, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { dayIso } from '../lib/time'
import type { DeviceEvent } from '../types'
import { apiErrorText, Field, FormError, INPUT } from './AuthForms'
import { Spinner } from './brand/Loader'
import { btn } from './ui'

/** Event types a caregiver can filter the history by (labels come from event.*). */
export const HISTORY_TYPES = ['SOS', 'FALL', 'FALL_CANCELLED', 'STRAP_OPEN', 'STRAP_CLOSED', 'BATTERY_LOW', 'VITALS', 'STANDUP_WARNING', 'MISSED_CALL', 'ZONE_LEFT', 'ZONE_UNSAFE', 'ZONE_BACK', 'HEARTBEAT'] as const

/**
 * R3: filter the watch's event history by type and date (server-side, up to 200 events).
 * onResult(null) = filter cleared, show the live timeline again.
 */
export function HistoryFilter({ deviceId, onResult }: { deviceId: string; onResult: (events: DeviceEvent[] | null) => void }) {
  const { t } = useTranslation()
  const [type, setType] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const active = type !== '' || from !== '' || to !== ''

  async function apply(e: FormEvent) {
    e.preventDefault()
    if (!active) return onResult(null)
    setBusy(true)
    setErr(null)
    try {
      onResult((await api.events(deviceId, 200, { types: type ? [type] : undefined, from: dayIso(from), to: dayIso(to, true) })).events)
    } catch (x) {
      setErr(apiErrorText(x, t, {}, t('common.loadFailed')))
    } finally {
      setBusy(false)
    }
  }
  function clear() {
    setType('')
    setFrom('')
    setTo('')
    setErr(null)
    onResult(null)
  }

  return (
    <form onSubmit={apply} className="mb-4 grid gap-3 rounded-2xl border border-line/60 bg-sunken/50 p-3 sm:grid-cols-3" aria-label={t('history.filter')}>
      <Field label={t('history.type')} className="mt-0">
        {(p) => (
          <select {...p} className={INPUT} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t('history.allTypes')}</option>
            {HISTORY_TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {t(`event.${ty}`, { defaultValue: ty })}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={t('history.from')} className="mt-0">
        {(p) => <input {...p} className={INPUT} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
      </Field>
      <Field label={t('history.to')} className="mt-0">
        {(p) => <input {...p} className={INPUT} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
      </Field>
      <div className="flex flex-wrap gap-2 sm:col-span-3">
        <button type="submit" className={btn('primary')} disabled={busy}>
          {busy ? <Spinner /> : <Filter className="size-5" aria-hidden />}
          {t('history.apply')}
        </button>
        {active && (
          <button type="button" className={btn('secondary')} onClick={clear} disabled={busy}>
            <X className="size-5" aria-hidden />
            {t('history.clear')}
          </button>
        )}
      </div>
      <div className="sm:col-span-3">
        <FormError message={err} />
      </div>
    </form>
  )
}
