import { Bluetooth, CheckCircle2, KeyRound, Lock, RefreshCw, Watch, Wifi, WifiOff } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { connectWatch, scanWatches, stopScan, BleSetupError, type FoundWatch, type WatchLink } from '../lib/bleProv'
import {
  AUTH_OPEN,
  connectWifi,
  EspProvClient,
  isValidPop,
  normalizePop,
  PairFlowError,
  POP_LENGTH,
  ProvError,
  waitForPairing,
  type WifiNetwork,
} from '../lib/espprov'
import type { Device } from '../types'
import { Field, FormError, INPUT } from './AuthForms'
import { Spinner } from './brand/Loader'
import { btn, Card, CardTitle, EASE_OUT, Pill } from './ui'

type Step =
  | { s: 'scan' }
  | { s: 'pop'; watch: FoundWatch }
  | { s: 'wifi'; watch: FoundWatch }
  | { s: 'password'; watch: FoundWatch; ssid: string; open: boolean }
  | { s: 'joining'; watch: FoundWatch; ssid: string }
  | { s: 'pairing'; watch: FoundWatch; code?: string }
  | { s: 'done'; device: Device; confirmed: boolean }
  | { s: 'failed'; message: string }

/**
 * Bluetooth setup (native app only): find a BINDU_xxxxxx watch, open a Security 1 session with
 * its setup code, send Wi-Fi credentials, then pair it with the existing POST /devices/pair using
 * the code the watch reports over `bindu-pair`.
 */
export function BleSetup({
  pair,
  onOpen,
  onUseCode,
}: {
  /** POST /devices/pair with the wearer details already collected */
  pair: (code: string) => Promise<Device>
  onOpen: (device: Device) => void
  onUseCode: () => void
}) {
  const { t } = useTranslation()
  const [step, setStep] = useState<Step>({ s: 'scan' })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const link = useRef<WatchLink | null>(null)
  const client = useRef<EspProvClient | null>(null)
  const alive = useRef(true)
  const stepRef = useRef(step)
  useEffect(() => {
    stepRef.current = step
  }, [step])

  const bleError = useCallback(
    (e: unknown): string => {
      if (e instanceof BleSetupError) {
        const k = {
          off: 'ble.errOff',
          permission: 'ble.errPermission',
          unsupported: 'ble.errUnsupported',
          'not-found': 'ble.noneFound',
          connect: 'ble.errConnect',
          'not-bindu': 'ble.errNotBindu',
        }[e.kind]
        return t(k)
      }
      if (e instanceof ProvError && e.kind === 'pop') return t('ble.popWrong')
      if (e instanceof ProvError && e.kind === 'transport') return t('ble.errLost')
      return t('ble.errConnect')
    },
    [t],
  )

  const drop = useCallback(async () => {
    const l = link.current
    link.current = null
    client.current = null
    if (l) await l.disconnect()
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      void stopScan()
      void drop()
    }
  }, [drop])

  /* ---------- find the watch ---------- */
  const [found, setFound] = useState<FoundWatch[]>([])
  const [scanning, setScanning] = useState(false)

  const scan = useCallback(async () => {
    setErr(null)
    setFound([])
    setScanning(true)
    try {
      await scanWatches((w) => {
        if (!alive.current) return
        setFound((l) => (l.some((x) => x.deviceId === w.deviceId) ? l.map((x) => (x.deviceId === w.deviceId ? w : x)) : [...l, w]))
      })
    } catch (e) {
      if (alive.current) setErr(bleError(e))
    } finally {
      if (alive.current) setScanning(false)
    }
  }, [bleError])

  useEffect(() => {
    if (step.s === 'scan') void scan()
    // start a scan only when entering the scan step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.s])

  function pick(w: FoundWatch) {
    void stopScan()
    setErr(null)
    setPop('')
    setStep({ s: 'pop', watch: w })
  }

  /* ---------- setup code + secure session ---------- */
  const [pop, setPop] = useState('')
  const [popErr, setPopErr] = useState<string | undefined>()

  function onLinkLost() {
    if (!alive.current) return
    const cur = stepRef.current.s
    link.current = null
    client.current = null
    // during pairing, waitForPairing handles the lost link itself
    if (cur === 'wifi' || cur === 'password' || cur === 'joining') {
      setErr(t('ble.errLost'))
      setStep({ s: 'scan' })
    }
  }

  async function connect(e: FormEvent) {
    e.preventDefault()
    if (step.s !== 'pop') return
    if (!isValidPop(pop)) {
      setPopErr(t('ble.popInvalid'))
      return
    }
    setPopErr(undefined)
    setErr(null)
    setBusy(true)
    try {
      await drop() // a failed verify ends the watch's session, so every try starts a fresh link
      const l = await connectWatch(step.watch.deviceId, onLinkLost)
      link.current = l
      const c = new EspProvClient(l)
      await c.protoVersion()
      await c.startSession(pop)
      client.current = c
      if (alive.current) setStep({ s: 'wifi', watch: step.watch })
    } catch (x) {
      await drop()
      if (alive.current) {
        if (x instanceof ProvError && x.kind === 'pop') setPopErr(t('ble.popWrong'))
        else setErr(bleError(x))
      }
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  /* ---------- Wi-Fi networks ---------- */
  const [networks, setNetworks] = useState<WifiNetwork[] | null>(null)
  const [manual, setManual] = useState('')
  const [ssidErr, setSsidErr] = useState<string | undefined>()

  const scanWifi = useCallback(async () => {
    const c = client.current
    if (!c) return
    setNetworks(null)
    try {
      const n = await c.scanWifi()
      if (alive.current) setNetworks(n)
    } catch {
      if (alive.current) setNetworks([])
    }
  }, [])

  useEffect(() => {
    if (step.s === 'wifi') void scanWifi()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.s])

  function chooseNetwork(ssid: string, open: boolean) {
    if (step.s !== 'wifi' && step.s !== 'password') return
    setErr(null)
    setPassword('')
    setStep({ s: 'password', watch: step.watch, ssid, open })
  }

  function chooseManual(e: FormEvent) {
    e.preventDefault()
    const ssid = manual.trim()
    if (!ssid) {
      setSsidErr(t('ble.ssidRequired'))
      return
    }
    setSsidErr(undefined)
    chooseNetwork(ssid, false)
  }

  /* ---------- password, join, pair ---------- */
  const [password, setPassword] = useState('')

  async function join(e: FormEvent) {
    e.preventDefault()
    if (step.s !== 'password' || !client.current) return
    const { watch, ssid, open } = step
    const c = client.current
    setErr(null)
    setStep({ s: 'joining', watch, ssid })
    let r
    try {
      r = await connectWifi(c, ssid, password, {
        cancelled: () => !alive.current,
      })
    } catch (x) {
      if (!alive.current) return
      setErr(bleError(x))
      setStep({ s: 'scan' })
      return
    }
    if (!alive.current) return
    if (!r.ok) {
      if (r.reason === 'cancelled') return
      if (r.reason === 'auth') {
        setErr(t('ble.wrongPassword'))
        setStep({ s: 'password', watch, ssid, open })
      } else {
        setErr(r.reason === 'not-found' ? t('ble.notFound', { ssid }) : t('ble.wifiFailed'))
        setStep({ s: 'wifi', watch })
      }
      return
    }
    setStep({ s: 'pairing', watch })
    try {
      const out = await waitForPairing(c, pair, {
        cancelled: () => !alive.current,
        onStatus: (s) => {
          if (alive.current && s.pair === 'code' && s.code) setStep({ s: 'pairing', watch, code: s.code })
        },
      })
      await drop()
      if (alive.current) setStep({ s: 'done', device: out.device, confirmed: out.confirmed })
    } catch (x) {
      await drop()
      if (!alive.current || (x instanceof PairFlowError && x.kind === 'cancelled')) return
      setStep({
        s: 'failed',
        message: x instanceof PairFlowError && x.kind === 'lost' ? t('ble.errLost') : t('ble.errPairFailed'),
      })
    }
  }

  function startOver() {
    void drop()
    setErr(null)
    setStep({ s: 'scan' })
  }

  const useCodeLink = (
    <button type="button" onClick={onUseCode} className="mt-4 min-h-11 font-semibold text-primary underline-offset-4 hover:underline">
      {t('ble.useCode')}
    </button>
  )

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={step.s}
        initial={{ opacity: 0, y: 8 }}
        animate={{
          opacity: 1,
          y: 0,
          transition: { duration: 0.24, ease: EASE_OUT },
        }}
        exit={{ opacity: 0, y: -6, transition: { duration: 0.15 } }}
      >
        <Card as="div">
          {step.s === 'scan' && (
            <>
              <CardTitle
                icon={Bluetooth}
                right={
                  <button type="button" className={btn('secondary')} onClick={() => void scan()} disabled={scanning}>
                    {scanning ? <Spinner /> : <RefreshCw className="size-5" aria-hidden />}
                    {scanning ? t('ble.scanning') : t('ble.scanAgain')}
                  </button>
                }
              >
                {t('ble.scanTitle')}
              </CardTitle>
              <p className="text-muted">{t('ble.scanHelp')}</p>
              <FormError message={err} />
              <ul className="mt-4 flex flex-col gap-2" aria-live="polite">
                {found.map((w) => (
                  <motion.li key={w.deviceId} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                    <button type="button" onClick={() => pick(w)} className={btn('secondary', 'min-h-14 w-full justify-between text-left')}>
                      <span className="flex items-center gap-3">
                        <Watch className="size-5 text-primary" aria-hidden />
                        <span className="font-mono tracking-wide">{w.name}</span>
                      </span>
                      {w.rssi != null && <SignalBars rssi={w.rssi} />}
                    </button>
                  </motion.li>
                ))}
              </ul>
              {!scanning && !found.length && !err && <p className="mt-4 rounded-xl bg-sunken px-4 py-3 text-muted">{t('ble.noneFound')}</p>}
              {useCodeLink}
            </>
          )}

          {step.s === 'pop' && (
            <>
              <CardTitle icon={KeyRound} right={<Pill tone="primary">{step.watch.name}</Pill>}>
                {t('ble.popTitle')}
              </CardTitle>
              <form onSubmit={connect} noValidate>
                <Field label={t('ble.popLabel')} hint={t('ble.popHint')} error={popErr} className="mt-0">
                  {(p) => (
                    <input
                      {...p}
                      className={`${INPUT} font-mono text-2xl tracking-[0.3em] uppercase`}
                      autoCapitalize="characters"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      maxLength={POP_LENGTH}
                      value={pop}
                      onChange={(e) => setPop(normalizePop(e.target.value))}
                    />
                  )}
                </Field>
                <FormError message={err} />
                <button type="submit" disabled={busy} className={btn('primary', 'mt-6 min-h-13 w-full text-lg')}>
                  {busy && <Spinner />}
                  {busy ? t('ble.connecting') : t('ble.connect')}
                </button>
              </form>
              <div className="flex flex-wrap gap-x-6">
                <button
                  type="button"
                  onClick={startOver}
                  className="mt-4 min-h-11 font-semibold text-primary underline-offset-4 hover:underline"
                >
                  {t('ble.startOver')}
                </button>
                {useCodeLink}
              </div>
            </>
          )}

          {step.s === 'wifi' && (
            <>
              <CardTitle
                icon={Wifi}
                right={
                  <button type="button" className={btn('secondary')} onClick={() => void scanWifi()} disabled={networks === null}>
                    {networks === null ? <Spinner /> : <RefreshCw className="size-5" aria-hidden />}
                    {t('ble.scanAgain')}
                  </button>
                }
              >
                {t('ble.wifiTitle')}
              </CardTitle>
              <p className="text-muted">{t('ble.wifiHelp')}</p>
              <FormError message={err} />
              {networks === null ? (
                <p className="mt-4 flex items-center gap-2 text-muted" role="status">
                  <Spinner /> {t('ble.wifiScanning')}
                </p>
              ) : networks.length ? (
                <ul className="mt-4 flex flex-col gap-2">
                  {networks.map((n) => (
                    <li key={n.ssid}>
                      <button
                        type="button"
                        onClick={() => chooseNetwork(n.ssid, n.auth === AUTH_OPEN)}
                        className={btn('secondary', 'min-h-13 w-full justify-between text-left')}
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          {n.auth === AUTH_OPEN ? (
                            <Wifi className="size-5 shrink-0 text-muted" aria-label={t('ble.openNetwork')} />
                          ) : (
                            <Lock className="size-5 shrink-0 text-muted" aria-hidden />
                          )}
                          <span className="truncate">{n.ssid}</span>
                        </span>
                        <SignalBars rssi={n.rssi} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 flex items-center gap-2 rounded-xl bg-sunken px-4 py-3 text-muted">
                  <WifiOff className="size-5" aria-hidden /> {t('ble.wifiNone')}
                </p>
              )}
              <form onSubmit={chooseManual} noValidate className="mt-2">
                <Field label={t('ble.wifiOther')} error={ssidErr}>
                  {(p) => (
                    <input
                      {...p}
                      className={INPUT}
                      autoComplete="off"
                      autoCapitalize="off"
                      maxLength={32}
                      placeholder={t('ble.ssid')}
                      value={manual}
                      onChange={(e) => setManual(e.target.value)}
                    />
                  )}
                </Field>
                <button type="submit" className={btn('secondary', 'mt-3')}>
                  {t('ble.next')}
                </button>
              </form>
            </>
          )}

          {step.s === 'password' && (
            <>
              <CardTitle icon={Lock} right={<Pill tone="primary">{step.ssid}</Pill>}>
                {t('ble.password')}
              </CardTitle>
              <form onSubmit={join} noValidate>
                <Field label={t('ble.password')} hint={step.open ? t('ble.openNetwork') : t('ble.passwordHint')} className="mt-0">
                  {(p) => (
                    <input
                      {...p}
                      type="password"
                      className={INPUT}
                      autoComplete="off"
                      maxLength={64}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  )}
                </Field>
                <FormError message={err} />
                <button type="submit" className={btn('primary', 'mt-6 min-h-13 w-full text-lg')}>
                  {t('ble.join')}
                </button>
              </form>
              <button
                type="button"
                onClick={() => setStep({ s: 'wifi', watch: step.watch })}
                className="mt-4 min-h-11 font-semibold text-primary underline-offset-4 hover:underline"
              >
                {t('ble.changeNetwork')}
              </button>
            </>
          )}

          {(step.s === 'joining' || step.s === 'pairing') && (
            <div className="flex flex-col items-center gap-4 py-6 text-center" role="status">
              <motion.span
                className="grid size-16 place-items-center rounded-full bg-gradient-to-br from-primary-soft to-ok-soft text-primary-ink ring-1 ring-primary/10"
                animate={{ scale: [1, 1.06, 1] }}
                transition={{
                  duration: 1.6,
                  repeat: Infinity,
                  ease: 'easeInOut',
                }}
              >
                {step.s === 'joining' ? <Wifi className="size-7" aria-hidden /> : <Watch className="size-7" aria-hidden />}
              </motion.span>
              <p className="text-lg font-semibold">{step.s === 'joining' ? t('ble.joining', { ssid: step.ssid }) : t('ble.pairing')}</p>
              {step.s === 'pairing' && step.code && <Pill tone="ok">{t('ble.pairingCode', { code: step.code })}</Pill>}
              <Spinner />
            </div>
          )}

          {step.s === 'done' && (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <motion.span
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 380, damping: 22 }}
              >
                <CheckCircle2 className="size-16 text-ok" aria-hidden />
              </motion.span>
              <h3 className="text-xl font-bold">{t('ble.doneTitle')}</h3>
              <p className="text-muted" role="status">
                {step.confirmed ? t('ble.done', { name: step.device.name }) : t('ble.doneUnconfirmed')}
              </p>
              <button type="button" onClick={() => onOpen(step.device)} className={btn('primary', 'mt-3 min-h-13 w-full text-lg')}>
                {t('ble.openWatch')}
              </button>
            </div>
          )}

          {step.s === 'failed' && (
            <>
              <FormError message={step.message} />
              <div className="mt-5 flex flex-wrap gap-3">
                <button type="button" onClick={onUseCode} className={btn('primary')}>
                  {t('ble.useCode')}
                </button>
                <button type="button" onClick={startOver} className={btn('secondary')}>
                  {t('ble.startOver')}
                </button>
              </div>
            </>
          )}
        </Card>
      </motion.div>
    </AnimatePresence>
  )
}

/** Four bars from RSSI (dBm). */
function SignalBars({ rssi }: { rssi: number }) {
  const level = rssi >= -55 ? 4 : rssi >= -67 ? 3 : rssi >= -78 ? 2 : 1
  return (
    <span className="flex h-4 items-end gap-0.5" aria-hidden>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={`w-1 rounded-sm ${i <= level ? 'bg-primary' : 'bg-line'}`} style={{ height: `${i * 25}%` }} />
      ))}
    </span>
  )
}
