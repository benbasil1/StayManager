import { useCallback, useEffect, useState } from 'react'
import * as api from '../lib/api'
import { isSupabaseConfigured } from '../lib/supabase'
import { fmtDay, rupees } from '../lib/utils'
import Paywall from './Paywall'

const dayLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000))

// Settings > Subscription: the StayManager plan, plus the optional AI Call Service add-on.
export default function SubscriptionCard() {
  const [st, setSt] = useState(null)
  const [open, setOpen] = useState(null) // 'app' | 'addon'
  const load = useCallback(() => api.billingStatus().then(setSt).catch(() => {}), [])
  useEffect(() => {
    if (!isSupabaseConfigured) return
    load()
    window.addEventListener('sm:billing', load)
    return () => window.removeEventListener('sm:billing', load)
  }, [load])

  if (!isSupabaseConfigured || !st) return null
  const ad = st.addon
  const appLine = st.premium_active
    ? `Premium · valid until ${fmtDay(st.premium_until)} (${dayLeft(st.premium_until)} days left)`
    : st.trial_active
      ? `Free trial · ends ${fmtDay(st.trial_ends_at)} (${dayLeft(st.trial_ends_at)} days left)`
      : 'Ended. Renew to continue.'
  const used = ad ? Math.min(ad.minutes_used, ad.minutes_included) : 0
  const pct = ad && ad.minutes_included ? Math.round((used / ad.minutes_included) * 100) : 0
  const extra = ad ? Math.max(0, ad.minutes_used - ad.minutes_included) : 0
  const monthly = st.plans?.[0]

  return (
    <>
      <section className="card set-card">
        <h3>Subscription</h3>
        <div className="set-row">
          <div>
            <p className="muted">StayManager{monthly ? ` · ${rupees(monthly.price)} / month` : ''}</p>
            <strong>{st.is_admin ? 'Admin account (never expires)' : appLine}</strong>
          </div>
        </div>
        {!st.is_admin && <button className="btn ghost" onClick={() => setOpen('app')}>{st.premium_active ? 'Renew early' : 'Renew'}</button>}

        <div className="sub-split" />
        <div className="set-row">
          <div>
            <p className="muted">AI Call Service (optional)</p>
            {!ad && <strong>Not added</strong>}
            {ad && ad.active && <strong>{ad.name} · valid until {fmtDay(ad.active_until)}</strong>}
            {ad && !ad.active && <strong>{ad.name} · ended {fmtDay(ad.active_until)}</strong>}
          </div>
        </div>
        {!ad && <p className="muted">An AI voice agent answers your PG’s calls on a dedicated number. Plans from {rupees(st.addon_plans?.[0]?.price)} / month incl. GST.</p>}
        {ad && ad.active && (
          <div>
            <div className="sub-bar"><div style={{ width: pct + '%' }} className={pct >= 90 ? 'hot' : ''} /></div>
            <p className="muted">{ad.minutes_used} of {ad.minutes_included} call minutes used in the last 30 days{extra > 0 ? ` · ${extra} extra at ${rupees(ad.extra_rate)}/min + GST` : ''}</p>
          </div>
        )}
        <button className="btn ghost" onClick={() => setOpen('addon')}>{!ad ? 'See AI Call plans' : ad.active ? 'Renew or change plan' : 'Renew'}</button>
      </section>
      {open && <Paywall st={st} kind={open} onDone={load} onClose={() => setOpen(null)} />}
    </>
  )
}
