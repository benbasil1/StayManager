import { useState } from 'react'
import { rupees, fmtDay } from '../lib/utils'
import Icon from './Icon'
import Paywall from './Paywall'

const planName = (d) => (d === 30 ? '1 month' : d === 90 ? '3 months' : d === 365 ? '1 year' : `${d} days`)
const dayLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000))

const WHY = [
  { icon: 'bed', text: 'Rooms, beds and tenants in one place' },
  { icon: 'inbox', text: 'Complaints and calls in your inbox' },
  { icon: 'bot', text: 'AI Assistant for your PG' },
  { icon: 'phone', text: 'Works on your phone, anywhere' },
  { icon: 'lock', text: 'Your data stays safe and private' },
]
const PERKS = ['Unlimited rooms and tenants', 'Complaints, calls and inbox alerts', 'AI Assistant', 'Pay by UPI, no card needed', 'Renew early, nothing is lost']
const TONES = ['mint', 'green', 'yellow'] // plan name / button colours, like Spotify\'s plan cards

// The Premium tab. Only mounted while the owner is not on a paid plan; App removes the tab once Premium is active.
export default function Premium({ st, onDone }) {
  const [open, setOpen] = useState(null) // null = closed, otherwise the plan (days) to start with
  const plans = st.plans || []
  const first = plans[0]
  const perMonth = (p) => Math.round((p.price / p.days) * 30)
  const saving = (p) => (first && p.days > first.days ? Math.round((1 - p.price / p.days / (first.price / first.days)) * 100) : 0)
  const trial = st.trial_active ? `Your free trial ends ${fmtDay(st.trial_ends_at)} (${dayLeft(st.trial_ends_at)} days left).` : ''

  return (
    <div className="prem">
      <section className="prem-hero">
        <div className="prem-tiles" aria-hidden="true">
          <span className="t1"><Icon name="bed" size={34} /></span>
          <span className="t2"><Icon name="inbox" size={34} /></span>
          <span className="t3"><Icon name="bot" size={34} /></span>
          <span className="t4"><Icon name="phone" size={34} /></span>
        </div>
        <div className="prem-brand"><span className="prem-logo"><Icon name="crown" size={18} /></span> Premium</div>
        <h1>Manage your PG without limits.{first ? ` Go Premium from ${rupees(first.price)}.` : ''}</h1>
      </section>

      {first && <button className="prem-cta white" onClick={() => setOpen(first.days)}>Get Premium from {rupees(first.price)}</button>}
      <p className="prem-fine">{trial} Pay by UPI. Renewing early adds time on top, nothing is lost. See all plans below.</p>

      <section className="prem-why">
        <h2>Why join Premium?</h2>
        <ul>{WHY.map((w) => <li key={w.text}><Icon name={w.icon} size={26} /> {w.text}</li>)}</ul>
      </section>

      <h2 className="prem-h">Available plans</h2>
      {plans.map((p, i) => {
        const tone = TONES[i % TONES.length]
        const save = saving(p)
        return (
          <section key={p.days} className={'prem-plan ' + tone}>
            <span className="prem-badge">{save > 0 ? `Save ${save}%` : 'Flexible'}</span>
            <div className="prem-brand sm"><span className="prem-logo"><Icon name="crown" size={14} /></span> Premium</div>
            <h3>{planName(p.days)}</h3>
            <p className="prem-price">{rupees(p.price)} for {planName(p.days)}</p>
            {p.days !== 30 && <p className="prem-sub">about {rupees(perMonth(p))}/month</p>}
            <hr />
            <ul>{PERKS.map((x) => <li key={x}>{x}</li>)}</ul>
            <button className={'prem-cta ' + tone} onClick={() => setOpen(p.days)}>Get {planName(p.days)} for {rupees(p.price)}</button>
            <p className="prem-fine">{rupees(p.price)} for {planName(p.days)}. Pay once, no auto-renewal.</p>
          </section>
        )
      })}

      {open && <Paywall st={st} initialPlan={open} onDone={onDone} onClose={() => setOpen(null)} />}
    </div>
  )
}
