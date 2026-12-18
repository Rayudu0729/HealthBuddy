import { Activity, ChevronLeft, ChevronRight, Languages, Settings, Siren, Volume2, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n, { currentLanguage, NATIVE_NAME, UI_LANGUAGES } from '../i18n'
import { btn } from './ui'

/** R5 first-run onboarding: 5 short steps, shown once per browser/phone, replayable from Settings. */
export const ONBOARDED_KEY = 'bindu.onboarded'
const REPLAY_EVENT = 'bindu:onboarding'

export function replayOnboarding() {
  window.dispatchEvent(new Event(REPLAY_EVENT))
}

const STEPS: { key: string; icon: LucideIcon }[] = [
  { key: 'welcome', icon: Languages },
  { key: 'alerts', icon: Siren },
  { key: 'status', icon: Activity },
  { key: 'voice', icon: Volume2 },
  { key: 'settings', icon: Settings },
]

export function Onboarding() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(() => localStorage.getItem(ONBOARDED_KEY) !== '1')
  const [step, setStep] = useState(0)
  const title = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const replay = () => {
      setStep(0)
      setOpen(true)
    }
    window.addEventListener(REPLAY_EVENT, replay)
    return () => window.removeEventListener(REPLAY_EVENT, replay)
  }, [])
  useEffect(() => {
    if (open) title.current?.focus()
  }, [open, step])

  if (!open) return null
  const finish = () => {
    localStorage.setItem(ONBOARDED_KEY, '1')
    setOpen(false)
  }
  const { key, icon: Icon } = STEPS[step]
  const last = step === STEPS.length - 1
  const lang = currentLanguage()

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/50 p-3 sm:place-items-center" onKeyDown={(e) => e.key === 'Escape' && finish()}>
      <div role="dialog" aria-modal="true" aria-labelledby="onb-title" aria-describedby="onb-body" className="w-full max-w-md rounded-card bg-surface p-5 text-ink shadow-xl sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary-ink">
            <Icon className="size-6" aria-hidden />
          </span>
          <span className="text-sm font-semibold text-muted">{t('onboarding.step', { n: step + 1, total: STEPS.length })}</span>
        </div>
        <h2 id="onb-title" ref={title} tabIndex={-1} className="mt-4 font-display text-2xl leading-tight font-semibold outline-none">
          {t(`onboarding.${key}.title`)}
        </h2>
        <p id="onb-body" className="mt-2 text-lg leading-relaxed">
          {t(`onboarding.${key}.body`)}
        </p>

        {key === 'welcome' && (
          <fieldset className="mt-4">
            <legend className="mb-2 font-semibold">{t('settings.language')}</legend>
            <div className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-3">
              {UI_LANGUAGES.map((l) => (
                <button
                  key={l}
                  type="button"
                  lang={l}
                  aria-pressed={l === lang}
                  onClick={() => void i18n.changeLanguage(l)}
                  className={`min-h-12 rounded-xl border px-3 text-lg font-semibold ${l === lang ? 'border-primary bg-primary-soft text-primary-ink' : 'border-line hover:bg-sunken'}`}
                >
                  {NATIVE_NAME[l]}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        <div className="mt-5 flex justify-center gap-2" aria-hidden="true">
          {STEPS.map((s, i) => (
            <span key={s.key} className={`h-2 rounded-full transition-all ${i === step ? 'w-6 bg-primary' : 'w-2 bg-line'}`} />
          ))}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          {step === 0 ? (
            <button type="button" className={btn('secondary', 'min-h-12')} onClick={finish}>
              {t('onboarding.skip')}
            </button>
          ) : (
            <button type="button" className={btn('secondary', 'min-h-12')} onClick={() => setStep(step - 1)}>
              <ChevronLeft className="size-5" aria-hidden />
              {t('onboarding.back')}
            </button>
          )}
          <button type="button" className={btn('primary', 'min-h-12')} onClick={() => (last ? finish() : setStep(step + 1))}>
            {last ? t('onboarding.done') : t('onboarding.next')}
            {!last && <ChevronRight className="size-5" aria-hidden />}
          </button>
        </div>
      </div>
    </div>
  )
}
