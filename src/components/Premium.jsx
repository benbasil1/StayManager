import { useState } from 'react'
import { rupees, fmtDay } from '../lib/utils'
import Icon from './Icon'
import Paywall from './Paywall'

const planName = (d) => (d === 30 ? '1 month' : d === 90 ? '3 months' : d === 180 ? '6 months' : d === 365 ? '1 year' : `${d} days`)
const dayLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000))

const BENEFITS = [
  'Rooms, beds and tenants in one place',
  'Complaints and calls in your inbox',
  'AI Assistant for your PG',
  'Works on your phone, anywhere',
  'Your data stays safe and private',
]
const HOW = [
  { icon: 'phone', text: 'Tenants call your dedicated phone number' },
  { icon: 'bot', text: 'An AI voice agent answers and handles the call' },
  { icon: 'inbox', text: 'Every call shows up in your Inbox' },
]

// The Premium tab. Two separate purchases: the StayManager plan, and the optional AI Call Service add-on.
// Only what is still missing is offered; App removes the tab once both are active. Renewals live in Settings.
export default function Premium({ st, onDone }) {
  const plans = st.plans || []
  const addons = st.addon_plans || []
  const first = plans[0]
  const best = plans[plans.length - 1]
  const needsPremium = !st.premium_active
  const needsAddon = !st.addon?.active
  const [pick, setPick] = useState(needsPremium ? 'premium' : 'addon') // 'premium' | 'addon'
  // if one of them just got activated, show the one that is left
  const view = pick === 'premium' && !needsPremium ? 'addon' : pick === 'addon' && !needsAddon ? 'premium' : pick
  const [planSel, setPlanSel] = useState(best?.days)
  const [addonSel, setAddonSel] = useState((addons.find((a) => a.recommended) || addons[0])?.id)
  const [open, setOpen] = useState(null) // { kind, plan } while the payment popup is open

  const perMonth = (p) => Math.round((p.price / p.days) * 30)
  const saving = (p) => (first && p.days > first.days ? Math.round((1 - p.price / p.days / (first.price / first.days)) * 100) : 0)
  const plan = plans.find((p) => p.days === planSel) || best
  const addon = addons.find((a) => a.id === addonSel) || addons[0]
  const trial = st.trial_active ? `Free trial ends ${fmtDay(st.trial_ends_at)} (${dayLeft(st.trial_ends_at)} days left)` : 'Keep managing your PG without interruption'
  const show = (v) => { setPick(v); window.scrollTo({ top: 0 }) }
  const toSettings = () => { window.location.hash = '#/settings' }

  return (
    <div className="prem">
      {needsPremium && needsAddon && addons.length > 0 && (
        <div className="seg" role="tablist">
          <button role="tab" className={view === 'premium' ? 'active' : ''} onClick={() => show('premium')}>Premium</button>
          <button role="tab" className={view === 'addon' ? 'active' : ''} onClick={() => show('addon')}>AI Call add-on</button>
        </div>
      )}

      {view === 'premium' && !needsAddon && (
        <div className="notice">AI Call Service is active until {fmtDay(st.addon.active_until)}. To renew or change it, go to <button type="button" className="prem-inline" onClick={toSettings}>Settings</button>.</div>
      )}
      {view === 'addon' && !needsPremium && (
        <div className="notice">Your Premium plan is active until {fmtDay(st.premium_until)}. To renew or change it, go to <button type="button" className="prem-inline" onClick={toSettings}>Settings</button>.</div>
      )}

      {view === 'premium' && plan && (
        <>
          <section className="card prem-card">
            <div className="prem-head">
              <span className="prem-icon"><Icon name="crown" size={22} /></span>
              <div><h3>StayManager Premium</h3><p className="muted">{trial}</p></div>
            </div>
            <ul className="prem-list">{BENEFITS.map((b) => <li key={b}><Icon name="check" size={18} /> {b}</li>)}</ul>
          </section>

          <section className="card prem-card">
            <h3>Choose a plan</h3>
            <div className="prem-rows">
              {plans.map((p) => {
                const save = saving(p)
                const isBest = plans.length > 1 && p.days === best.days
                return (
                  <button key={p.days} type="button" className={'plan-row' + (p.days === plan.days ? ' active' : '')} onClick={() => setPlanSel(p.days)}>
                    {isBest && <span className="plan-tag">Best value</span>}
                    <span className="plan-radio" />
                    <span className="plan-main"><strong>{planName(p.days)}</strong><small>{rupees(perMonth(p))} / month</small></span>
                    <span className="plan-price"><strong>{rupees(p.price)}</strong>{save > 0 && <span className="plan-save">Save {save}%</span>}</span>
                  </button>
                )
              })}
            </div>
            <button className="btn primary block" onClick={() => setOpen({ kind: 'app', plan: plan.days })}>Continue · {rupees(plan.price)}</button>
            <p className="muted prem-note">Pay by UPI. One-time payment, no auto-renewal. Renewing early adds time on top.</p>
          </section>

          {needsAddon && addons.length > 0 && <button className="prem-switch" onClick={() => show('addon')}>Looking for the AI Call add-on?</button>}
        </>
      )}

      {view === 'addon' && addon && (
        <>
          <section className="card prem-card">
            <div className="prem-head">
              <span className="prem-icon"><Icon name="phone" size={22} /></span>
              <div><h3>AI Call Service</h3><p className="muted">Optional add-on, billed monthly and separate from Premium</p></div>
            </div>
            <ul className="prem-list">{HOW.map((h) => <li key={h.text}><Icon name={h.icon} size={20} /> {h.text}</li>)}</ul>
          </section>

          <section className="card prem-card">
            <h3>Choose a plan</h3>
            <div className="prem-rows">
              {addons.map((a) => (
                <button key={a.id} type="button" className={'plan-row' + (a.id === addon.id ? ' active' : '')} onClick={() => setAddonSel(a.id)}>
                  {a.recommended && <span className="plan-tag">Recommended</span>}
                  <span className="plan-radio" />
                  <span className="plan-main"><strong>{a.name}</strong><small>{a.minutes} call minutes / month</small></span>
                  <span className="plan-price"><strong>{rupees(a.price)}</strong><small>/ month</small></span>
                </button>
              ))}
            </div>
            <ul className="prem-list">
              <li><Icon name="check" size={18} /> AI voice agent for your PG</li>
              <li><Icon name="check" size={18} /> Dedicated phone number</li>
              <li><Icon name="check" size={18} /> Extra minutes {rupees(addon.extra_rate)} / min + GST</li>
              {addon.id === 'pro' && <li><Icon name="check" size={18} /> Priority support</li>}
            </ul>
            <button className="btn primary block" onClick={() => setOpen({ kind: 'addon', plan: addon.id })}>Continue · {rupees(addon.price)} / month</button>
            <p className="muted prem-note">Prices include 18% GST. Calls are billed on their actual length. The price covers the voice agent, the phone line and the AI model; there are no other charges.</p>
          </section>

          {needsPremium && <button className="prem-switch" onClick={() => show('premium')}>Back to Premium plans</button>}
        </>
      )}

      {open && <Paywall st={st} kind={open.kind} initialPlan={open.plan} onDone={onDone} onClose={() => setOpen(null)} />}
    </div>
  )
}
