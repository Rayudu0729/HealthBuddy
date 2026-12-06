import type { CapacitorConfig } from '@capacitor/cli'

// Native shell for the caregiver dashboard. The web build in dist/ is bundled into the app;
// the backend URL is baked in at build time with VITE_API_BASE (see README "Mobile app").
const config: CapacitorConfig = {
  appId: 'in.bindu.caregiver',
  appName: 'Bindu',
  webDir: 'dist',
  plugins: {
    // No PushNotifications.presentationOptions: in the foreground the SSE local notification already
    // shows the alert, so a displayed push would duplicate it.
    LocalNotifications: {
      presentationOptions: ['badge', 'sound', 'banner', 'list'],
    },
  },
}

export default config
