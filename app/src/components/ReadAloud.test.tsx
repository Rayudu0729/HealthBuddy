import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '../i18n'
import { pickVoice, speak } from '../lib/speech'
import type { Device } from '../types'
import { Onboarding, ONBOARDED_KEY, replayOnboarding } from './Onboarding'
import { statusSpeech } from './ReadAloud'

const voice = (lang: string) => ({ lang, name: lang }) as SpeechSynthesisVoice

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('picks the phone voice for the app language (te-IN, then any te-*)', () => {
  const list = [voice('en-US'), voice('hi_IN'), voice('te-IN')]
  expect(pickVoice(list, 'te')?.lang).toBe('te-IN')
  expect(pickVoice(list, 'hi')?.lang).toBe('hi_IN')
  expect(pickVoice([voice('te-XX')], 'te')?.lang).toBe('te-XX')
  expect(pickVoice(list, 'kn')).toBeUndefined()
})

it('uses the phone voice when it has the language', async () => {
  const spoken: SpeechSynthesisUtterance[] = []
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => [voice('te-IN')],
    cancel: vi.fn(),
    speak: (u: SpeechSynthesisUtterance) => {
      spoken.push(u)
      u.onend?.({} as SpeechSynthesisEvent)
    },
  })
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    text: string
    lang = ''
    voice: SpeechSynthesisVoice | null = null
    rate = 1
    onend: ((e: SpeechSynthesisEvent) => void) | null = null
    onerror = null
    constructor(text: string) {
      this.text = text
    }
  })
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  expect(await speak('SOS అలర్ట్', 'te')).toBe('device')
  expect(spoken[0].text).toBe('SOS అలర్ట్')
  expect(spoken[0].lang).toBe('te-IN')
  expect(fetchMock).not.toHaveBeenCalled()
})

it('falls back to the server voice when the phone has no voice for the language', async () => {
  vi.stubGlobal('speechSynthesis', { getVoices: () => [voice('en-US')], cancel: vi.fn(), speak: vi.fn() })
  const fetchMock = vi.fn().mockResolvedValue(new Response(new Blob(['RIFF']), { headers: { 'Content-Type': 'audio/wav' } }))
  vi.stubGlobal('fetch', fetchMock)
  const play = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('Audio', class {
    play = play
    pause = vi.fn()
    onended = null
  })
  URL.createObjectURL = vi.fn(() => 'blob:x')
  expect(await speak('SOS अलर्ट', 'hi')).toBe('server')
  const [url, init] = fetchMock.mock.calls[0]
  expect(String(url)).toContain('/api/v1/speak')
  expect(JSON.parse(init.body)).toEqual({ text: 'SOS अलर्ट', lang: 'hi' })
  expect(play).toHaveBeenCalled()

  fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }))
  expect(await speak('x', 'hi')).toBe('failed')
})

it('reads the watch status as one sentence in the app language', async () => {
  const d = { id: 'w1', name: 'Amma', last_seen: new Date().toISOString(), battery: 82, worn: true, last_event: { type: 'SOS', at: new Date().toISOString() } } as Device
  expect(statusSpeech(i18n.t, d, Date.now())).toMatch(/^Amma: Online\. Worn\. Battery 82 percent\. Last event: SOS, .+\.$/)
  await i18n.changeLanguage('te')
  expect(statusSpeech(i18n.t, d, Date.now())).toContain('ధరించారు')
  await i18n.changeLanguage('en')
})

it('onboarding: 5 steps on first run, skippable, replayable', async () => {
  render(<Onboarding />)
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(screen.getByText('Step 1 of 5')).toBeInTheDocument()
  for (let i = 0; i < 4; i++) await userEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByText('Step 5 of 5')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Start' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(ONBOARDED_KEY)).toBe('1')

  replayOnboarding()
  expect(await screen.findByText('Step 1 of 5')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('onboarding language choice switches the app language', async () => {
  render(<Onboarding />)
  await userEvent.click(screen.getByRole('button', { name: 'తెలుగు' }))
  expect(await screen.findByText('Bindu కి స్వాగతం')).toBeInTheDocument()
  await i18n.changeLanguage('en')
})
