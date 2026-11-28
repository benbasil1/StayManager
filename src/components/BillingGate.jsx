import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import * as api from '../lib/api'
import { isSupabaseConfigured } from '../lib/supabase'
import Paywall from './Paywall'

const AdminBilling = lazy(() => import('./AdminBilling'))

const DAY = 86400000
const daysLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / DAY))

// Wraps the owner app. Shows the paywall when the 30-day trial / paid time has ended, a small "renew" pill when it is
// about to, and (for the admin account only) the Payments screen. The server also refuses data once time is up, so this
// screen is the friendly side of a check that cannot be skipped.
export default function BillingGate({ auth, children }) {
  const [st, setSt] = useState(null)
  const [blocked, setBlocked] = useState(false)
  const [renew, setRenew] = useState(false) // optional "renew early" popup
  const [hash, setHash] = useState(window.location.hash)
  const [waiting, setWaiting] = useState(0) // admin: payments waiting to be approved

  const refresh = useCallback(async () => {
    try {
      const s = await api.billingStatus()
      setSt(s)
      setBlocked(!s.active)
      if (s.is_admin) api.adminClaims().then((l) => setWaiting(l.filter((c) => c.status === 'pending').length)).catch(() => {})
      return s
    } catch {
      // could not reach the server: do not lock anyone out because of a bad connection (the server enforces access anyway)
      setSt((prev) => prev || { active: true, plans: [], pending: [] })
      return null
    }
  }, [])

  useEffect(() => { if (isSupabaseConfigured) refresh() }, [refresh])

  // re-check: when the server says "402 PAYWALL" mid-session, when the app comes back to the front, and every few minutes
  useEffect(() => {
    if (!isSupabaseConfigured) return
    const onPaywall = () => refresh()
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    const timer = setInterval(refresh, 5 * 60 * 1000)
    window.addEventListener('sm:paywall', onPaywall)
    window.addEventListener('sm:billing', onPaywall)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      window.removeEventListener('sm:paywall', onPaywall)
      window.removeEventListener('sm:billing', onPaywall)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  useEffect(() => {
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (!isSupabaseConfigured) return children // demo mode: no subscription
  if (!st) return <div className="center-screen">Loading…</div>

  const onDone = async (activated) => {
    const s = await refresh()
    if (activated && s?.active) { setRenew(false); setBlocked(false) }
  }

  if (blocked && !st.is_admin) return <Paywall st={st} blocked auth={auth} onDone={onDone} />

  const adminOpen = st.is_admin && hash === '#/admin'
  const closeAdmin = () => { window.location.hash = '#/dashboard' }

  // pill text: only when something is worth saying
  let pill = null
  if (st.is_admin) {
    pill = { text: waiting ? `Payments (${waiting})` : 'Payments', onClick: () => { window.location.hash = '#/admin' }, hot: waiting > 0 }
  } else if (st.premium_active) {
    const d = daysLeft(st.premium_until)
    if (d <= 7) pill = { text: `Renew · ${d} day${d === 1 ? '' : 's'} left`, onClick: () => setRenew(true), hot: d <= 3 }
  } else if (st.trial_active) {
    const d = daysLeft(st.trial_ends_at)
    if (d <= 7) pill = { text: `Free trial · ${d} day${d === 1 ? '' : 's'} left`, onClick: () => setRenew(true), hot: d <= 3 }
  }

  return (
    <>
      <div style={{ display: adminOpen ? 'none' : 'contents' }}>{children}</div>
      {adminOpen && (
        <div className="admin-wrap">
          <Suspense fallback={<div className="center-screen">Loading…</div>}>
            <AdminBilling st={st} onBack={closeAdmin} onChanged={refresh} />
          </Suspense>
        </div>
      )}
      {pill && !adminOpen && (
        <button className={'bill-pill' + (pill.hot ? ' hot' : '')} onClick={pill.onClick}>{pill.text}</button>
      )}
      {renew && <Paywall st={st} blocked={false} onDone={onDone} onClose={() => setRenew(false)} />}
    </>
  )
}
