import { Check, ChevronRight, Info, Languages, LogOut, Plus, RotateCcw, UserRound, Volume2, Watch } from 'lucide-react'
import { useState } from 'react'
import { LayoutGroup, motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth'
import { ConnectionIndicator } from '../components/ConnectionIndicator'
import { devicePath } from '../components/Nav'
import { Integrations } from '../components/Integrations'
import { replayOnboarding } from '../components/Onboarding'
import { AUTO_READ_KEY, autoReadOn } from '../components/ReadAloud'
import { btn, Card, CardTitle, PageTitle, SPRING } from '../components/ui'
import i18n, { currentLanguage, NATIVE_NAME, UI_LANGUAGES, type UiLanguage } from '../i18n'
import { useLive } from '../live'

/** App UI language: native radio inputs (keyboard + screen reader friendly), each name in its own script. */
function AppLanguage() {
  const { t } = useTranslation()
  const current = currentLanguage()
  return (
    <fieldset>
      <legend className="sr-only">{t('settings.language')}</legend>
      <p className="mb-3 text-muted">{t('settings.languageHelp')}</p>
      <LayoutGroup id="lang">
        <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:grid-cols-3">
          {UI_LANGUAGES.map((l: UiLanguage) => {
            const checked = l === current
            return (
              <label
                key={l}
                className={`relative isolate flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 transition-transform duration-150 active:scale-[0.98] has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary ${
                  checked ? 'border-primary/50 text-primary-ink' : 'border-line hover:bg-sunken/70'
                }`}
              >
                {checked && (
                  <motion.span layoutId="lang-indicator" transition={SPRING} className="absolute inset-0 -z-10 rounded-xl bg-primary-soft" aria-hidden="true" />
                )}
                <input
                  type="radio"
                  name="app-language"
                  value={l}
                  checked={checked}
                  onChange={() => void i18n.changeLanguage(l)}
                  className="sr-only"
                />
                <span className="min-w-0 flex-1">
                  <span lang={l} className="block text-lg leading-snug font-semibold">
                    {NATIVE_NAME[l]}
                  </span>
                  {l !== 'en' && <span className="block text-sm text-muted">{t(`lang.${l}`)}</span>}
                </span>
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-full border-2 transition-transform duration-200 ${
                    checked ? 'scale-100 border-primary bg-primary text-on-primary' : 'scale-90 border-line'
                  }`}
                  aria-hidden="true"
                >
                  {checked && <Check className="size-4" strokeWidth={3} />}
                </span>
              </label>
            )
          })}
        </div>
      </LayoutGroup>
    </fieldset>
  )
}

/** R5: read new SOS/fall alerts aloud (on by default) and replay the first-run guide. */
function VoiceAndHelp() {
  const { t } = useTranslation()
  const [on, setOn] = useState(autoReadOn)
  const toggle = (v: boolean) => {
    localStorage.setItem(AUTO_READ_KEY, v ? 'on' : 'off')
    setOn(v)
  }
  return (
    <Card>
      <CardTitle icon={Volume2}>{t('speak.settingsTitle')}</CardTitle>
      <label className="flex min-h-12 cursor-pointer items-center gap-3">
        <input type="checkbox" className="size-6 accent-primary" checked={on} onChange={(e) => toggle(e.target.checked)} />
        <span className="text-lg">{t('speak.autoRead')}</span>
      </label>
      <p className="text-muted">{t('speak.autoReadHelp')}</p>
      <button type="button" className={btn('secondary', 'mt-3')} onClick={replayOnboarding}>
        <RotateCcw className="size-5" aria-hidden />
        {t('onboarding.replay')}
      </button>
    </Card>
  )
}

/** Account, app language, live connection and per-watch settings links (phone "Settings" tab). */
export default function SettingsPage() {
  const { t } = useTranslation()
  const { caregiver, logout } = useAuth()
  const { devices } = useLive()
  return (
    <section className="flex max-w-3xl flex-col gap-4 sm:gap-5">
      <PageTitle>{t('settings.title')}</PageTitle>
      <Card>
        <CardTitle icon={Languages}>{t('settings.language')}</CardTitle>
        <AppLanguage />
      </Card>
      <VoiceAndHelp />
      <Card>
        <CardTitle icon={UserRound}>{t('settings.account')}</CardTitle>
        <p className="text-lg font-semibold">{caregiver?.name}</p>
        <p className="break-all text-muted">{caregiver?.email}</p>
        <p className="text-muted tabular-nums">{caregiver?.phone || t('settings.noPhone')}</p>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <span className="flex flex-wrap items-center gap-2">
            {t('settings.liveUpdates')} <ConnectionIndicator />
          </span>
          <button className={btn('secondary')} onClick={() => void logout()}>
            <LogOut className="size-5" aria-hidden />
            {t('common.logout')}
          </button>
        </div>
      </Card>
      <Card>
        <CardTitle icon={Watch}>{t('settings.watches')}</CardTitle>
        <p className="mb-2 text-muted">{t('settings.watchesHelp')}</p>
        <ul className="divide-y divide-line">
          {devices.map((d) => (
            <li key={d.id}>
              <Link to={devicePath(d.id)} className="group flex min-h-12 items-center justify-between gap-3 py-2 font-semibold">
                <span className="truncate">{d.name || d.id}</span>
                <ChevronRight className="size-5 text-muted transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        {caregiver?.role !== 'wearer' && (
          <Link to="/watches/add" className={btn('secondary', 'mt-3')}>
            <Plus className="size-5" aria-hidden />
            {t('pair.add')}
          </Link>
        )}
      </Card>
      {caregiver?.role !== 'wearer' && <Integrations devices={devices} />}
      <Card>
        <CardTitle icon={Info}>{t('settings.about')}</CardTitle>
        <p className="text-muted">{t('settings.aboutText')}</p>
      </Card>
    </section>
  )
}
