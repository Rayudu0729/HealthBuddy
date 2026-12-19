import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './auth'
import { CallProvider } from './call'
import { CallPanel } from './components/CallPanel'
import { Header } from './components/Header'
import { NativeNotifications } from './components/NativeNotifications'
import { Onboarding } from './components/Onboarding'
import { AutoReadAlerts } from './components/ReadAloud'
import { Sidebar, TabBar } from './components/Nav'
import { AppSplash } from './components/brand/Loader'
import { Stagger } from './components/ui'
import { LiveProvider } from './live'
import AddWatchPage from './pages/AddWatchPage'
import AdminPage from './pages/AdminPage'
import AlertsPage from './pages/AlertsPage'
import DeviceList from './pages/DeviceList'
import DevicePage from './pages/DevicePage'
import InvitePage from './pages/InvitePage'
import Landing from './pages/Landing'
import Login from './pages/Login'
import SettingsPage from './pages/SettingsPage'

/** Fixed ambient background: two slow glows + faint grain (pure CSS, see styles.css). */
function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      <div className="grain" />
    </div>
  )
}

function Shell() {
  const location = useLocation()
  const { caregiver } = useAuth()
  return (
    <LiveProvider>
      <CallProvider>
        <div className="flex min-h-dvh">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <Header />
            {/* bottom padding clears the phone tab bar (4rem + safe area) */}
            <main className="px-safe relative mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] sm:gap-5 lg:px-8 lg:pt-6 lg:pb-10">
              <CallPanel />
              {/* Keyed by route: each page's cards stagger in (the page transition). Alerts are not part of it. */}
              <Stagger key={location.pathname} className="flex flex-col">
                <Routes location={location}>
                  <Route path="/" element={<DeviceList />} />
                  <Route path="/alerts" element={<AlertsPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/devices/:deviceId" element={<DevicePage />} />
                  {caregiver?.role !== 'wearer' && <Route path="/watches/add" element={<AddWatchPage />} />}
                  {/* an invite link opened while signed out shows Login first; the URL is kept, so it lands here after sign-in */}
                  <Route path="/invite" element={<InvitePage />} />
                  <Route path="/reset-password" element={<Navigate to="/" replace />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Stagger>
            </main>
          </div>
        </div>
        <TabBar />
        <NativeNotifications />
        <AutoReadAlerts />
        <Onboarding />
      </CallProvider>
    </LiveProvider>
  )
}

/** Signed out: the public home page on "/", sign-in on every other address (invite and reset links keep their URL). */
function SignedOut() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="*" element={<Login />} />
    </Routes>
  )
}

/**
 * `ready`: the UI language has loaded (see main.tsx). The splash covers only real start-up work
 * (language + /me); there is no minimum time. Nothing that can raise an alert is mounted until then,
 * and the splash never takes pointer events while it fades out over the app.
 */
export default function App({ ready = true }: { ready?: boolean }) {
  const { caregiver, loading } = useAuth()
  const booting = !ready || loading
  return (
    <>
      <Backdrop />
      {/* admins get the audit log only: no watch, health or location data */}
      {!booting && (caregiver ? caregiver.role === 'admin' ? <AdminPage /> : <Shell /> : <SignedOut />)}
      <AppSplash show={booting} />
    </>
  )
}
