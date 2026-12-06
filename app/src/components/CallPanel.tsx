import { Mic, MicOff, Phone, PhoneIncoming, PhoneOff, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useCall, type CallStatus } from '../call'
import { useLive } from '../live'
import { useNow } from '../lib/useNow'
import type { Device } from '../types'
import { Spinner } from './brand/Loader'
import { btn, SPRING } from './ui'

const STATUS_KEY: Partial<Record<CallStatus, string>> = {
  connecting: 'call.connecting',
  calling: 'call.calling',
  joining: 'call.joining',
}

function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Call UI enters/leaves with a short spring; incoming calls are never faded in (always readable). */
const PANEL = {
  initial: { y: -12, scale: 0.98 },
  animate: { y: 0, scale: 1 },
  exit: { opacity: 0, scale: 0.97, transition: { duration: 0.18 } },
  transition: SPRING,
}

interface IncomingProps {
  device: Pick<Device, 'id' | 'name'>
  onAccept: () => void
  onReject: () => void
}

export function IncomingCallBanner({ device, onAccept, onReject }: IncomingProps) {
  const { t } = useTranslation()
  return (
    <div className="relative overflow-hidden rounded-card bg-gradient-to-br from-primary to-primary-strong p-5 text-on-primary shadow-xl shadow-primary/25" role="alert">
      <div className="flex items-center gap-4">
        <span className="relative grid size-12 shrink-0 place-items-center rounded-full bg-on-primary/15">
          <span className="absolute inset-0 animate-pulse-ring rounded-full bg-on-primary/30" aria-hidden="true" />
          <PhoneIncoming className="relative size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <strong className="block text-xl leading-tight">{t('call.incomingFrom', { name: device.name || device.id })}</strong>
          <div className="opacity-90">{t('call.incomingHelp')}</div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button className={btn('bare', 'min-h-13 bg-on-primary text-primary-strong hover:bg-on-primary/90')} onClick={onAccept}>
          <Phone className="size-5" aria-hidden />
          {t('call.accept')}
        </button>
        <button className={btn('bare', 'min-h-13 border-2 border-on-primary/80 bg-transparent text-on-primary hover:bg-on-primary/10')} onClick={onReject}>
          <PhoneOff className="size-5" aria-hidden />
          {t('call.reject')}
        </button>
      </div>
    </div>
  )
}

/** Five bars following the mic level. Driven by rAF + refs (transform only), no React re-renders. */
function MicMeter({ level, muted }: { level: () => number; muted: boolean }) {
  const { t } = useTranslation()
  const bars = useRef<(HTMLSpanElement | null)[]>([])
  useEffect(() => {
    let raf = 0
    let smooth = 0
    const tick = () => {
      const l = level()
      smooth = l > smooth ? l : smooth * 0.85 + l * 0.15
      bars.current.forEach((el, i) => {
        if (!el) return
        const weight = [0.55, 0.8, 1, 0.8, 0.55][i]
        el.style.transform = `scaleY(${Math.max(0.15, Math.min(1, smooth * weight * 1.6))})`
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [level])
  return (
    <span className={`flex h-6 items-center gap-[3px] ${muted ? 'opacity-40' : ''}`} role="img" aria-label={t('call.micLevel')}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          ref={(el) => {
            bars.current[i] = el
          }}
          className="block h-full w-1 origin-center scale-y-[0.15] rounded-full bg-primary transition-transform duration-75"
        />
      ))}
    </span>
  )
}

/** Global call UI: incoming-call banners and the in-call bar. Rendered once at the top of the main area. */
export function CallPanel() {
  const { t } = useTranslation()
  const call = useCall()
  const { devices, incomingCalls } = useLive()
  const now = useNow()
  const name = (id: string | null) => {
    const d = devices.find((x) => x.id === id)
    return d?.name || id || ''
  }

  const incoming = call.status === 'idle' || call.status === 'ended' ? Object.values(incomingCalls) : []
  const ended = call.status === 'ended'
  const active = call.status === 'active'
  const ringing = !ended && !active && call.status !== 'idle'

  return (
    <AnimatePresence initial={false} mode="popLayout">
      {incoming.map((c) => (
        <motion.div key={`in-${c.device_id}`} layout="position" {...PANEL}>
          <IncomingCallBanner
            device={{ id: c.device_id, name: name(c.device_id) }}
            onAccept={() => void call.accept(c.device_id)}
            onReject={() => call.reject(c.device_id)}
          />
        </motion.div>
      ))}
      {call.status !== 'idle' && (
        <motion.div
          key="call-bar"
          layout="position"
          {...PANEL}
          className={`flex flex-wrap items-center justify-between gap-3 rounded-card border-2 bg-surface p-4 shadow-card ${ended ? 'border-line' : 'border-primary'}`}
          role="status"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className={`relative grid size-11 shrink-0 place-items-center rounded-full ${ended ? 'bg-sunken text-muted' : 'bg-primary-soft text-primary-ink'}`}>
              {ringing && <span className="absolute inset-0 animate-pulse-ring rounded-full bg-primary/30" aria-hidden="true" />}
              <AnimatePresence initial={false} mode="wait">
                <motion.span
                  key={ended ? 'off' : active ? 'on' : 'ring'}
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="relative"
                >
                  {ended ? <PhoneOff className="size-5" aria-hidden /> : <Phone className="size-5" aria-hidden />}
                </motion.span>
              </AnimatePresence>
            </span>
            <div className="min-w-0">
              <strong className="block truncate text-lg">{name(call.deviceId)}</strong>{' '}
              <AnimatePresence initial={false} mode="wait">
                <motion.span
                  key={call.status}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15 }}
                  className="flex items-center gap-2.5 text-muted tabular-nums"
                >
                  {active ? (
                    <>
                      {t('call.inCall', { duration: call.startedAt ? duration(now - call.startedAt) : '' })}
                      {call.muted ? ` ${t('call.muted')}` : ''}
                      <MicMeter level={call.micLevel} muted={call.muted} />
                    </>
                  ) : ended ? (
                    (call.message ?? t('call.ended'))
                  ) : (
                    <>
                      <Spinner className="size-4 text-primary" />
                      {t(STATUS_KEY[call.status] ?? 'call.joining')}
                    </>
                  )}
                </motion.span>
              </AnimatePresence>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {active && (
              <button className={btn('secondary')} onClick={call.toggleMute}>
                {call.muted ? <Mic className="size-5" aria-hidden /> : <MicOff className="size-5" aria-hidden />}
                {call.muted ? t('call.unmute') : t('call.mute')}
              </button>
            )}
            {ended ? (
              <button className={btn('secondary')} onClick={call.dismiss}>
                <X className="size-5" aria-hidden />
                {t('call.close')}
              </button>
            ) : (
              <button className={btn('danger')} onClick={call.hangup}>
                <PhoneOff className="size-5" aria-hidden />
                {t('call.hangUp')}
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
