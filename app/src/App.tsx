import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth'
import { CallProvider } from './call'
import { CallPanel } from './components/CallPanel'
import { Header } from './components/Header'
import { LiveProvider } from './live'
import DeviceList from './pages/DeviceList'
import DevicePage from './pages/DevicePage'
import Login from './pages/Login'

export default function App() {
  const { caregiver, loading } = useAuth()
  if (loading) return <p className="muted center">Loading…</p>
  if (!caregiver) return <Login />
  return (
    <LiveProvider>
      <CallProvider>
        <Header />
        <main className="container">
          <CallPanel />
          <Routes>
            <Route path="/" element={<DeviceList />} />
            <Route path="/devices/:deviceId" element={<DevicePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </CallProvider>
    </LiveProvider>
  )
}
