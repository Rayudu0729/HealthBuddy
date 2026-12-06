import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { initNotifications, registerPush } from '../lib/notifications'

/** Native app only (no-op on the web): notification tap -> device page, FCM registration after sign-in. */
export function NativeNotifications() {
  const navigate = useNavigate()
  useEffect(() => {
    const cleanup = initNotifications((id) => navigate(`/devices/${encodeURIComponent(id)}`))
    void registerPush()
    return cleanup
  }, [navigate])
  return null
}
