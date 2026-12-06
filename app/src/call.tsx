import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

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
}

const Ctx = createContext<CallCtx | null>(null)

const IDLE: CallState = { status: 'idle', deviceId: null, muted: false, message: null, startedAt: null }

export function callUrl(deviceId: string, loc: Pick<Location, 'protocol' | 'host'> = window.location): string {
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${loc.host}/api/v1/call/ws?device=${encodeURIComponent(deviceId)}`
}

/** Mic -> 16 kHz s16le 20 ms frames, and 16 kHz frames -> speaker, via AudioWorklets in public/worklets. */
class CallAudio {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private player: AudioWorkletNode | null = null

  async open(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone needs HTTPS or localhost')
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
    this.player = new AudioWorkletNode(ctx, 'pcm-playback', { outputChannelCount: [1] })
    this.player.connect(ctx.destination)
  }

  play(b: ArrayBuffer) {
    this.player?.port.postMessage(b, [b])
  }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close().catch(() => {})
    this.ctx = null
    this.stream = null
    this.player = null
  }
}

const ENDED_TEXT: Record<string, string> = {
  reject: 'Call declined',
  busy: 'Watch is busy',
  hangup: 'Call ended',
}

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
        return end(e instanceof Error ? `Microphone unavailable: ${e.message}` : 'Microphone unavailable')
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
          joinTimer.current = setTimeout(() => end('Call is no longer available'), 4000)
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
          end('Answered on another dashboard')
        } else if (m.type === 'hangup' && !active) {
          end(mode === 'start' ? 'No answer' : 'Call ended')
        } else if (m.type === 'reject' || m.type === 'busy' || m.type === 'hangup') {
          end(ENDED_TEXT[m.type])
        } else if (m.type === 'error') {
          end(m.message ?? 'Call failed')
        }
      }
      s.onclose = () => {
        if (ws.current === s) end(active ? 'Call ended' : 'Connection closed')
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
    end('Call ended')
  }, [end])

  const toggleMute = useCallback(() => {
    muted.current = !muted.current
    setState((s) => ({ ...s, muted: muted.current }))
  }, [])

  const dismiss = useCallback(() => setState(IDLE), [])

  const value = useMemo(
    () => ({ ...state, start, accept, reject, hangup, toggleMute, dismiss }),
    [state, start, accept, reject, hangup, toggleMute, dismiss],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useCall(): CallCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useCall outside CallProvider')
  return c
}
