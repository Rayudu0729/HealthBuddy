import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NATIVE_NAME } from '../i18n'
import { api } from '../lib/api'
import type { Device, Language } from '../types'

/** Languages the watch voice prompts / assistant support (separate from the app UI language). */
export const WATCH_LANGUAGES: Language[] = ['en', 'hi', 'te']

/** Caregiver sets the watch assistant / prompt language (PATCH /devices/:id). */
export function LanguageSelect({ device, onSaved }: { device: Device; onSaved: (d: Device) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const change = async (language: Language) => {
    setBusy(true)
    setErr(null)
    try {
      onSaved((await api.patchDevice(device.id, { language })).device)
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('common.saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <label className="block">
      <span className="sr-only">{t('watchLang.title')}</span>
      <span className="relative block">
        <select
          className="min-h-12 w-full cursor-pointer appearance-none rounded-xl border border-line bg-surface py-2 pr-11 pl-4 text-base text-ink disabled:opacity-60"
          value={device.language}
          disabled={busy}
          onChange={(e) => void change(e.target.value as Language)}
        >
          {WATCH_LANGUAGES.map((l) => (
            <option key={l} value={l} lang={l}>
              {l === 'en' ? NATIVE_NAME.en : `${NATIVE_NAME[l]} (${t(`lang.${l}`)})`}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-5 -translate-y-1/2 text-muted" aria-hidden />
      </span>
      <span className="mt-1.5 block text-sm text-muted">{t('watchLang.help')}</span>
      {err && <span className="mt-1 block font-semibold text-alert-ink"> {err}</span>}
    </label>
  )
}
