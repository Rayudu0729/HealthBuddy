import { useState } from 'react'
import { api } from '../lib/api'
import type { Device, Language } from '../types'

export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', hi: 'हिन्दी (Hindi)', te: 'తెలుగు (Telugu)' }

/** Caregiver sets the watch assistant / prompt language (PATCH /devices/:id). */
export function LanguageSelect({ device, onSaved }: { device: Device; onSaved: (d: Device) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const change = async (language: Language) => {
    setBusy(true)
    setErr(null)
    try {
      onSaved((await api.patchDevice(device.id, { language })).device)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setBusy(false)
    }
  }
  return (
    <label className="lang">
      Watch language{' '}
      <select value={device.language} disabled={busy} onChange={(e) => void change(e.target.value as Language)}>
        {(Object.keys(LANGUAGE_NAMES) as Language[]).map((l) => (
          <option key={l} value={l}>
            {LANGUAGE_NAMES[l]}
          </option>
        ))}
      </select>
      {err && <span className="error"> {err}</span>}
    </label>
  )
}
