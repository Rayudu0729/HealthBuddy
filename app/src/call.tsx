import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import i18n from './i18n'
import { API_BASE, getToken, wsOrigin } from './lib/platform'

/**
 * Live caregiver <-> watch call (contract: backend/API.md, /api/v1/call/ws).
 * The dashboard opens the WebSocket only for a call (start, accept or reject).
 */
export type CallStatus = 'idle' | 'connecting' | 'calling' | 'joining' | 'active' | 'ended'

export interface CallState {
  status: CallStatus
  deviceId: string | null
  muted: boolean
  message: string | null
  startedAt: number | null
}

interface CallCtx extends CallState {
  start: (deviceId: string) => Promise<void>
  accept: (deviceId: string) => Promise<void>
  reject: (deviceId: string) => void
  hangup: () => void
  toggleMute: () => void
  dismiss: () => void
  /** current mic input level 0..1 (0 while muted or not in a call), for the level meter */
  micLevel: () => number
}

const Ctx = createContext<CallCtx | null>(null)

const IDLE: CallState = { status: 'idle', deviceId: null, muted: false, message: null, startedAt: null }

export function callUrl(
  deviceId: string,
  loc: Pick<Location, 'protocol' | 'host'> = window.location,
  base = API_BASE,
  token = getToken(),
): string {
  // Native app: API host from VITE_API_BASE, bearer token as ?access_token= (no WebSocket headers in browsers).
  const auth = token ? `&access_token=${encodeURIComponent(token)}` : ''
  return `${wsOrigin(base, loc)}/api/v1/call/ws?device=${encodeURIComponent(deviceId)}${auth}`
}

/** Mic -> 16 kHz s16le 20 ms frames, and 16 kHz frames -> speaker, via AudioWorklets in public/worklets. */
class CallAudio {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private player: AudioWorkletNode | null = null
  private analyser: AnalyserNode | null = null
  private buf: Uint8Array<ArrayBuffer> | null = null

  async open(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(i18n.t('call.needsHttps'))
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    })
    this.ctx = new AudioContext()
    await this.ctx.audioWorklet.addModule('/worklets/pcm-capture.js')
    await this.ctx.audioWorklet.addModule('/worklets/pcm-playback.js')
  }

  /** Start streaming; onFrame receives 640-byte ArrayBuffers. */
  start(onFrame: (b: ArrayBuffer) => void) {
    const ctx = this.ctx
    if (!ctx || !this.stream) return
    void ctx.resume()
    const src = ctx.createMediaStreamSource(this.stream)
    const cap = new AudioWorkletNode(ctx, 'pcm-capture')
    cap.port.onmessage = (e: MessageEvent<ArrayBuffer>) => onFrame(e.data)
    const sink = ctx.createGain()
    sink.gain.value = 0 // keeps the capture node pulled without playing the mic back
    src.connect(cap).connect(sink).connect(ctx.destination)
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 256
    this.buf = new Uint8Array(this.analyser.fftSize)
    src.connect(this.analyser)
    this.player = new AudioWorkletNode(ctx, 'pcm-playback', { outputChannelCount: [1] })
    this.player.connect(ctx.destination)
  }

  play(b: ArrayBuffer) {
    this.player?.port.postMessage(b, [b])
  }

  /** RMS of the latest mic samples, scaled to roughly 0..1. */
  level(): number {
    const a = this.analyser
    const b = this.buf
    if (!a || !b) return 0
    a.getByteTimeDomainData(b)
    let sum = 0
    for (let i = 0; i < b.length; i++) {
      const v = (b[i] - 128) / 128
      sum += v * v
    }
    return Math.min(1, Math.sqrt(sum / b.length) * 4)
  }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close().catch(() => {})
    this.ctx = null
    this.stream = null
    this.player = null
    this.analyser = null
    this.buf = null
  }
}

/** Messages are resolved in the UI language when the call ends. */
const ENDED_KEY: Record<string, string> = {
  reject: 'call.declined',
  busy: 'call.busy',
  hangup: 'call.ended',
}
const tr = (key: string) => i18n.t(key)

export function CallProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<CallState>(IDLE)
  const ws = useRef<WebSocket | null>(null)
  const audio = useRef<CallAudio | null>(null)
  const muted = useRef(false)
  const joinTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const cleanup = useCallback(() => {
    clearTimeout(joinTimer.current)
    const s = ws.current
    ws.current = null
    if (s && s.readyState <= WebSocket.OPEN) s.close()
    audio.current?.close()
    audio.current = null
  }, [])

  const end = useCallback(
    (message: string) => {
      cleanup()
      setState((s) => ({ ...s, status: 'ended', message, startedAt: null }))
    },
    [cleanup],
  )

  useEffect(() => cleanup, [cleanup])

  const goActive = useCallback(() => {
    clearTimeout(joinTimer.current)
    const a = audio.current
    a?.start((frame) => {
      const s = ws.current
      if (!muted.current && s?.readyState === WebSocket.OPEN) s.send(frame)
    })
    setState((s) => ({ ...s, status: 'active', message: null, startedAt: Date.now() }))
  }, [])

  /** Open mic + socket; mode decides what to do with the server's messages. */
  const open = useCallback(
    async (deviceId: string, mode: 'start' | 'accept') => {
      if (ws.current) return
      muted.current = false
      setState({ ...IDLE, status: 'connecting', deviceId })
      const a = new CallAudio()
      audio.current = a
      try {
        await a.open()
      } catch (e) {
        return end(e instanceof Error ? i18n.t('call.micUnavailableWhy', { reason: e.message }) : tr('call.micUnavailable'))
      }
      if (audio.current !== a) return a.close() // hung up while waiting for permission
      const s = new WebSocket(callUrl(deviceId))
      s.binaryType = 'arraybuffer'
      ws.current = s
      let active = false
      s.onopen = () => {
        if (mode === 'start') {
          s.send(JSON.stringify({ type: 'call' }))
          setState((st) => ({ ...st, status: 'calling' }))
        } else {
          setState((st) => ({ ...st, status: 'joining' }))
          joinTimer.current = setTimeout(() => end(tr('call.gone')), 4000)
        }
      }
      s.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          if (active) audio.current?.play(ev.data)
          return
        }
        let m: { type?: string; message?: string }
        try {
          m = JSON.parse(String(ev.data))
        } catch {
          return
        }
        if (m.type === 'ring' && mode === 'accept' && !active) {
          s.send(JSON.stringify({ type: 'accept' }))
          active = true
          goActive()
        } else if (m.type === 'accept' && mode === 'start' && !active) {
          active = true
          goActive()
        } else if (m.type === 'busy' && mode === 'accept' && !active) {
          end(tr('call.answeredElsewhere'))
        } else if (m.type === 'hangup' && !active) {
          end(tr(mode === 'start' ? 'call.noAnswer' : 'call.ended'))
        } else if (m.type === 'reject' || m.type === 'busy' || m.type === 'hangup') {
          end(tr(ENDED_KEY[m.type]))
        } else if (m.type === 'error') {
          end(m.message ?? tr('call.failed'))
        }
      }
      s.onclose = () => {
        if (ws.current === s) end(tr(active ? 'call.ended' : 'call.closed'))
      }
    },
    [end, goActive],
  )

  const start = useCallback((deviceId: string) => open(deviceId, 'start'), [open])
  const accept = useCallback((deviceId: string) => open(deviceId, 'accept'), [open])

  const reject = useCallback((deviceId: string) => {
    // Short-lived socket just to decline the ringing call.
    const s = new WebSocket(callUrl(deviceId))
    const t = setTimeout(() => s.close(), 4000)
    s.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return
      try {
        if (JSON.parse(ev.data).type === 'ring') s.send(JSON.stringify({ type: 'reject' }))
      } catch {
        /* ignore */
      }
      clearTimeout(t)
      setTimeout(() => s.close(), 200)
    }
  }, [])

  const hangup = useCallback(() => {
    const s = ws.current
    if (s?.readyState === WebSocket.OPEN) s.send(JSON.stringify({ type: 'hangup' }))
    end(tr('call.ended'))
  }, [end])

  const toggleMute = useCallback(() => {
    muted.current = !muted.current
    setState((s) => ({ ...s, muted: muted.current }))
  }, [])

  const dismiss = useCallback(() => setState(IDLE), [])

  const micLevel = useCallback(() => (muted.current ? 0 : (audio.current?.level() ?? 0)), [])

  const value = useMemo(
    () => ({ ...state, start, accept, reject, hangup, toggleMute, dismiss, micLevel }),
    [state, start, accept, reject, hangup, toggleMute, dismiss, micLevel],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useCall(): CallCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useCall outside CallProvider')
  return c
}
