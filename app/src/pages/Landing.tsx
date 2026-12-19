import { BatteryMedium, BellRing, Footprints, HeartPulse, MapPin, MapPinned, Mic, Phone, Route, ShieldCheck, Siren, Vibrate, Watch, type LucideIcon } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Logo } from '../components/brand/Logo'
import { PEOPLE, type PersonId } from '../components/brand/People'
import { LoginLanguage } from '../components/LoginLanguage'
import { btn, EASE_OUT } from '../components/ui'

/** Icons for landing.<person>.a / b / c. Only features that exist in the watch or the app. */
const HELP: Record<PersonId, [LucideIcon, LucideIcon, LucideIcon]> = {
  elder: [ShieldCheck, Siren, HeartPulse],
  blind: [Vibrate, Mic, Footprints],
  child: [MapPinned, Phone, MapPin],
  biker: [Siren, Route, BatteryMedium],
}

const STEPS = [
  { icon: Watch, key: 'how1' },
  { icon: Siren, key: 'how2' },
  { icon: BellRing, key: 'how3' },
] as const

/** Public home page: choose who will wear the watch and see what it does for them. */
export default function Landing() {
  const { t } = useTranslation()
  const [who, setWho] = useState<PersonId>('elder')

  return (
    <div className="pt-safe flex min-h-dvh flex-col">
      <header className="px-safe mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 lg:px-8 lg:py-5">
        <Logo variant="horizontal" size={40} title="Bindu" className="max-sm:h-8 max-sm:w-auto" />
        <div className="flex items-center gap-2">
          <LoginLanguage />
          <Link to="/login" className={btn('secondary', 'max-sm:px-4')}>
            {t('login.submit')}
          </Link>
        </div>
      </header>

      <main className="px-safe mx-auto flex w-full max-w-6xl flex-1 flex-col gap-14 pt-5 pb-12 lg:gap-20 lg:px-8 lg:pt-8">
        <section>
          <div className="lg:flex lg:items-end lg:justify-between lg:gap-12">
            <h1 className="text-display-lg lg:max-w-2xl">{t('landing.title')}</h1>
            <div className="mt-3 lg:mt-0 lg:max-w-sm">
              <p className="text-lg text-muted">{t('landing.intro')}</p>
              <Link to="/login#signup" className={btn('primary', 'mt-4 min-h-13 text-lg max-sm:w-full')}>
                {t('signup.title')}
              </Link>
            </div>
          </div>

          <h2 id="who" className="mt-9 text-lg font-bold">
            {t('landing.pick')}
          </h2>
          <div role="group" aria-labelledby="who" className="mt-3 flex h-80 gap-1.5 sm:h-96 sm:gap-3 lg:h-[27rem]">
            {PEOPLE.map(({ id, icon: I, photo, focus }) => {
              const on = id === who
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  aria-label={t(`landing.${id}.name`)}
                  onClick={() => setWho(id)}
                  className={`group relative min-w-0 basis-0 cursor-pointer overflow-hidden rounded-card transition-[flex-grow] duration-400 ease-out-soft ${on ? 'grow-[3.4] sm:grow-[2.4]' : 'grow'}`}
                >
                  <img src={photo} alt="" className="absolute inset-0 size-full object-cover" style={{ objectPosition: focus }} />
                  <span className={`absolute inset-0 bg-linear-to-t from-black/85 via-black/25 via-45% to-transparent transition-opacity ${on ? '' : 'opacity-90'}`} />
                  <span className={`absolute inset-x-0 bottom-0 flex items-center gap-2.5 p-2.5 text-left text-white sm:p-4 ${on ? 'max-sm:flex-col max-sm:items-start' : 'max-sm:justify-center'}`}>
                    <span className={`grid size-10 shrink-0 place-items-center rounded-full ${on ? 'bg-gold-300 text-teal-950' : 'bg-black/55 ring-1 ring-white/50'}`}>
                      <I className="size-5" aria-hidden />
                    </span>
                    <span className={`min-w-0 leading-tight font-semibold [overflow-wrap:anywhere] lg:text-lg ${on ? 'max-w-full max-sm:text-[0.9375rem] sm:flex-1' : 'max-sm:hidden'}`}>{t(`landing.${id}.name`)}</span>
                  </span>
                </button>
              )
            })}
          </div>

          <div aria-live="polite" className="mt-6">
            <motion.div key={who} initial={{ opacity: 0.3 }} animate={{ opacity: 1 }} transition={{ duration: 0.25, ease: EASE_OUT }}>
              <h3 className="text-display">{t(`landing.${who}.line`)}</h3>
              <ul className="mt-5 grid gap-4 sm:grid-cols-3 sm:gap-8">
                {(['a', 'b', 'c'] as const).map((k, i) => {
                  const I = HELP[who][i]
                  return (
                    <li key={k} className="flex gap-3.5 text-lg leading-snug sm:flex-col sm:gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-on-primary">
                        <I className="size-5" aria-hidden />
                      </span>
                      <span className="min-w-0 self-center sm:self-auto">{t(`landing.${who}.${k}`)}</span>
                    </li>
                  )
                })}
              </ul>
            </motion.div>
          </div>
          <p className="mt-7 text-muted">{t('landing.others')}</p>
        </section>

        <section className="rounded-card bg-teal-900 p-5 text-teal-50 sm:p-10">
          <h2 className="text-display break-words">{t('landing.howTitle')}</h2>
          <ol className="mt-7 grid gap-6 md:grid-cols-3 md:gap-8">
            {STEPS.map(({ icon: I, key }) => (
              <li key={key} className="flex gap-4 md:flex-col md:gap-3">
                <I className="size-8 shrink-0 text-gold-300" aria-hidden />
                <div className="min-w-0">
                  <h3 className="text-xl leading-snug font-bold">{t(`landing.${key}`)}</h3>
                  <p className="mt-1 text-teal-100">{t(`landing.${key}Text`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <footer className="border-t border-line pt-5 text-sm text-muted">
          <p className="max-w-3xl">{t('landing.note')}</p>
          <p className="mt-2">
            {t('app.disclaimer')} {t('landing.photos')}
          </p>
        </footer>
      </main>
    </div>
  )
}
