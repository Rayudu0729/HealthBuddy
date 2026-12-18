import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { PushNotifications } from '@capacitor/push-notifications'
import i18n from '../i18n'
import type { Alert } from '../types'
import { api } from './api'
import { isNative } from './platform'

/**
 * Native-only alert notifications (everything here is a no-op on the web build).
 * - Local: an SOS / FALL / MISSED_CALL alert arriving over SSE shows a notification with sound.
 * - Push (Android, FCM): registered after sign-in when the app was built with VITE_PUSH_ENABLED=true
 *   (needs android/app/google-services.json; without it FirebaseMessaging crashes the app).
 * Tapping either opens that device's page.
 */
export const NOTIFY_TYPES = new Set<Alert['type']>(['SOS', 'FALL', 'MISSED_CALL', 'ZONE_LEFT', 'ZONE_UNSAFE'])
/** Android notification channel (high importance, default sound); the backend's FCM pushes use it too. */
export const CHANNEL_ID = 'bindu_alerts'
const MAX_AGE_MS = 10 * 60_000
const pushBuildEnabled = import.meta.env.VITE_PUSH_ENABLED === 'true'

const notified = new Set<number>()
/** Backend has FCM and this phone is registered: background alerts arrive as pushes. */
let pushActive = false
let pushToken: string | null = null
let pushListeners = false

/** New, open, recent SOS / FALL / MISSED_CALL alert that wasn't shown yet. */
export function shouldNotify(a: Alert, seen: Set<number> = notified, now = Date.now()): boolean {
  if (!NOTIFY_TYPES.has(a.type) || a.state !== 'open' || seen.has(a.id)) return false
  return now - new Date(a.created_at).getTime() <= MAX_AGE_MS
}

/** Notification text in the current UI language. */
export function alertText(a: Alert, deviceName = a.device_id): { title: string; body: string } {
  const t = (k: string) => i18n.t(k, { name: deviceName, zone: a.zone ?? '' })
  if (a.type === 'MISSED_CALL') return { title: t('notify.missedTitle'), body: t('notify.missedBody') }
  if (a.type === 'ZONE_LEFT') return { title: t('notify.zoneLeftTitle'), body: t('notify.zoneLeftBody') }
  if (a.type === 'ZONE_UNSAFE') return { title: t('notify.zoneUnsafeTitle'), body: t('notify.zoneUnsafeBody') }
  if (a.type === 'FALL') return { title: t('notify.fallTitle'), body: t('notify.fallBody') }
  return { title: t('notify.sosTitle'), body: t('notify.sosBody') }
}

export function notifyAlert(a: Alert, deviceName?: string) {
  if (!isNative || !shouldNotify(a)) return
  notified.add(a.id)
  if (notified.size > 500) notified.delete(notified.values().next().value!)
  // With FCM active the push already covers the background; don't show the same alert twice.
  if (pushActive && document.visibilityState === 'hidden') return
  const { title, body } = alertText(a, deviceName)
  LocalNotifications.schedule({
    notifications: [{ id: a.id, title, body, channelId: CHANNEL_ID, sound: 'default', extra: { device_id: a.device_id } }],
  }).catch((e) => console.warn('[notify] schedule failed', e))
}

/** Channel + tap handlers. Call once after sign-in; returns a cleanup function. */
export function initNotifications(openDevice: (deviceId: string) => void): () => void {
  if (!isNative) return () => {}
  const open = (id: unknown) => {
    if (typeof id === 'string' && id) openDevice(id)
  }
  if (Capacitor.getPlatform() === 'android') {
    LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: i18n.t('notify.channelName'),
      description: i18n.t('notify.channelDesc'),
      importance: 5,
      visibility: 1,
      vibration: true,
    }).catch((e) => console.warn('[notify] channel', e))
    if (pushBuildEnabled) {
      // Same channel for FCM (the backend sets android.notification.channelId = CHANNEL_ID).
      PushNotifications.createChannel({
        id: CHANNEL_ID,
        name: i18n.t('notify.channelName'),
        description: i18n.t('notify.channelDesc'),
        importance: 5,
        visibility: 1,
        vibration: true,
        sound: 'default',
      }).catch((e) => console.warn('[push] channel', e))
    }
  }
  // Ask for notification permission up front (Android 13+ POST_NOTIFICATIONS, iOS authorization).
  LocalNotifications.requestPermissions().catch(() => {})
  const handles = [
    LocalNotifications.addListener('localNotificationActionPerformed', (e) => open(e.notification.extra?.device_id)),
    PushNotifications.addListener('pushNotificationActionPerformed', (e) => open(e.notification.data?.device_id)),
  ]
  return () => handles.forEach((h) => void h.then((x) => x.remove()))
}

/**
 * Registers this phone for FCM and sends the token to POST /push/register.
 * Android only for now: on iOS the plugin returns an APNs token, which firebase-admin can't use
 * without the Firebase iOS SDK (see app/README).
 */
export async function registerPush(): Promise<void> {
  if (!isNative || !pushBuildEnabled || Capacitor.getPlatform() !== 'android') return
  try {
    let perm = await PushNotifications.checkPermissions()
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await PushNotifications.requestPermissions()
    if (perm.receive !== 'granted') return
    if (!pushListeners) {
      pushListeners = true
      await PushNotifications.addListener('registration', (t) => {
        pushToken = t.value
        api
          .pushRegister(t.value, 'android')
          .then((r) => (pushActive = r.push_enabled))
          .catch((e) => console.warn('[push] register with backend failed', e))
      })
      await PushNotifications.addListener('registrationError', (e) => console.warn('[push] registration error', e.error))
    }
    await PushNotifications.register()
  } catch (e) {
    console.warn('[push] setup failed', e)
  }
}

/** Removes this phone's token from the backend (before sign-out) so it stops getting pushes. */
export async function unregisterPush(): Promise<void> {
  if (!isNative || !pushToken) return
  const token = pushToken
  pushToken = null
  pushActive = false
  await api.pushUnregister(token).catch(() => {})
  await PushNotifications.unregister().catch(() => {})
}
