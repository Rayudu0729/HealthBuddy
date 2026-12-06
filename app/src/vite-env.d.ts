/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend origin for the native (Capacitor) build, e.g. https://bindu.example.com. Unused on the web. */
  readonly VITE_API_BASE?: string
  /** 'true' only when android/app/google-services.json is in place: enables FCM push registration. */
  readonly VITE_PUSH_ENABLED?: string
}
