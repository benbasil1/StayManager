import { useCallback, useEffect, useState } from 'react'
import * as api from '../lib/api'
import { rupees, fmtDateTime } from '../lib/utils'
import Icon from './Icon'

const planName = (d) => (d === 30 ? '1 month' : d === 90 ? '3 months' : d === 180 ? '6 months' : d === 365 ? '1 year' : `${d} days`)

function CopyBtn({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="btn ghost sm"
      onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) } catch { /* ignore */ } }}
    >
      <Icon name={done ? 'check' : 'copy'} size={14} /> {done ? 'Copied' : label}
    </button>
  )
}

const messageFor = (code, label) =>
  `Your StayManager access code (${label}): ${code}\nOpen the app > Settings > Subscription, tap the matching button and enter this code under step 3. It works only on your account, once.`

// Shown only to accounts listed in ADMIN_EMAILS. Verify the money in your UPI app FIRST, then approve.
export default function AdminBilling({ st, onBack, onChanged }) {
  const [claims, setClaims] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [fresh, setFresh] = useState(null) // { code, email, plan_days } just generated
  const [email, setEmail] = useState('')
  const [plan, setPlan] = useState(String(st.plans?.[0]?.days || 30)) // '30' or 'addon:pro'

  const load = useCallback(async () => {
    try { setClaims(await api.adminClaims()); setErr('') } catch (e) { setErr(e.message) }
  }, [])
  useEffect(() => {
    load()
    // new payment requests show up without reopening this screen
    const timer = setInterval(load, 20000)
    const onVisible = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [load])

  const act = async (key, fn) => {
    setBusy(key); setErr('')
    try { await fn(); await load(); onChanged?.() } catch (e) { setErr(e.message) }
    setBusy('')
  }
  const approve = (c) => {
    if (!window.confirm(`Did ${rupees(c.amount)} arrive in your UPI app with transaction ID ${c.utr}?`)) return
    act(c.id, async () => setFresh(await api.adminApprove(c.id)))
  }
  const reject = (c) => window.confirm('Reject this payment?') && act(c.id, () => api.adminReject(c.id))
  const makeCode = (e) => {
    e.preventDefault()
    act('make', async () => {
      const addon = plan.startsWith('addon:')
      setFresh(await api.adminMakeCode(email.trim(), addon ? plan.slice(6) : Number(plan), addon ? 'addon' : 'app'))
      setEmail('')
    })
  }

  const pending = (claims || []).filter((c) => c.status === 'pending')
  const done = (claims || []).filter((c) => c.status !== 'pending')

  return (
    <div className="admin-pay">
      <div className="page-head">
        <h2>Payments</h2>
        <div className="admin-actions">
          <button className="btn ghost sm" onClick={load}><Icon name="refresh" size={14} /> Refresh</button>
          <button className="btn ghost sm" onClick={onBack}>Back to app</button>
        </div>
      </div>
      <p className="muted">Check the amount and transaction ID in your UPI app before approving. Approving creates a one-time code that works only for that owner’s account.</p>

      {err && <div className="notice err">{err}</div>}

      {fresh && (
        <div className="notice ok admin-fresh">
          <div>Code for <strong>{fresh.email}</strong> ({fresh.label})</div>
          <div className="admin-code">{fresh.code}</div>
          <div className="admin-actions">
            <CopyBtn text={fresh.code} label="Copy code" />
            <CopyBtn text={messageFor(fresh.code, fresh.label)} label="Copy message" />
            <a className="btn ghost sm" href={`mailto:${encodeURIComponent(fresh.email)}?subject=${encodeURIComponent('Your StayManager access code')}&body=${encodeURIComponent(messageFor(fresh.code, fresh.label))}`}>Email it</a>
            <button className="btn ghost sm" onClick={() => setFresh(null)}>Done</button>
          </div>
        </div>
      )}

      <h3 className="admin-h">Waiting for you ({pending.length})</h3>
      {!claims && <p className="muted">Loading…</p>}
      {claims && pending.length === 0 && <p className="muted">No payments waiting.</p>}
      {pending.map((c) => (
        <div key={c.id} className="card admin-row">
          <div>
            <strong>{c.email}</strong>
            <div className="muted">{rupees(c.amount)} · {c.label} · {fmtDateTime(c.created_at)}</div>
            <div className="admin-utr">UTR {c.utr}</div>
          </div>
          <div className="admin-actions">
            <button className="btn primary sm" disabled={busy === c.id} onClick={() => approve(c)}>Approve</button>
            <button className="btn danger-ghost sm" disabled={busy === c.id} onClick={() => reject(c)}>Reject</button>
          </div>
        </div>
      ))}

      <h3 className="admin-h">Create a code without a submitted payment</h3>
      <form className="card admin-make" onSubmit={makeCode}>
        <label>Owner’s login email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@example.com" required /></label>
        <label>Plan
          <select value={plan} onChange={(e) => setPlan(e.target.value)}>
            {(st.plans || []).map((p) => <option key={p.days} value={p.days}>StayManager {planName(p.days)} · {rupees(p.price)}</option>)}
            {(st.addon_plans || []).map((p) => <option key={p.id} value={'addon:' + p.id}>AI Call Service {p.name} · {rupees(p.price)}</option>)}
          </select>
        </label>
        <button className="btn primary block" disabled={busy === 'make'}>Generate code</button>
      </form>

      <h3 className="admin-h">History</h3>
      {done.length === 0 && claims && <p className="muted">Nothing yet.</p>}
      {done.map((c) => (
        <div key={c.id} className="card admin-row">
          <div>
            <strong>{c.email}</strong>
            <div className="muted">{rupees(c.amount)} · {c.label} · {c.status} · UTR {c.utr}</div>
            {c.code && <div className="admin-utr">{c.code}</div>}
          </div>
          {c.code && <CopyBtn text={messageFor(c.code, c.label)} label="Copy message" />}
        </div>
      ))}
    </div>
  )
}
