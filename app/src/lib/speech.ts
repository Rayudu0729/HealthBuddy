import { api } from './api'

/**
 * R5 read-aloud. Uses the phone's own voice (Web Speech API) when it has one for the language
 * (te-IN, hi-IN ...); otherwise plays the server's TTS for the same text. Returns which path spoke.
 */
export type SpeakResult = 'device' | 'server' | 'failed'

const BCP47: Record<string, string> = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN', mr: 'mr-IN', ta: 'ta-IN', kn: 'kn-IN' }

let current: HTMLAudioElement | null = null

/** Voices load asynchronously on some browsers; wait briefly for them. */
function voices(): Promise<SpeechSynthesisVoice[]> {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  if (!synth) return Promise.resolve([])
  const now = synth.getVoices()
  if (now.length) return Promise.resolve(now)
  return new Promise((resolve) => {
    const done = () => resolve(synth.getVoices())
    synth.addEventListener?.('voiceschanged', done, { once: true })
    setTimeout(done, 800)
  })
}

/** Best phone voice for a UI language: exact te-IN first, then any te-*. */
export function pickVoice(list: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const tag = (BCP47[lang] ?? lang).toLowerCase()
  const norm = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace('_', '-')
  return list.find((v) => norm(v) === tag) ?? list.find((v) => norm(v).split('-')[0] === lang)
}

export function stopSpeaking() {
  window.speechSynthesis?.cancel()
  current?.pause()
  current = null
}

export async function speak(text: string, lang: string): Promise<SpeakResult> {
  stopSpeaking()
  const voice = pickVoice(await voices(), lang)
  if (voice && typeof SpeechSynthesisUtterance !== 'undefined') {
    const ok = await new Promise<boolean>((resolve) => {
      const u = new SpeechSynthesisUtterance(text)
      u.voice = voice
      u.lang = voice.lang
      u.rate = 0.9 // a little slower for older listeners
      u.onend = () => resolve(true)
      u.onerror = (e) => resolve(e.error === 'interrupted' || e.error === 'canceled')
      window.speechSynthesis.speak(u)
    })
    if (ok) return 'device'
  }
  try {
    const blob = await api.speak(text, lang)
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    current = audio
    audio.onended = () => URL.revokeObjectURL(url)
    await audio.play()
    return 'server'
  } catch {
    return 'failed'
  }
}
