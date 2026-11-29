import { useState } from 'react'
import { rupees, fmtDay } from '../lib/utils'
import Icon from './Icon'
import Paywall from './Paywall'

const planName = (d) => (d === 30 ? '1 month' : d === 90 ? '3 months' : d === 180 ? '6 months' : d === 365 ? '1 year' : `${d} days`)
const dayLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000))

const WHY = [
  { icon: 'bed', text: 'Rooms, beds and tenants in one place' },
  { icon: 'inbox', text: 'Complaints and calls in your inbox' },
  { icon: 'bot', text: 'AI Assistant for your PG' },
  { icon: 'phone', text: 'Works on your phone, anywhere' },
  { icon: 'lock', text: 'Your data stays safe and private' },
]
const PERKS = ['Unlimited rooms and tenants', 'Complaints, calls and inbox alerts', 'AI Assistant', 'Pay by UPI, no card needed', 'Renew early, nothing is lost']
const ADDON_TONE = { basic: 'mint', intermediate: 'green', pro: 'yellow' }
const TONES = ['mint', 'green', 'pink'] // plan name / button colours; the best-value plan is always yellow

// The Premium tab. Only mounted while the owner is not on a paid plan; App removes the tab once Premium is active.
export default function Premium({ st, onDone }) {
  const [view, setView] = useState('premium') // 'premium' (the app plans) | 'addon' (optional AI Call Service)
  const [open, setOpen] = useState(null) // null = closed, otherwise { kind: 'app' | 'addon', plan } to start with
  const plans = st.plans || []
  const first = plans[0]
  const best = plans[plans.length - 1]
  const addons = st.addon_plans || []
  const perMonth = (p) => Math.round((p.price / p.days) * 30)
  const saving = (p) => (first && p.days > first.days ? Math.round((1 - p.price / p.days / (first.price / first.days)) * 100) : 0)
  const saved = (p) => (first ? Math.round((first.price / first.days) * p.days - p.price) : 0) // rupees saved vs paying monthly
  const recAddon = addons.find((a) => a.recommended) || addons[addons.length - 1]
  const show = (v) => { setView(v); window.scrollTo({ top: 0 }) }
  const trial = st.trial_active ? `Your free trial ends ${fmtDay(st.trial_ends_at)} (${dayLeft(st.trial_ends_at)} days left).` : ''

  return (
    <div className="prem">
      <div className="prem-seg" role="tablist" aria-label="Choose what to buy">
        <button role="tab" aria-selected={view === 'premium'} className={view === 'premium' ? 'on' : ''} onClick={() => show('premium')}>Premium plans</button>
        {addons.length > 0 && <button role="tab" aria-selected={view === 'addon'} className={view === 'addon' ? 'on' : ''} onClick={() => show('addon')}>AI Call add-on</button>}
      </div>

      {view === 'premium' && (
        <>
        <section className="prem-hero">
          <div className="prem-tiles" aria-hidden="true">
            <span className="t1"><Icon name="bed" size={34} /></span>
            <span className="t2"><Icon name="inbox" size={34} /></span>
            <span className="t3"><Icon name="bot" size={34} /></span>
            <span className="t4"><Icon name="phone" size={34} /></span>
          </div>
          <div className="prem-brand"><span className="prem-logo"><Icon name="crown" size={18} /></span> Premium</div>
          <h1>Manage your PG without limits.{best ? ` Go Premium from just ${rupees(perMonth(best))}/month.` : ''}</h1>
        </section>

        {best && <button className="prem-cta white" onClick={() => setOpen({ kind: 'app', plan: best.days })}>Get {planName(best.days)} for {rupees(best.price)}</button>}
        <p className="prem-fine">{trial} Pay by UPI. Renewing early adds time on top, nothing is lost. See all plans below.</p>

        <section className="prem-why">
          <h2>Why join Premium?</h2>
          <ul>{WHY.map((w) => <li key={w.text}><Icon name={w.icon} size={26} /> {w.text}</li>)}</ul>
        </section>

        <h2 className="prem-h">Available plans</h2>
        {plans.map((p, i) => {
          const save = saving(p)
          const isBest = best && p.days === best.days && plans.length > 1
          const tone = isBest ? 'yellow' : TONES[i % TONES.length]
          return (
            <section key={p.days} className={'prem-plan ' + tone + (isBest ? ' best' : '')}>
              <span className="prem-badge">{isBest ? `Best value · Save ${save}%` : save > 0 ? `Save ${save}%` : 'Flexible'}</span>
              <div className="prem-brand sm"><span className="prem-logo"><Icon name="crown" size={14} /></span> Premium</div>
              <h3>{planName(p.days)}</h3>
              <p className="prem-price">{rupees(p.price)} for {planName(p.days)}</p>
              {p.days !== 30 && <p className="prem-sub">only {rupees(perMonth(p))}/month{saved(p) > 0 ? ` · you save ${rupees(saved(p))}` : ''}</p>}
              <hr />
              <ul>{PERKS.map((x) => <li key={x}>{x}</li>)}</ul>
              <button className={'prem-cta ' + tone} onClick={() => setOpen({ kind: 'app', plan: p.days })}>Get {planName(p.days)} for {rupees(p.price)}</button>
              <p className="prem-fine">{rupees(p.price)} for {planName(p.days)}. Pay once, no auto-renewal.{isBest ? ' Our most popular plan.' : ''}</p>
            </section>
          )
        })}

          <section className="prem-link" onClick={() => show('addon')}>
            <span className="prem-logo"><Icon name="phone" size={16} /></span>
            <div><strong>Want an AI to answer your PG’s calls?</strong><p>Optional add-on, bought separately.</p></div>
            <Icon name="chevron" size={20} />
          </section>
        </>
      )}

      {view === 'addon' && addons.length > 0 && (
        <>
          <section className="prem-hero addon">
            <div className="prem-tiles" aria-hidden="true">
              <span className="t1"><Icon name="phone" size={34} /></span>
              <span className="t2"><Icon name="bot" size={34} /></span>
              <span className="t3"><Icon name="inbox" size={34} /></span>
              <span className="t4"><Icon name="check" size={34} /></span>
            </div>
            <div className="prem-brand"><span className="prem-logo"><Icon name="phone" size={18} /></span> AI Call Service</div>
            <h1>Let an AI answer your PG’s calls. Add-on from {rupees(addons[0].price)}/month.</h1>
          </section>

          {recAddon && <button className="prem-cta white" onClick={() => setOpen({ kind: 'addon', plan: recAddon.id })}>Get {recAddon.name} for {rupees(recAddon.price)}</button>}
          <p className="prem-fine">Optional add-on, billed monthly and separate from your Premium subscription. Prices include 18% GST.</p>

          <section className="prem-why">
            <h2>How it works</h2>
            <ul>
              <li><Icon name="phone" size={26} /> Tenants call your dedicated phone number</li>
              <li><Icon name="bot" size={26} /> The AI voice agent answers and handles the call</li>
              <li><Icon name="inbox" size={26} /> Calls show up in your Inbox</li>
            </ul>
          </section>

          <h2 className="prem-h">Choose a call plan</h2>
          {addons.map((a) => (
            <section key={a.id} className={'prem-plan ' + (ADDON_TONE[a.id] || 'mint')}>
              <span className="prem-badge">{a.recommended ? 'Recommended' : a.note}</span>
              <div className="prem-brand sm"><span className="prem-logo"><Icon name="phone" size={14} /></span> AI Call Service</div>
              <h3>{a.name}</h3>
              <p className="prem-price">{rupees(a.price)} / month</p>
              <p className="prem-sub">{rupees(a.base)} + 18% GST</p>
              <hr />
              <ul>
                <li>{a.minutes} call minutes / month</li>
                <li>Extra minutes {rupees(a.extra_rate)}/min + GST</li>
                <li>AI voice agent for your PG</li>
                <li>Dedicated phone number</li>
                <li>{a.id === 'basic' ? 'Standard extra-minute rate' : a.id === 'intermediate' ? 'Reduced extra-minute rate' : 'Lowest extra-minute rate'}</li>
                {a.id === 'pro' && <li>Priority support</li>}
              </ul>
              <button className={'prem-cta ' + (ADDON_TONE[a.id] || 'mint')} onClick={() => setOpen({ kind: 'addon', plan: a.id })}>Get {a.name} for {rupees(a.price)}</button>
              <p className="prem-fine">Calls are billed on their actual length. The price covers the voice agent, the phone line and the AI model; there are no other charges.</p>
            </section>
          ))}
        </>
      )}

      {open && <Paywall st={st} kind={open.kind} initialPlan={open.plan} onDone={onDone} onClose={() => setOpen(null)} />}
    </div>
  )
}
