import { useState } from 'react'
import { rupees, fmtDay } from '../lib/utils'
import Icon from './Icon'
import Paywall from './Paywall'

const planName = (d) => (d === 30 ? '1 month' : d === 90 ? '3 months' : d === 365 ? '1 year' : `${d} days`)
const dayLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000))

// The Premium tab. Only mounted while the owner is not on a paid plan; App removes the tab once Premium is active.
export default function Premium({ st, onDone }) {
  const [open, setOpen] = useState(false)
  const plans = st.plans || []
  const first = plans[0]
  const monthly = first ? first.price / first.days : 0
  const saving = (p) => (monthly && p.days > first.days ? Math.round((1 - p.price / p.days / monthly) * 100) : 0)

  return (
    <section className="card premium-page">
      <span className="premium-crown"><Icon name="crown" size={28} /></span>
      <h2>StayManager Premium</h2>
      <p className="muted">
        {st.trial_active
          ? `Your free trial ends ${fmtDay(st.trial_ends_at)} (${dayLeft(st.trial_ends_at)} days left). Go Premium to keep managing your PG without interruption.`
          : 'Go Premium to keep managing your PG.'}
      </p>

      <ul className="premium-perks">
        <li><Icon name="check" size={18} /> No interruption when your free trial ends</li>
        <li><Icon name="check" size={18} /> All your rooms, tenants, complaints and calls stay available</li>
        <li><Icon name="check" size={18} /> Renewing early adds time on top, nothing is lost</li>
      </ul>

      {plans.length > 0 && (
        <div className="pay-plans">
          {plans.map((p) => (
            <button key={p.days} type="button" className="pay-plan" onClick={() => setOpen(true)}>
              <strong>{planName(p.days)}</strong>
              <span>{rupees(p.price)}</span>
              {saving(p) > 0 && <em>Save {saving(p)}%</em>}
            </button>
          ))}
        </div>
      )}

      <button className="btn primary block" onClick={() => setOpen(true)}>Get Premium</button>
      {open && <Paywall st={st} onDone={onDone} onClose={() => setOpen(false)} />}
    </section>
  )
}
