import { Loader2, Plug, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api, ApiError } from '../lib/api'
import { fmtTime } from '../lib/time'
import type { Device, McpServer, McpTool } from '../types'
import { btn, Card, CardTitle, EASE_OUT, Pill, Reveal, Skeleton, SPRING, Stagger, type PillTone } from './ui'

const INPUT =
  'mt-1.5 block min-h-12 w-full rounded-xl border border-line bg-surface px-4 text-base text-ink shadow-xs placeholder:text-muted ' +
  'transition-shadow focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 focus-visible:border-primary'

const STATUS_TONE: Record<McpServer['status'], PillTone> = { connected: 'ok', error: 'alert', unknown: 'neutral' }

const errMsg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)

/** Accessible on/off switch (button role="switch") with a spring thumb. */
function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  const id = useId()
  return (
    <span className="flex min-h-11 items-center justify-between gap-3">
      <span id={id} className="text-sm font-semibold">
        {label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-60 ${
          checked ? 'justify-end bg-primary' : 'justify-start bg-line'
        }`}
      >
        <motion.span layout transition={SPRING} className="size-6 rounded-full bg-white shadow-sm" aria-hidden="true" />
      </button>
    </span>
  )
}

function ToolRow({ tool, onChange }: { tool: McpTool; onChange: (t: McpTool) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function save(patch: { enabled?: boolean; is_action?: boolean }) {
    const prev = tool
    onChange({ ...tool, ...patch }) // optimistic
    setBusy(true)
    setErr(null)
    try {
      onChange((await api.patchMcpTool(tool.id, patch)).tool)
    } catch (e) {
      onChange(prev)
      setErr(errMsg(e, t('common.saveFailed')))
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-sm font-semibold break-all">{tool.name}</code>
        {tool.read_only_hint && <Pill tone="primary">{t('mcp.readOnly')}</Pill>}
      </div>
      {tool.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{tool.description}</p>}
      <div className="mt-1 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        <Switch checked={tool.enabled} disabled={busy} label={t('mcp.toolOn')} onChange={(v) => void save({ enabled: v })} />
        <Switch checked={tool.is_action} disabled={busy} label={t('mcp.askFirst')} onChange={(v) => void save({ is_action: v })} />
      </div>
      {err && (
        <p role="alert" className="text-sm font-semibold text-alert-ink">
          {err}
        </p>
      )}
    </li>
  )
}

function ServerItem({ server, onChange, onDeleted }: { server: McpServer; onChange: (s: McpServer) => void; onDeleted: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<'refresh' | 'delete' | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function refresh() {
    setBusy('refresh')
    setErr(null)
    try {
      onChange((await api.refreshMcpServer(server.id)).server)
    } catch (e) {
      setErr(errMsg(e, t('common.loadFailed')))
    } finally {
      setBusy(null)
    }
  }
  async function remove() {
    if (!window.confirm(t('mcp.deleteConfirm', { name: server.name }))) return
    setBusy('delete')
    setErr(null)
    try {
      await api.deleteMcpServer(server.id)
      onDeleted()
    } catch (e) {
      setErr(errMsg(e, t('common.saveFailed')))
      setBusy(null)
    }
  }
  const setTool = (tool: McpTool) => onChange({ ...server, tools: server.tools.map((x) => (x.id === tool.id ? tool : x)) })

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.24, ease: EASE_OUT } }}
      exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.18, ease: EASE_OUT } }}
      className="rounded-xl border border-line bg-surface p-3.5 sm:p-4"
      aria-label={server.name}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-lg font-bold">
            <span className="break-words">{server.name}</span>
            <Pill tone={STATUS_TONE[server.status]}>{t(`mcp.status.${server.status}`)}</Pill>
          </p>
          <p className="text-sm break-all text-muted">{server.url}</p>
          {server.auth_header_name && (
            <p className="text-sm text-muted">{t('mcp.auth', { name: server.auth_header_name, value: server.auth_header_value ?? '' })}</p>
          )}
          {server.last_checked_at && <p className="text-sm text-muted">{t('mcp.lastChecked', { time: fmtTime(server.last_checked_at) })}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btn('secondary')} onClick={() => void refresh()} disabled={!!busy}>
            {busy === 'refresh' ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <RefreshCw className="size-5" aria-hidden />}
            {busy === 'refresh' ? t('mcp.refreshing') : t('mcp.refresh')}
          </button>
          <button className={btn('secondary', 'text-alert-ink')} onClick={() => void remove()} disabled={!!busy} aria-label={t('mcp.deleteNamed', { name: server.name })}>
            <Trash2 className="size-5" aria-hidden />
            <span className="max-sm:sr-only">{t('mcp.delete')}</span>
          </button>
        </div>
      </div>
      {server.status === 'error' && server.last_error && (
        <p role="alert" className="mt-2 rounded-lg bg-alert-soft px-3 py-2 text-sm font-semibold break-words text-alert-ink">
          {server.last_error}
        </p>
      )}
      {err && (
        <p role="alert" className="mt-2 text-sm font-semibold text-alert-ink">
          {err}
        </p>
      )}
      <div className="mt-3 border-t border-line pt-2">
        <p className="text-sm font-semibold text-muted">{t('mcp.tools', { count: server.tools.length })}</p>
        {server.tools.length === 0 ? (
          <p className="py-2 text-sm text-muted">{t('mcp.noTools')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {server.tools.map((tool) => (
              <ToolRow key={tool.id} tool={tool} onChange={setTool} />
            ))}
          </ul>
        )}
      </div>
    </motion.li>
  )
}

function AddServerForm({ deviceId, onAdded, onCancel }: { deviceId: string; onAdded: (s: McpServer) => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [headerName, setHeaderName] = useState('')
  const [headerValue, setHeaderValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      const { server } = await api.addMcpServer(deviceId, {
        name: name.trim(),
        url: url.trim(),
        header_name: headerName.trim() || null,
        header_value: headerValue || null,
      })
      // Test it straight away so the tools show up; a failed test still keeps the server.
      let shown = server
      try {
        shown = (await api.refreshMcpServer(server.id)).server
      } catch {
        /* status stays "not tested"; the card's Test button retries */
      }
      onAdded(shown)
    } catch (e) {
      setErr(errMsg(e, t('common.saveFailed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <motion.form
      onSubmit={submit}
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.24, ease: EASE_OUT }}
      className="overflow-hidden"
      aria-label={t('mcp.add')}
    >
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-line bg-sunken/50 p-4 sm:grid-cols-2">
        <label className="block font-semibold">
          {t('mcp.name')}
          <input className={INPUT} required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('mcp.namePlaceholder')} />
        </label>
        <label className="block font-semibold">
          {t('mcp.url')}
          <input className={INPUT} required type="url" inputMode="url" maxLength={2000} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" />
        </label>
        <label className="block font-semibold">
          {t('mcp.headerName')}
          <input className={INPUT} maxLength={64} value={headerName} onChange={(e) => setHeaderName(e.target.value)} placeholder="Authorization" autoComplete="off" />
        </label>
        <label className="block font-semibold">
          {t('mcp.headerValue')}
          <input className={INPUT} type="password" maxLength={4096} value={headerValue} onChange={(e) => setHeaderValue(e.target.value)} autoComplete="off" />
        </label>
        <p className="text-sm text-muted sm:col-span-2">{t('mcp.headerHelp')}</p>
        {err && (
          <p role="alert" className="rounded-xl bg-alert-soft px-4 py-3 font-semibold break-words text-alert-ink sm:col-span-2">
            {err}
          </p>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button type="submit" className={btn('primary')} disabled={busy}>
            {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Plug className="size-5" aria-hidden />}
            {busy ? t('mcp.saving') : t('mcp.save')}
          </button>
          <button type="button" className={btn('secondary')} onClick={onCancel} disabled={busy}>
            <X className="size-5" aria-hidden />
            {t('mcp.cancel')}
          </button>
        </div>
      </div>
    </motion.form>
  )
}

type Load = { state: 'loading' } | { state: 'disabled'; message: string } | { state: 'error'; message: string } | { state: 'ready'; servers: McpServer[] }

/** Per-watch MCP servers whose tools the watch assistant may use (Settings → Integrations). */
export function Integrations({ devices }: { devices: Device[] }) {
  const { t } = useTranslation()
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? '')
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [adding, setAdding] = useState(false)
  const pickerId = useId()

  useEffect(() => {
    if (!deviceId && devices[0]) setDeviceId(devices[0].id)
  }, [devices, deviceId])

  const reload = useCallback(async () => {
    if (!deviceId) return
    setLoad({ state: 'loading' })
    try {
      setLoad({ state: 'ready', servers: (await api.mcpServers(deviceId)).servers })
    } catch (e) {
      if (e instanceof ApiError && e.status === 503) setLoad({ state: 'disabled', message: e.message })
      else setLoad({ state: 'error', message: errMsg(e, t('common.loadFailed')) })
    }
  }, [deviceId, t])

  useEffect(() => {
    void reload()
  }, [reload])

  const setServers = (fn: (s: McpServer[]) => McpServer[]) => setLoad((l) => (l.state === 'ready' ? { ...l, servers: fn(l.servers) } : l))

  return (
    <Card>
      <CardTitle
        icon={Plug}
        right={
          load.state === 'ready' &&
          !adding && (
            <button className={btn('primary')} onClick={() => setAdding(true)}>
              <Plus className="size-5" aria-hidden />
              {t('mcp.add')}
            </button>
          )
        }
      >
        {t('mcp.title')}
      </CardTitle>
      <p className="mb-3 text-muted">{t('mcp.help')}</p>
      {devices.length > 1 && (
        <label htmlFor={pickerId} className="mb-3 block font-semibold">
          {t('mcp.watch')}
          <select
            id={pickerId}
            className={INPUT}
            value={deviceId}
            onChange={(e) => {
              setAdding(false)
              setDeviceId(e.target.value)
            }}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name || d.id}
              </option>
            ))}
          </select>
        </label>
      )}

      {!deviceId ? (
        <p className="text-muted">{t('nav.noWatches')}</p>
      ) : load.state === 'loading' ? (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">{t('app.loading')}</span>
          <Skeleton className="h-20 w-full" />
        </div>
      ) : load.state === 'disabled' ? (
        <p role="note" className="rounded-xl bg-warn-soft px-4 py-3 font-semibold text-warn-ink">
          {t('mcp.disabled')} <span className="block text-sm font-normal">{load.message}</span>
        </p>
      ) : load.state === 'error' ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-alert-soft px-4 py-3 text-alert-ink">
          <span className="font-semibold">{load.message}</span>
          <button className={btn('secondary')} onClick={() => void reload()}>
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <Stagger className="flex flex-col gap-3">
          <AnimatePresence initial={false}>
            {adding && (
              <AddServerForm
                key="add"
                deviceId={deviceId}
                onCancel={() => setAdding(false)}
                onAdded={(s) => {
                  setAdding(false)
                  setServers((list) => [...list, s])
                }}
              />
            )}
          </AnimatePresence>
          {load.servers.length === 0 && !adding && (
            <Reveal>
              <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-muted">{t('mcp.empty')}</p>
            </Reveal>
          )}
          <ul className="flex flex-col gap-3">
            <AnimatePresence initial={false}>
              {load.servers.map((s) => (
                <ServerItem
                  key={s.id}
                  server={s}
                  onChange={(next) => setServers((list) => list.map((x) => (x.id === next.id ? next : x)))}
                  onDeleted={() => setServers((list) => list.filter((x) => x.id !== s.id))}
                />
              ))}
            </AnimatePresence>
          </ul>
          <Reveal>
            <p className="flex items-start gap-2 text-sm text-muted">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('mcp.safety')}
            </p>
          </Reveal>
        </Stagger>
      )}
    </Card>
  )
}
