export interface PhoneFix {
  lat: number
  lon: number
  fix_age_s: number
}

/**
 * The phone's position for an SOS from the app, or null (denied, unavailable, or not ready within maxWaitMs).
 * The outer timer also covers an unanswered permission prompt, so location can never hold an SOS back.
 */
export function phoneFix(maxWaitMs = 4000): Promise<PhoneFix | null> {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined
  if (!geo) return Promise.resolve(null)
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), maxWaitMs)
    const done = (fix: PhoneFix | null) => {
      clearTimeout(timer)
      resolve(fix)
    }
    geo.getCurrentPosition(
      (p) => {
        const age = Math.round((Date.now() - p.timestamp) / 1000)
        done({ lat: p.coords.latitude, lon: p.coords.longitude, fix_age_s: Math.min(86400, Math.max(0, age)) })
      },
      () => done(null),
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: maxWaitMs },
    )
  })
}
