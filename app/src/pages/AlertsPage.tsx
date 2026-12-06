import { BellOff } from 'lucide-react'
import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useCall } from '../call'
import { AlertBanner, AlertStack, isCritical } from '../components/AlertBanner'
import { devicePath } from '../components/Nav'
import { CardsSkeleton } from '../components/brand/Loader'
import { EmptyState, ErrorNote, PageTitle } from '../components/ui'
import { useLive } from '../live'

/** Open alerts across all watches (phone "Alerts" tab / sidebar). Emergencies first. */
export default function AlertsPage() {
  const { t } = useTranslation()
  const { devices, alerts, loaded, error, refresh, upsertAlert } = useLive()
  const call = useCall()
  const navigate = useNavigate()
  const callBusy = call.status !== 'idle' && call.status !== 'ended'
  const nameOf = (id: string) => devices.find((d) => d.id === id)?.name || id
  const open = alerts
    .filter((a) => a.state === 'open')
    .sort((a, b) => Number(isCritical(b)) - Number(isCritical(a)) || (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))

  return (
    <section className="relative flex flex-col gap-4 sm:gap-5">
      <PageTitle subtitle={t('alerts.subtitle')}>{t('alerts.title')}</PageTitle>
      {error && <ErrorNote message={error} onRetry={() => void refresh()} />}
      {!loaded && !error && <CardsSkeleton count={2} heading={false} />}
      <AlertStack items={open}>
        {(a) => (
          <AlertBanner
            alert={a}
            deviceName={nameOf(a.device_id)}
            onAcknowledged={upsertAlert}
            callBusy={callBusy}
            onCall={
              isCritical(a)
                ? () => {
                    void call.start(a.device_id)
                    navigate(devicePath(a.device_id))
                  }
                : undefined
            }
          />
        )}
      </AlertStack>
      {loaded && open.length === 0 && (
        <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25, delay: 0.15 }}>
          <EmptyState icon={BellOff} tone="ok" title={t('alerts.emptyTitle')}>
            {t('alerts.emptyText')}
          </EmptyState>
        </motion.div>
      )}
    </section>
  )
}
