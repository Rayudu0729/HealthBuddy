/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend origin for the native (Capacitor) build, e.g. https://bindu.example.com. Unused on the web. */
  readonly VITE_API_BASE?: string
  /** 'true' only when android/app/google-services.json is in place: enables FCM push registration. */
  readonly VITE_PUSH_ENABLED?: string
  /** Google Maps key (Maps JavaScript API + Maps Static API); empty = plain "Map" links. Restrict it by referrer / app. */
  readonly VITE_GOOGLE_MAPS_API_KEY?: string
}
