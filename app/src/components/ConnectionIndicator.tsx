import { useTranslation } from 'react-i18next'
import { useLive } from '../live'

const DOT = { connected: 'bg-ok', reconnecting: 'bg-warn', offline: 'bg-muted' } as const

/** Live (SSE) connection state. `compact` hides the label visually on small bars. */
export function ConnectionIndicator({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation()
  const { connection } = useLive()
  return (
    <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line/70 bg-surface/60 px-3 text-sm font-semibold text-muted" role="status">
      <span className="relative flex size-2.5" aria-hidden="true">
        {connection === 'connected' && <span className="absolute inset-0 animate-ping rounded-full bg-ok opacity-60" />}
        <span className={`relative size-2.5 rounded-full ${DOT[connection]}`} />
      </span>
      <span className={compact ? 'sr-only' : ''}>{t(`connection.${connection}`)}</span>
    </span>
  )
}
