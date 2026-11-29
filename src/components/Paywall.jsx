import { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import * as api from '../lib/api'
import { rupees, fmtDateTime } from '../lib/utils'
import Icon from './Icon'

const planName = (d) => (d === 30 ? '1 month' : d === 90 ? '3 months' : d === 180 ? '6 months' : d === 365 ? '1 year' : `${d} days`)

// Opens GPay / PhonePe / Paytm on a phone with the amount already filled in.
export function upiLink({ upiId, name, amount, note }) {
  const q = new URLSearchParams({ pa: upiId, pn: name, am: Number(amount).toFixed(2), cu: 'INR', tn: note })
  return 'upi://pay?' + q.toString()
}

// kind 'app'   = the StayManager plan. blocked = trial/subscription ended (cannot be closed).
// kind 'addon' = optional AI Call Service (three monthly plans, prices include GST). Always closable.
export default function Paywall({ st, kind = 'app', blocked = false, auth, initialPlan, onDone, onClose }) {
  const addon = kind === 'addon'
  const options = useMemo(
    () =>
      addon
        ? (st.addon_plans || []).map((p) => ({ key: p.id, title: p.name, price: p.price, minutes: p.minutes, extra: p.extra_rate, base: p.base, recommended: p.recommended, note: p.note }))
        : (st.plans || []).map((p) => ({ key: p.days, title: planName(p.days), price: p.price, days: p.days })),
    [addon, st.addon_plans, st.plans]
  )
  const [sel, setSel] = useState(() => {
    const wanted = options.find((o) => o.key === initialPlan)
    if (wanted) return wanted.key
    // addon: the recommended plan; app: the longest plan (best price per month)
    return addon ? (options.find((o) => o.recommended) || options[0])?.key : options[options.length - 1]?.key
  })
  const plan = options.find((o) => o.key === sel) || options[0]
  const [utr, setUtr] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState({ kind: '', text: '' })
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [sent, setSent] = useState(false)

  const monthly = !addon && options[0] ? options[0].price / options[0].days : 0
  const saving = (o) => (monthly && o.days > options[0].days ? Math.round((1 - o.price / o.days / monthly) * 100) : 0)
  const what = addon ? `AI Call Service ${plan?.title}` : planName(plan?.days)

  const link = useMemo(
    () => (st.upi_id && plan ? upiLink({ upiId: st.upi_id, name: st.upi_name, amount: plan.price, note: addon ? `StayManager AI Calls ${plan.title}` : `StayManager ${planName(plan.days)}` }) : ''),
    [st.upi_id, st.upi_name, plan, addon]
  )
  useEffect(() => {
    let on = true
    if (!link) { setQr(''); return }
    QRCode.toDataURL(link, { width: 420, margin: 2 }).then((u) => on && setQr(u)).catch(() => on && setQr(''))
    return () => { on = false }
  }, [link])

  const tell = () => window.dispatchEvent(new Event('sm:billing')) // lets the banner / Settings card refresh

  const copyUpi = async () => {
    try { await navigator.clipboard.writeText(st.upi_id); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* ignore */ }
  }

  const submitUtr = async (e) => {
    e.preventDefault()
    setBusy('utr'); setMsg({ kind: '', text: '' })
    try {
      await api.submitPayment(sel, utr.replace(/\s+/g, ''), kind)
      setUtr(''); setSent(true)
      setMsg({ kind: 'ok', where: 'utr', text: 'Payment submitted. You will get your access code after we verify it (usually within a few hours).' })
      onDone?.(false); tell()
    } catch (err) { setMsg({ kind: 'err', where: 'utr', text: err.message }) }
    setBusy('')
  }

  const redeem = async (e) => {
    e.preventDefault()
    setBusy('code'); setMsg({ kind: '', text: '' })
    try {
      await api.redeemCode(code)
      setCode('')
      setMsg({ kind: 'ok', where: 'code', text: addon ? 'AI Call Service is paid for. We will contact you to set up your dedicated phone number.' : 'Premium is active. Thank you!' })
      onDone?.(true); tell()
    } catch (err) { setMsg({ kind: 'err', where: 'code', text: err.message }) }
    setBusy('')
  }

  const waText = `Hi, I paid ₹${plan?.price} for ${what} (StayManager).\nAccount: ${st.email}\nUPI transaction ID: ${utr || '(add here)'}`
  const waHref = st.whatsapp ? `https://wa.me/${st.whatsapp}?text=${encodeURIComponent(waText)}` : ''

  const trialDaysLeft = Math.max(0, Math.ceil((Date.parse(st.trial_ends_at) - Date.now()) / 86400000))
  const premiumLeft = st.premium_until ? Math.ceil((Date.parse(st.premium_until) - Date.now()) / 86400000) : 0
  const mine = (st.pending || []).filter((p) => (p.kind || 'app') === kind)
  const submitted = sent || mine.length > 0 // a payment for this purchase is already waiting for the admin
  const pendingName = (p) => (addon ? `AI Call ${(st.addon_plans || []).find((x) => x.id === p.addon_plan)?.name || ''}` : planName(p.plan_days))

  return (
    <div className="paywall-back" role="dialog" aria-modal="true" aria-label={addon ? 'AI Call Service' : 'Subscription'}>
      <div className="paywall">
        {!blocked && onClose && (
          <button className="icon-btn paywall-x" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        )}
        <h1>{addon ? 'AI Call Service' : blocked ? (st.premium_until ? 'Your subscription has ended' : 'Your free trial has ended') : 'Renew your subscription'}</h1>
        <p className="muted">
          {addon
            ? 'An AI voice agent answers and handles your PG’s calls on a dedicated phone number. Optional, billed monthly. Prices include 18% GST.'
            : blocked
              ? 'Your data is safe. Renew to carry on managing your PG.'
              : st.premium_active
                ? `Premium is active for ${premiumLeft} more day${premiumLeft === 1 ? '' : 's'}. Renewing now adds time on top, nothing is lost.`
                : `Your free trial has ${trialDaysLeft} day${trialDaysLeft === 1 ? '' : 's'} left. Renewing now adds time on top.`}
        </p>

        {msg.text && !msg.where && <div className={'notice ' + msg.kind}>{msg.text}</div>}

        {mine.length > 0 && (
          <div className="notice">
            <strong>Waiting for verification</strong>
            {mine.map((p) => (
              <div key={p.utr} className="muted">{rupees(p.amount)} · {pendingName(p)} · ID {p.utr} · {fmtDateTime(p.created_at)}</div>
            ))}
            <div className="muted">When you get your code, type it in step 3.</div>
          </div>
        )}

        <h2 className="pay-step"><span>1</span> Choose a plan</h2>
        <div className={'pay-plans' + (addon ? ' addon' : '')}>
          {options.map((o) => (
            <button key={o.key} type="button" className={'pay-plan' + (o.key === sel ? ' active' : '')} onClick={() => setSel(o.key)}>
              <strong>{o.title}</strong>
              <span>{rupees(o.price)}{addon ? <small> / month</small> : ''}</span>
              {addon && <small className="muted">{rupees(o.base)} + 18% GST</small>}
              {addon && <small>{o.minutes} call minutes</small>}
              {addon && <small className="muted">Extra: {rupees(o.extra)}/min + GST</small>}
              {addon && o.recommended && <em>Recommended</em>}
              {!addon && saving(o) > 0 && <em>Save {saving(o)}%</em>}
            </button>
          ))}
        </div>
        {addon && <p className="muted pay-hint">Calls are billed on their actual length. The price covers the voice agent, the phone line and the AI model; there are no other charges.</p>}

        <h2 className="pay-step"><span>2</span> Pay {plan ? rupees(plan.price) : ''} by UPI</h2>
        {!st.upi_id ? (
          <div className="notice err">Payments are not set up yet. Please contact support.</div>
        ) : (
          <>
            <a className="btn primary block" href={link}>Pay {rupees(plan.price)} with GPay / UPI app</a>
            <p className="muted pay-hint">On a phone this opens your UPI app with the amount filled in. On a computer, scan this QR with GPay:</p>
            {qr && <img className="pay-qr" src={qr} alt="UPI payment QR code" />}
            <button type="button" className="copy-chip" onClick={copyUpi}>
              <Icon name={copied ? 'check' : 'copy'} size={16} /> {copied ? 'Copied' : st.upi_id}
            </button>
          </>
        )}

        <form className="login-form pay-form" onSubmit={submitUtr}>
          <label>
            After paying: UPI transaction ID (12 digits)
            <input value={utr} onChange={(e) => setUtr(e.target.value.replace(/[^\d\s]/g, ''))} inputMode="numeric" maxLength={14} placeholder="e.g. 412345678901" disabled={submitted} required />
          </label>
          <p className="muted pay-hint">In GPay open the payment and look for “UPI transaction ID”.</p>
          <button className="btn primary block" disabled={submitted || busy === 'utr' || utr.replace(/\s/g, '').length !== 12}>
            {busy === 'utr' ? 'Submitting…' : submitted ? '✓ Submitted' : 'I have paid'}
          </button>
          {msg.text && msg.where === 'utr' && <div className={'notice ' + msg.kind}>{msg.text}</div>}
          {submitted && !(msg.text && msg.where === 'utr') && <div className="notice ok">Submitted. We will verify your payment and send your access code.</div>}
          {waHref && (sent || utr.replace(/\s/g, '').length === 12) && (
            <a className="btn ghost block" href={waHref} target="_blank" rel="noreferrer">Send screenshot on WhatsApp (faster)</a>
          )}
        </form>

        <h2 className="pay-step"><span>3</span> Enter your access code</h2>
        <form className="login-form pay-form" onSubmit={redeem}>
          <label>
            Access code
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" spellCheck="false" maxLength={14} placeholder="XXXXX-XXXXX" required />
          </label>
          <button className="btn primary block" disabled={busy === 'code' || code.replace(/[^A-Za-z0-9]/g, '').length < 10}>{busy === 'code' ? 'Checking…' : 'Activate'}</button>
          {msg.text && msg.where === 'code' && <div className={'notice ' + msg.kind}>{msg.text}</div>}
        </form>

        {blocked && auth && <button type="button" className="link" onClick={auth.signOut}>Sign out</button>}
      </div>
    </div>
  )
}
