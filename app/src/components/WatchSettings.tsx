import { ArrowDown, ArrowUp, Check, Copy, LogOut, Plus, Trash2, UserRound, Users, Watch, X, Contact as ContactIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { api } from '../lib/api'
import { fmtTime } from '../lib/time'
import { useLive } from '../live'
import { NOTES_MAX, parseAge } from '../pages/AddWatchPage'
import { E164, type Access, type Contact, type CreatedInvite, type Device } from '../types'
import { apiErrorText, Field, FormError, INPUT } from './AuthForms'
import { Spinner } from './brand/Loader'
import { btn, Card, CardTitle, EASE_OUT, Pill, Skeleton, SPRING } from './ui'

export const MAX_CONTACTS = 5

/** Wearer name, age and caregiver notes (any caregiver can edit). */
export function WearerCard({ device, onSaved }: { device: Device; onSaved: (d: Device) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(device.name)
  const [age, setAge] = useState(device.age != null ? String(device.age) : '')
  const [notes, setNotes] = useState(device.notes ?? '')
  const [errs, setErrs] = useState<{ name?: string; age?: string }>({})
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const v: typeof errs = {}
    if (!name.trim()) v.name = t('pair.nameRequired')
    const a = parseAge(age)
    if (a === undefined) v.age = t('wearer.ageInvalid')
    setErrs(v)
    setErr(null)
    setSaved(false)
    if (Object.keys(v).length) return
    setBusy(true)
    try {
      const r = await api.patchDevice(device.id, { name: name.trim(), age: a ?? null, notes: notes.trim() || null })
      onSaved(r.device)
      setSaved(true)
    } catch (x) {
      setErr(apiErrorText(x, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardTitle icon={UserRound}>{t('wearer.title')}</CardTitle>
      <form onSubmit={submit} noValidate>
        <Field label={t('wearer.name')} error={errs.name} className="mt-0">
          {(p) => <input {...p} className={INPUT} maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label={t('wearer.ageOptional')} error={errs.age} className="mt-4">
          {(p) => <input {...p} className={`${INPUT} max-w-40`} inputMode="numeric" maxLength={3} value={age} onChange={(e) => setAge(e.target.value)} />}
        </Field>
        <Field label={t('wearer.notesOptional')} hint={t('wearer.notesHint')} className="mt-4">
          {(p) => <textarea {...p} className={`${INPUT} min-h-24 py-3`} rows={3} maxLength={NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
        <FormError message={err} />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="submit" className={btn('primary')} disabled={busy}>
            {busy && <Spinner />}
            {t('wearer.save')}
          </button>
          {saved && (
            <span role="status" className="inline-flex items-center gap-1.5 font-semibold text-ok-ink">
              <Check className="size-5" aria-hidden />
              {t('wearer.saved')}
            </span>
          )}
        </div>
      </form>
    </Card>
  )
}

interface Row extends Contact {
  key: number
}

/** Ordered emergency contacts (SMS order). Owner edits; others see the list. */
export function ContactsCard({ deviceId, canEdit }: { deviceId: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const nextKey = useRef(0)
  const toRows = useCallback((cs: Contact[]): Row[] => cs.map((c) => ({ ...c, key: nextKey.current++ })), [])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [errs, setErrs] = useState<Record<number, { name?: string; phone?: string }>>({})
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    api
      .contacts(deviceId)
      .then((r) => live && setRows(toRows(r.contacts)))
      .catch((e) => live && setLoadErr(apiErrorText(e, t, {}, t('common.loadFailed'))))
    return () => {
      live = false
    }
  }, [deviceId, toRows, t])

  const edit = (fn: (rs: Row[]) => Row[]) => {
    setSaved(false)
    setRows((rs) => (rs ? fn(rs) : rs))
  }
  const move = (i: number, d: -1 | 1) =>
    edit((rs) => {
      const j = i + d
      if (j < 0 || j >= rs.length) return rs
      const n = [...rs]
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!rows) return
    const clean = rows.map((r) => ({ ...r, name: r.name.trim(), phone: r.phone.replace(/[\s-]/g, '') }))
    const v: typeof errs = {}
    const seen = new Set<string>()
    clean.forEach((r) => {
      const x: { name?: string; phone?: string } = {}
      if (!r.name) x.name = t('contacts.nameRequired')
      if (!E164.test(r.phone)) x.phone = t('signup.phoneInvalid')
      else if (seen.has(r.phone)) x.phone = t('contacts.duplicate')
      seen.add(r.phone)
      if (x.name || x.phone) v[r.key] = x
    })
    setErrs(v)
    setErr(null)
    setSaved(false)
    if (Object.keys(v).length) return
    setBusy(true)
    try {
      const r = await api.putContacts(
        deviceId,
        clean.map(({ name, phone }) => ({ name, phone })),
      )
      setRows(toRows(r.contacts))
      setSaved(true)
    } catch (x) {
      setErr(apiErrorText(x, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardTitle icon={ContactIcon}>{t('contacts.title')}</CardTitle>
      <p className="mb-3 text-muted">{t('contacts.help', { count: MAX_CONTACTS })}</p>
      {loadErr && <FormError message={loadErr} />}
      {!rows && !loadErr && <Skeleton className="h-24 w-full" />}
      {rows && rows.length === 0 && <p className="mb-3 rounded-xl bg-sunken/70 px-4 py-3 text-muted">{t('contacts.none')}</p>}
      {rows && !canEdit && rows.length > 0 && (
        <ol className="divide-y divide-line">
          {rows.map((r, i) => (
            <li key={r.key} className="flex items-center gap-3 py-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-primary-ink tabular-nums">{i + 1}</span>
              <span className="min-w-0">
                <span className="block truncate font-semibold">{r.name}</span>
                <span className="block text-muted tabular-nums">{r.phone}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {rows && !canEdit && <p className="mt-2 text-sm text-muted">{t('contacts.ownerOnly')}</p>}
      {rows && canEdit && (
        <form onSubmit={save} noValidate>
          <ol className="flex flex-col gap-3">
            <AnimatePresence initial={false}>
              {rows.map((r, i) => {
                const label = r.name.trim() || t('contacts.number', { n: i + 1 })
                return (
                  <motion.li
                    key={r.key}
                    layout="position"
                    transition={SPRING}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }}
                    className="rounded-2xl border border-line/80 bg-sunken/40 p-3"
                    aria-label={label}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{t('contacts.number', { n: i + 1 })}</span>
                      <span className="flex gap-1">
                        <button type="button" className={btn('secondary', 'w-11 px-0')} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('contacts.up', { name: label })}>
                          <ArrowUp className="size-5" aria-hidden />
                        </button>
                        <button
                          type="button"
                          className={btn('secondary', 'w-11 px-0')}
                          disabled={i === rows.length - 1}
                          onClick={() => move(i, 1)}
                          aria-label={t('contacts.down', { name: label })}
                        >
                          <ArrowDown className="size-5" aria-hidden />
                        </button>
                        <button
                          type="button"
                          className={btn('secondary', 'w-11 px-0 text-alert-ink')}
                          onClick={() => edit((rs) => rs.filter((x) => x.key !== r.key))}
                          aria-label={t('contacts.remove', { name: label })}
                        >
                          <Trash2 className="size-5" aria-hidden />
                        </button>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
                      <Field label={t('contacts.name')} error={errs[r.key]?.name} className="mt-2">
                        {(p) => (
                          <input
                            {...p}
                            className={INPUT}
                            maxLength={60}
                            autoComplete="off"
                            value={r.name}
                            onChange={(e) => edit((rs) => rs.map((x) => (x.key === r.key ? { ...x, name: e.target.value } : x)))}
                          />
                        )}
                      </Field>
                      <Field label={t('contacts.phone')} error={errs[r.key]?.phone} className="mt-2">
                        {(p) => (
                          <input
                            {...p}
                            className={INPUT}
                            type="tel"
                            inputMode="tel"
                            autoComplete="off"
                            placeholder="+919876543210"
                            value={r.phone}
                            onChange={(e) => edit((rs) => rs.map((x) => (x.key === r.key ? { ...x, phone: e.target.value } : x)))}
                          />
                        )}
                      </Field>
                    </div>
                  </motion.li>
                )
              })}
            </AnimatePresence>
          </ol>
          <p className="mt-2 text-sm text-muted">{t('common.phoneHint')}</p>
          <FormError message={err} />
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={btn('secondary')}
              disabled={rows.length >= MAX_CONTACTS}
              onClick={() => edit((rs) => [...rs, { name: '', phone: '', key: nextKey.current++ }])}
            >
              <Plus className="size-5" aria-hidden />
              {t('contacts.add')}
            </button>
            <button type="submit" className={btn('primary')} disabled={busy}>
              {busy && <Spinner />}
              {t('contacts.save')}
            </button>
            {saved && (
              <span role="status" className="inline-flex items-center gap-1.5 font-semibold text-ok-ink">
                <Check className="size-5" aria-hidden />
                {t('contacts.saved')}
              </span>
            )}
          </div>
        </form>
      )}
    </Card>
  )
}

function CopyField({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="mt-2">
      <span className="block text-sm font-semibold text-muted">{label}</span>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-xl bg-surface px-3 py-2.5 font-mono text-sm break-all">{value}</code>
        <button type="button" className={btn('secondary', 'shrink-0')} onClick={() => void copy()} aria-label={t('share.copyNamed', { what: label })}>
          {copied ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />}
          <span aria-live="polite">{copied ? t('share.copied') : t('share.copy')}</span>
        </button>
      </div>
    </div>
  )
}

const ROLE_LABEL: Record<string, string> = { owner: 'share.roleOwner', caregiver: 'share.roleCaregiver', wearer: 'share.roleWearer' }

/** Owner only (R4): a login for the person wearing the watch. It sees this watch and can send SOS, nothing else. */
function WearerLoginForm({ deviceId, onAdded }: { deviceId: string; onAdded: () => Promise<void> }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      await api.addWearer(deviceId, { name: name.trim(), email: email.trim(), password })
      setName('')
      setEmail('')
      setPassword('')
      await onAdded()
    } catch (x) {
      setErr(apiErrorText(x, t, { 409: t('share.wearerExists') }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="mt-4 border-t border-line pt-4">
      <h4 className="font-semibold">{t('share.wearerLogin')}</h4>
      <p className="text-sm text-muted">{t('share.wearerHelp')}</p>
      <Field label={t('share.wearerName')}>
        {(p) => <input {...p} className={INPUT} required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label={t('share.wearerEmail')}>
        {(p) => <input {...p} className={INPUT} type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <Field label={t('share.wearerPassword')} hint={t('share.wearerPasswordHint')}>
        {(p) => <input {...p} className={INPUT} type="password" required minLength={8} maxLength={128} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
      <button type="submit" className={btn('primary', 'mt-3')} disabled={busy}>
        {busy ? <Spinner /> : <Plus className="size-5" aria-hidden />}
        {t('share.addWearer')}
      </button>
      <FormError message={err} />
    </form>
  )
}

/** Who can see this watch; owner invites / revokes / removes, others can leave. */
export function SharingCard({ device, access, onChanged }: { device: Device; access: Access; onChanged: () => Promise<void> }) {
  const { t } = useTranslation()
  const { caregiver } = useAuth()
  const { refresh } = useLive()
  const navigate = useNavigate()
  const owner = access.role === 'owner'
  const me = String(caregiver?.id ?? '')
  const [email, setEmail] = useState('')
  const [created, setCreated] = useState<CreatedInvite | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function invite(e: FormEvent) {
    e.preventDefault()
    if (!email.trim()) return
    setBusy('invite')
    setErr(null)
    setCreated(null)
    try {
      setCreated(await api.createInvite(device.id, email.trim()))
      setEmail('')
      await onChanged()
    } catch (x) {
      setErr(apiErrorText(x, t, { 409: t('share.already') }))
    } finally {
      setBusy(null)
    }
  }

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key)
    setErr(null)
    try {
      await fn()
    } catch (x) {
      setErr(apiErrorText(x, t))
    } finally {
      setBusy(null)
    }
  }

  const revoke = (id: number) => run(`inv-${id}`, async () => {
    await api.revokeInvite(id)
    await onChanged()
  })
  const remove = (id: number, name: string) => {
    if (!window.confirm(t('share.removeConfirm', { name }))) return
    void run(`cg-${id}`, async () => {
      await api.removeCaregiver(device.id, id)
      await onChanged()
    })
  }
  const leave = () => {
    if (!window.confirm(t('share.leaveConfirm', { name: device.name || device.id }))) return
    void run('leave', async () => {
      await api.removeCaregiver(device.id, me)
      await refresh()
      navigate('/', { replace: true })
    })
  }

  return (
    <Card>
      <CardTitle icon={Users} right={<Pill tone={owner ? 'primary' : 'neutral'}>{t(owner ? 'share.roleOwner' : 'share.roleCaregiver')}</Pill>}>
        {t('share.title')}
      </CardTitle>
      <ul className="divide-y divide-line">
        {access.caregivers.map((c) => {
          const self = String(c.id) === me
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="min-w-0">
                <span className="block truncate font-semibold">
                  {c.name} {self && <span className="font-normal text-muted">{t('share.you')}</span>}
                </span>
                <span className="block truncate text-sm text-muted">
                  {c.email} · {t(ROLE_LABEL[c.role] ?? 'share.roleCaregiver')}
                </span>
              </span>
              {owner && !self && c.role !== 'owner' && (
                <button className={btn('secondary', 'text-alert-ink')} disabled={busy !== null} onClick={() => remove(c.id, c.name)}>
                  <X className="size-5" aria-hidden />
                  {t('share.remove')}{' '}
                  <span className="sr-only">{c.name}</span>
                </button>
              )}
            </li>
          )
        })}
      </ul>

      {owner && (
        <>
          {access.invites.length > 0 && (
            <>
              <h4 className="mt-4 font-semibold">{t('share.pending')}</h4>
              <ul className="divide-y divide-line">
                {access.invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{i.email}</span>
                      <span className="block text-sm text-muted">{t('share.expires', { time: fmtTime(i.expires_at) })}</span>
                    </span>
                    <button className={btn('secondary')} disabled={busy !== null} onClick={() => void revoke(i.id)}>
                      {t('share.revoke')}{' '}
                      <span className="sr-only">{i.email}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <form onSubmit={invite} className="mt-4 border-t border-line pt-4">
            <Field label={t('share.inviteEmail')} hint={t('share.inviteHint')} className="mt-0">
              {(p) => <input {...p} className={INPUT} type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}
            </Field>
            <button type="submit" className={btn('primary', 'mt-3')} disabled={busy !== null}>
              {busy === 'invite' ? <Spinner /> : <Plus className="size-5" aria-hidden />}
              {t('share.invite')}
            </button>
          </form>
          {created && (
            <div role="status" className="mt-4 rounded-2xl border border-primary/30 bg-primary-soft/60 p-4">
              <p className="font-semibold">{created.emailed ? t('share.emailed', { email: created.invite.email }) : t('share.notEmailed')}</p>
              <CopyField label={t('share.code')} value={created.code} />
              <CopyField label={t('share.link')} value={created.link} />
            </div>
          )}
          {!access.caregivers.some((c) => c.role === 'wearer') && <WearerLoginForm deviceId={device.id} onAdded={onChanged} />}
        </>
      )}
      <FormError message={err} />
      {!owner && (
        <button className={btn('secondary', 'mt-4 text-alert-ink')} disabled={busy !== null} onClick={leave}>
          {busy === 'leave' ? <Spinner /> : <LogOut className="size-5" aria-hidden />}
          {t('share.leave')}
        </button>
      )}
    </Card>
  )
}

/** Owner only: unpair. The watch stops sending and must be paired again; history stays. */
export function RemoveWatch({ device }: { device: Device }) {
  const { t } = useTranslation()
  const { refresh } = useLive()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function remove() {
    if (!window.confirm(t('share.removeWatchConfirm', { name: device.name || device.id }))) return
    setBusy(true)
    setErr(null)
    try {
      await api.deleteDevice(device.id)
      await refresh()
      navigate('/', { replace: true })
    } catch (x) {
      setErr(apiErrorText(x, t))
      setBusy(false)
    }
  }
  return (
    <Card>
      <CardTitle icon={Watch}>{t('share.removeWatch')}</CardTitle>
      <p className="mb-3 text-muted">{t('share.removeWatchHelp')}</p>
      <button className={btn('danger')} disabled={busy} onClick={() => void remove()}>
        {busy ? <Spinner /> : <Trash2 className="size-5" aria-hidden />}
        {t('share.removeWatch')}
      </button>
      <FormError message={err} />
    </Card>
  )
}

/** Watch settings on the device page: wearer profile, emergency contacts, sharing, unpair. */
export function WatchSettings({ device, onSaved, className = '' }: { device: Device; onSaved: (d: Device) => void; className?: string }) {
  const { t } = useTranslation()
  const [access, setAccess] = useState<Access | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setAccess(await api.access(device.id))
      setErr(null)
    } catch (e) {
      setErr(apiErrorText(e, t, {}, t('common.loadFailed')))
    }
  }, [device.id, t])
  useEffect(() => {
    void load()
  }, [load])
  const owner = access?.role === 'owner'

  return (
    <div className={`flex flex-col gap-4 sm:gap-5 ${className}`}>
      <WearerCard key={device.id} device={device} onSaved={onSaved} />
      {err && <FormError message={err} />}
      {access && <ContactsCard deviceId={device.id} canEdit={owner} />}
      {access && <SharingCard device={device} access={access} onChanged={load} />}
      {owner && <RemoveWatch device={device} />}
    </div>
  )
}
