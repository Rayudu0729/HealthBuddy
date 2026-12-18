import { LocateFixed, Map as MapIcon, Plus, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import type { LatLon } from '../lib/maps'
import type { LocationFix, Zone } from '../types'
import { apiErrorText, Field, FormError, INPUT } from './AuthForms'
import { btn, Pill } from './ui'
import { ZoneMap } from './ZoneMap'

const RADII = [5, 10, 25, 50, 100, 500]
/** "17.385, 78.4867" -> point, else null */
export function parsePoint(s: string): LatLon | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s)
  if (!m) return null
  const p = { lat: Number(m[1]), lon: Number(m[2]) }
  return Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? p : null
}

/** Safe / unsafe zones of a watch: tap the map (or use the watch's position) to add a circle, see inside / outside live. */
export function Zones({ deviceId, fix }: { deviceId: string; /** newest real GPS fix */ fix?: LocationFix }) {
  const { t } = useTranslation()
  const [zones, setZones] = useState<Zone[]>([])
  const [point, setPoint] = useState('')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<Zone['kind']>('safe')
  const [radius, setRadius] = useState(5)
  // A second live Google map costs a lot of memory, so it opens on request.
  const [showMap, setShowMap] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // A new fix may have changed inside / outside (the server checks it before sending it here).
  const fixId = fix?.id
  useEffect(() => {
    let alive = true
    api.zones(deviceId).then(
      (r) => alive && setZones(r.zones),
      (e) => alive && setErr(apiErrorText(e, t, {}, t('common.loadFailed'))),
    )
    return () => {
      alive = false
    }
  }, [deviceId, fixId, t])

  const person = fix && fix.lat != null && fix.lon != null ? { lat: fix.lat, lon: fix.lon } : null
  const at = useMemo(() => parsePoint(point), [point])
  const draft = useMemo(() => at && { ...at, kind, radius_m: radius }, [at, kind, radius])
  const pick = (p: LatLon) => setPoint(`${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setErr(null)
    try {
      await fn()
    } catch (e) {
      setErr(apiErrorText(e, t))
    } finally {
      setBusy(false)
    }
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!at) return setErr(t('zones.pickFirst'))
    void run(async () => {
      const { zone } = await api.addZone(deviceId, { name: name.trim(), kind, radius_m: radius, ...at })
      setZones((l) => [...l, zone])
      setPoint('')
      setName('')
    })
  }
  const remove = (z: Zone) => {
    if (!window.confirm(t('zones.confirmRemove', { name: z.name }))) return
    void run(async () => {
      await api.deleteZone(deviceId, z.id)
      setZones((l) => l.filter((x) => x.id !== z.id))
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted">{t('zones.help')}</p>
      {showMap ? (
        <ZoneMap
          zones={zones}
          draft={draft}
          person={person}
          onPick={pick}
          label={t('zones.mapLabel')}
          fallback={<p className="rounded-xl bg-warn-soft px-4 py-3 text-warn-ink">{t('zones.noMap')}</p>}
        />
      ) : (
        <button type="button" className={btn('secondary')} onClick={() => setShowMap(true)}>
          <MapIcon className="size-5" aria-hidden />
          {t('zones.showMap')}
        </button>
      )}

      {zones.length > 0 && (
        <ul className="divide-y divide-line">
          {zones.map((z) => (
            <li key={z.id} className="flex items-center gap-3 py-2">
              {z.kind === 'safe' ? <ShieldCheck className="size-5 shrink-0 text-ok-ink" aria-hidden /> : <TriangleAlert className="size-5 shrink-0 text-alert-ink" aria-hidden />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{z.name}</div>
                <div className="text-sm text-muted">
                  {t(`zones.${z.kind}`)} · {t('zones.metres', { count: z.radius_m })}
                </div>
              </div>
              <Pill tone={z.inside == null ? 'neutral' : z.inside === (z.kind === 'safe') ? 'ok' : 'alert'}>
                {t(z.inside == null ? 'zones.unknown' : z.inside ? 'zones.inside' : 'zones.outside')}
              </Pill>
              <button type="button" className={btn('secondary')} onClick={() => remove(z)} disabled={busy} aria-label={t('zones.remove', { name: z.name })}>
                <Trash2 className="size-5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="grid gap-3 rounded-2xl border border-line/60 bg-sunken/50 p-3" aria-label={t('zones.add')}>
        <Field label={t('zones.name')} className="mt-0">
          {(p) => <input {...p} className={INPUT} required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label={t('zones.kind')} className="mt-0">
          {(p) => (
            <select {...p} className={INPUT} value={kind} onChange={(e) => setKind(e.target.value as Zone['kind'])}>
              <option value="safe">{t('zones.safeOption')}</option>
              <option value="unsafe">{t('zones.unsafeOption')}</option>
            </select>
          )}
        </Field>
        <Field label={t('zones.radius')} hint={radius < 25 ? t('zones.smallHint') : undefined} className="mt-0">
          {(p) => (
            <select {...p} className={INPUT} value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
              {RADII.map((r) => (
                <option key={r} value={r}>
                  {t('zones.metres', { count: r })}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('zones.point')} hint={t('zones.pointHint')} className="mt-0">
          {(p) => <input {...p} className={INPUT} required placeholder="17.385000, 78.486700" value={point} onChange={(e) => setPoint(e.target.value)} />}
        </Field>
        {person && (
          <button type="button" className={btn('secondary')} onClick={() => pick(person)}>
            <LocateFixed className="size-5" aria-hidden />
            {t('zones.useWatch')}
          </button>
        )}
        <button type="submit" className={btn('primary')} disabled={busy}>
          <Plus className="size-5" aria-hidden />
          {t('zones.add')}
        </button>
        <FormError message={err} />
      </form>
    </div>
  )
}
