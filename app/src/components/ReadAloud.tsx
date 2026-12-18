import type { TFunction } from 'i18next'
import { Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { currentLanguage } from '../i18n'
import { useLive } from '../live'
import { speak } from '../lib/speech'
import { computeStatus, fmtTime, timeAgo } from '../lib/time'
import type { Alert, Device } from '../types'
import { btn, type ButtonVariant } from './ui'
import { isCritical } from './AlertBanner'
import { currentWorn } from './WearStatus'

/** R5: what an alert says aloud, in the app language. */
export function alertSpeech(t: TFunction, a: Alert, deviceName: string): string {
  return t('speak.alert', { type: t(`alertType.${a.type}`, { defaultValue: a.type }), device: deviceName, time: fmtTime(a.created_at) })
}

/** R5: the watch status (the "key result") read aloud. */
export function statusSpeech(t: TFunction, d: Device, now: number): string {
  const worn = currentWorn(d, now)
  const parts = [
    `${d.name || d.id}: ${t(`status.${computeStatus(d.last_seen, now)}`)}`,
    worn == null ? t('wear.unknown') : t(worn ? 'wear.worn' : 'wear.notWorn'),
    d.battery == null ? t('speak.batteryUnknown') : t('speak.battery', { value: d.battery }),
    d.last_event
      ? t('wear.lastEvent', { event: t(`event.${d.last_event.type}`, { defaultValue: d.last_event.type }), ago: timeAgo(d.last_event.at, now) })
      : t('wear.noEvent'),
  ]
  return parts.join('. ') + '.'
}

/** Speaker button: reads `text` in the current app language (phone voice, else server voice). className: wrapper layout; btnClass: extra button classes. */
export function SpeakButton({ text, variant = 'secondary', className = '', btnClass = '' }: { text: string; variant?: ButtonVariant; className?: string; btnClass?: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function go() {
    setBusy(true)
    setFailed(false)
    const r = await speak(text, currentLanguage())
    setFailed(r === 'failed')
    setBusy(false)
  }
  return (
    <span className={`flex flex-col gap-1 ${className}`}>
      <button type="button" className={btn(variant, `w-full ${btnClass}`)} onClick={() => void go()} disabled={busy} aria-label={`${t('speak.readAloud')}: ${text}`}>
        <Volume2 className="size-5" aria-hidden />
        {busy ? t('speak.speaking') : t('speak.readAloud')}
      </button>
      {failed && (
        <span role="status" className="text-sm font-semibold">
          {t('speak.failed')}
        </span>
      )}
    </span>
  )
}

export const AUTO_READ_KEY = 'bindu.readAloud'
export const autoReadOn = () => localStorage.getItem(AUTO_READ_KEY) !== 'off'

/** Reads new open SOS / fall alerts aloud as they arrive (setting on by default). Alerts present at load are not read. */
export function AutoReadAlerts() {
  const { t } = useTranslation()
  const { alerts, devices, loaded } = useLive()
  const seen = useRef<Set<number> | null>(null)
  useEffect(() => {
    if (!loaded) return
    if (!seen.current) {
      seen.current = new Set(alerts.map((a) => a.id))
      return
    }
    const fresh = alerts.filter((a) => !seen.current!.has(a.id))
    fresh.forEach((a) => seen.current!.add(a.id))
    const a = fresh.find((x) => isCritical(x) && x.state === 'open')
    if (!a || !autoReadOn()) return
    const name = devices.find((d) => d.id === a.device_id)?.name || a.device_id
    void speak(alertSpeech(t, a, name), currentLanguage())
  }, [alerts, devices, loaded, t])
  return null
}
