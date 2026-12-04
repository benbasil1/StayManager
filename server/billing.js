// StayManager subscription: 30-day free trial, then manual UPI payment + access code.
//
// Flow
//   1. Trial = 30 days from sign-up (existing accounts get 30 days from the day billing was switched on).
//   2. When trial / paid time runs out the server answers 402 PAYWALL to every data request, so the paywall cannot be
//      skipped by editing the app in the browser.
//   3. The owner pays by UPI, then submits the 12-digit UPI transaction ID (UTR) inside the app.
//   4. You (admin) check the money arrived in your UPI app, tap Approve, and the app shows a one-time code.
//      You send that code to the owner (WhatsApp / email). The code only works for THAT account, once.
//   5. The owner enters the code: premium_until moves forward by the plan length (renewals stack on top of remaining time).
//
// Cloudflare variables (Settings > Variables and Secrets):
//   UPI_ID           your UPI id that receives the money, e.g. yourname@okhdfcbank        (required)
//   UPI_NAME         name shown in GPay, default "StayManager"
//   ADMIN_EMAILS     your login email(s), comma separated. These accounts see the Admin screen and are never blocked.
//   ADMIN_WHATSAPP   your WhatsApp number with country code, e.g. 919876543210 (owners send the payment screenshot here)
//   PLANS_JSON       optional app plans, default {"30":699,"90":1899,"180":3499,"365":5999}  (days: price in rupees)
//
// Optional add-on: "AI Call Service" (voice agent for the PG's calls). Three monthly plans, prices below include 18% GST.
// Paid the same way (UPI + transaction id + code). Approving only records that it is paid: you set up the phone number
// and voice agent for that owner yourself.

import { HttpError } from './errors.js'

const TRIAL_DAYS = 30
const DAY = 86400000
// 1 month 699; longer plans get cheaper per month (3m ~9% off, 6m ~17% off, 1 year ~29% off)
const DEFAULT_PLANS = { 30: 699, 90: 1899, 180: 3499, 365: 5999 }
// `price` = what the owner pays, 18% GST included (1499 / 2499 / 2999). `base` = price before GST.
export const ADDON_PLANS = [
  { id: 'basic', name: 'Basic', base: 1270, price: 1499, minutes: 28, extra_rate: 20.25, note: 'For a single, low-volume property' },
  { id: 'intermediate', name: 'Intermediate', base: 2118, price: 2499, minutes: 75, extra_rate: 18, note: 'For growing call volumes' },
  { id: 'pro', name: 'Pro', base: 2542, price: 2999, minutes: 150, extra_rate: 15, note: 'Best value for busy properties', recommended: true },
]
const ADDON_DAYS = 30
const addonOf = (id) => ADDON_PLANS.find((p) => p.id === id)
const MAX_PENDING_PER_USER = 5
const MAX_WRONG_CODES = 10 // wrong code attempts per user per hour
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no 0/O/1/I/L

const bad = (m) => new HttpError(400, m)
const now = () => new Date()
const iso = (d) => new Date(d).toISOString()

// ───────────── tables (created automatically the first time they are needed) ─────────────
let ready = false
let billingStart = null
async function ensureTables(db) {
  if (ready) return
  await db.batch(
    [
      'CREATE TABLE IF NOT EXISTS subscriptions (user_id TEXT PRIMARY KEY, premium_until TEXT NOT NULL)',
      `CREATE TABLE IF NOT EXISTS payment_claims (
         id TEXT PRIMARY KEY,
         user_id TEXT NOT NULL,
         email TEXT NOT NULL,
         plan_days INTEGER NOT NULL,
         amount INTEGER NOT NULL,
         utr TEXT NOT NULL UNIQUE,
         status TEXT NOT NULL DEFAULT 'pending',
         code TEXT,
         created_at TEXT NOT NULL,
         kind TEXT NOT NULL DEFAULT 'app',
         addon_plan TEXT
       )`,
      `CREATE TABLE IF NOT EXISTS access_codes (
         code TEXT PRIMARY KEY,
         user_id TEXT NOT NULL,
         plan_days INTEGER NOT NULL,
         claim_id TEXT,
         created_at TEXT NOT NULL,
         redeemed_at TEXT,
         kind TEXT NOT NULL DEFAULT 'app',
         addon_plan TEXT
       )`,
      'CREATE TABLE IF NOT EXISTS addons (user_id TEXT PRIMARY KEY, plan TEXT NOT NULL, active_until TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS billing_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS redeem_fails (user_id TEXT NOT NULL, at TEXT NOT NULL)',
      'CREATE INDEX IF NOT EXISTS idx_redeem_fails ON redeem_fails(user_id, at)',
      'CREATE INDEX IF NOT EXISTS idx_claims_user ON payment_claims(user_id, status)',
      "INSERT OR IGNORE INTO billing_meta (k, v) VALUES ('started_at', strftime('%Y-%m-%dT%H:%M:%SZ','now'))",
    ].map((sql) => (typeof sql === 'string' ? { sql, args: [] } : sql)),
    'write'
  )
  // tables made by an earlier version of this file get the two new columns
  for (const sql of [
    "ALTER TABLE payment_claims ADD COLUMN kind TEXT NOT NULL DEFAULT 'app'",
    'ALTER TABLE payment_claims ADD COLUMN addon_plan TEXT',
    "ALTER TABLE access_codes ADD COLUMN kind TEXT NOT NULL DEFAULT 'app'",
    'ALTER TABLE access_codes ADD COLUMN addon_plan TEXT',
  ]) {
    try { await db.execute(sql) } catch (e) { if (!/duplicate column/i.test(String(e?.message || e))) throw e }
  }
  const r = await db.execute("SELECT v FROM billing_meta WHERE k = 'started_at'")
  billingStart = Date.parse(r.rows[0][0])
  ready = true
}

const rows = (r) => r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))
const all = async (db, sql, args = []) => rows(await db.execute({ sql, args }))
const one = async (db, sql, args = []) => (await all(db, sql, args))[0] || null

// ───────────── config helpers ─────────────
export function plansOf(env) {
  let p = DEFAULT_PLANS
  try {
    if (env.PLANS_JSON) {
      const parsed = JSON.parse(env.PLANS_JSON)
      const clean = {}
      for (const [d, price] of Object.entries(parsed)) {
        if (Number.isInteger(+d) && +d > 0 && +d <= 3660 && Number.isInteger(+price) && +price > 0) clean[+d] = +price
      }
      if (Object.keys(clean).length) p = clean
    }
  } catch { /* bad JSON: fall back to the defaults */ }
  return Object.entries(p).map(([days, price]) => ({ days: +days, price: +price })).sort((a, b) => a.days - b.days)
}
const adminList = (env) => String(env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
export const isAdmin = (env, user) => !!user?.email && adminList(env).includes(String(user.email).toLowerCase())

// ───────────── who has access ─────────────
function accessOf(row) {
  const t = now().getTime()
  const trialEnds = Math.max(Date.parse(row.created_at), billingStart) + TRIAL_DAYS * DAY
  const premium = row.premium_until ? Date.parse(row.premium_until) : 0
  return {
    trial_ends_at: iso(trialEnds),
    premium_until: row.premium_until || null,
    trial_active: trialEnds > t,
    premium_active: premium > t,
    active: trialEnds > t || premium > t,
  }
}
async function accessRow(db, userId) {
  return one(
    db,
    'SELECT u.created_at, s.premium_until FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = ?',
    [userId]
  )
}
export async function accessFor(db, user) {
  await ensureTables(db)
  const row = await accessRow(db, user.id)
  if (!row) throw new HttpError(401, 'This account no longer exists. Please sign in again.')
  return accessOf(row)
}

// Blocks every data request for an owner whose trial and subscription have both ended.
// Attenders (staff) follow their owner: they keep working while any owner they work for has access.
export async function requirePaid(db, env, user) {
  await ensureTables(db)
  if (isAdmin(env, user)) return
  const owns = await one(db, 'SELECT 1 AS ok FROM properties WHERE owner_id = ? LIMIT 1', [user.id])
  if (!owns && user.email) {
    const owners = await all(
      db,
      `SELECT DISTINCT u.created_at, s.premium_until
         FROM property_staff ps
         JOIN properties p ON p.id = ps.property_id
         JOIN users u ON u.id = p.owner_id
         LEFT JOIN subscriptions s ON s.user_id = u.id
        WHERE lower(ps.email) = ?`,
      [user.email]
    )
    if (owners.length) {
      if (owners.some((o) => accessOf(o).active)) return
      throw new HttpError(402, 'The PG owner’s subscription has ended. Please ask the owner to renew.', 'PAYWALL')
    }
  }
  const row = await accessRow(db, user.id)
  if (!row) return // role() reports the missing account with a proper 401
  if (!accessOf(row).active) throw new HttpError(402, 'Your free trial has ended. Please renew to continue.', 'PAYWALL')
}

// ───────────── codes ─────────────
function makeCode() {
  const out = []
  const buf = new Uint8Array(32)
  while (out.length < 10) {
    crypto.getRandomValues(buf)
    for (const b of buf) {
      if (b < 248 && out.length < 10) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]) // 248 = 31 * 8: no modulo bias
    }
  }
  return out.join('')
}
const prettyCode = (c) => `${c.slice(0, 5)}-${c.slice(5)}`
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

async function issueCode(db, { userId, planDays, claimId = null, kind = 'app', addonPlan = null }) {
  const code = makeCode()
  await db.execute({
    sql: 'INSERT INTO access_codes (code, user_id, plan_days, claim_id, created_at, kind, addon_plan) VALUES (?,?,?,?,?,?,?)',
    args: [code, userId, planDays, claimId, iso(now()), kind, addonPlan],
  })
  return code
}
// what the admin screen and messages call a purchase
const daysName = (d) => (d === 30 ? '1 month' : d === 90 ? '3 months' : d === 180 ? '6 months' : d === 365 ? '1 year' : `${d} days`)
const labelOf = (kind, planDays, addonPlan) => (kind === 'addon' ? `AI Call Service ${addonOf(addonPlan)?.name || ''}`.trim() : `StayManager ${daysName(planDays)}`)

// AI Call Service for the status screen: plan, validity and minutes used in the last 30 days
async function addonStatus(db, userId) {
  const a = await one(db, 'SELECT plan, active_until FROM addons WHERE user_id = ?', [userId])
  if (!a) return null
  const plan = addonOf(a.plan)
  const since = iso(now().getTime() - 30 * DAY)
  const u = await one(
    db,
    `SELECT COALESCE(SUM(c.duration_seconds), 0) AS secs FROM calls c JOIN properties p ON p.id = c.property_id
      WHERE p.owner_id = ? AND c.created_at >= ?`,
    [userId, since]
  )
  return {
    plan: a.plan,
    name: plan?.name || a.plan,
    active_until: a.active_until,
    active: Date.parse(a.active_until) > now().getTime(),
    minutes_included: plan?.minutes || 0,
    minutes_used: Math.ceil(Number(u.secs) / 60),
    extra_rate: plan?.extra_rate || 0,
  }
}

// ───────────── routes: /api/billing/... ─────────────
export async function billingRoute({ request, db, env, user, segments, body }) {
  await ensureTables(db)
  const method = request.method
  const [, a, b] = segments // ['billing', 'status'] | ['billing', 'admin', 'claims'] ...
  const plans = plansOf(env)
  const admin = isAdmin(env, user)

  // what the app needs to draw the banner / paywall
  if (a === 'status' && method === 'GET') {
    const row = await accessRow(db, user.id)
    if (!row) throw new HttpError(401, 'This account no longer exists. Please sign in again.')
    const acc = accessOf(row)
    const pending = await all(db, "SELECT utr, plan_days, amount, created_at, kind, addon_plan FROM payment_claims WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC", [user.id])
    const owns = await one(db, 'SELECT 1 AS ok FROM properties WHERE owner_id = ? LIMIT 1', [user.id])
    return {
      ...acc,
      active: admin ? true : acc.active,
      is_admin: admin,
      plans,
      addon_plans: ADDON_PLANS,
      addon: await addonStatus(db, user.id),
      upi_id: env.UPI_ID || '',
      upi_name: env.UPI_NAME || 'StayManager',
      whatsapp: String(env.ADMIN_WHATSAPP || '').replace(/\D/g, ''),
      pending,
      email: user.email,
      user_id: user.id,
      is_owner: !!owns,
    }
  }

  // owner says "I paid": saves the UPI transaction id so the admin can check it
  if (a === 'claim' && method === 'POST') {
    const kind = body?.kind === 'addon' ? 'addon' : 'app'
    const addon = kind === 'addon' ? addonOf(body?.addon_plan) : null
    const plan = kind === 'addon' ? (addon && { days: ADDON_DAYS, price: addon.price }) : plans.find((p) => p.days === Number(body?.plan_days))
    if (!plan) throw bad('Please choose a plan.')
    const utr = String(body?.utr || '').replace(/\s+/g, '')
    if (!/^\d{12}$/.test(utr)) throw bad('The UPI transaction ID (UTR) is 12 digits. You can find it in your GPay payment details.')
    const pending = Number((await one(db, "SELECT COUNT(*) AS n FROM payment_claims WHERE user_id = ? AND status = 'pending'", [user.id])).n)
    if (pending >= MAX_PENDING_PER_USER) throw bad('You already have several payments waiting for verification. Please wait for your code.')
    if (await one(db, 'SELECT 1 AS ok FROM payment_claims WHERE utr = ?', [utr])) throw bad('This transaction ID was already submitted.')
    try {
      await db.execute({
        sql: 'INSERT INTO payment_claims (id, user_id, email, plan_days, amount, utr, created_at, kind, addon_plan) VALUES (?,?,?,?,?,?,?,?,?)',
        args: [crypto.randomUUID(), user.id, user.email, plan.days, plan.price, utr, iso(now()), kind, addon ? addon.id : null],
      })
    } catch (e) {
      if (/UNIQUE/i.test(String(e?.message || e))) throw bad('This transaction ID was already submitted.')
      throw e
    }
    return { ok: true }
  }

  // owner types the code you sent
  if (a === 'redeem' && method === 'POST') {
    const code = normCode(body?.code)
    const hourAgo = iso(now().getTime() - 3600000)
    const fails = Number((await one(db, 'SELECT COUNT(*) AS n FROM redeem_fails WHERE user_id = ? AND at > ?', [user.id, hourAgo])).n)
    if (fails >= MAX_WRONG_CODES) throw new HttpError(429, 'Too many wrong codes. Please try again in an hour.')
    const wrong = async () => {
      await db.batch(
        [
          { sql: 'INSERT INTO redeem_fails (user_id, at) VALUES (?,?)', args: [user.id, iso(now())] },
          { sql: 'DELETE FROM redeem_fails WHERE at < ?', args: [iso(now().getTime() - 2 * 86400000)] },
        ],
        'write'
      )
      throw bad('This code is not valid, or it was already used.')
    }
    if (code.length !== 10) return wrong()
    const claimed = await db.execute({
      sql: 'UPDATE access_codes SET redeemed_at = ? WHERE code = ? AND user_id = ? AND redeemed_at IS NULL',
      args: [iso(now()), code, user.id],
    })
    if (claimed.rowsAffected !== 1) return wrong()
    const c = await one(db, 'SELECT plan_days, kind, addon_plan FROM access_codes WHERE code = ?', [code])
    try {
      if (c.kind === 'addon') {
        const curA = await one(db, 'SELECT active_until FROM addons WHERE user_id = ?', [user.id])
        const fromA = Math.max(now().getTime(), curA ? Date.parse(curA.active_until) : 0)
        const untilA = iso(fromA + c.plan_days * DAY)
        await db.execute({
          sql: 'INSERT INTO addons (user_id, plan, active_until) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, active_until = excluded.active_until',
          args: [user.id, c.addon_plan, untilA],
        })
        return { ok: true, kind: 'addon', active_until: untilA }
      }
      const cur = await one(db, 'SELECT premium_until FROM subscriptions WHERE user_id = ?', [user.id])
      const from = Math.max(now().getTime(), cur ? Date.parse(cur.premium_until) : 0) // renewing early never wastes paid days
      const until = iso(from + c.plan_days * DAY)
      await db.execute({
        sql: 'INSERT INTO subscriptions (user_id, premium_until) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET premium_until = excluded.premium_until',
        args: [user.id, until],
      })
      return { ok: true, premium_until: until }
    } catch (e) {
      // could not extend: give the code back so the owner can try again
      await db.execute({ sql: 'UPDATE access_codes SET redeemed_at = NULL WHERE code = ?', args: [code] })
      throw e
    }
  }

  // ───────────── admin only ─────────────
  if (a === 'admin') {
    if (!admin) throw new HttpError(403, 'Not allowed')

    if (b === 'claims' && method === 'GET') {
      const list = await all(
        db,
        `SELECT id, email, plan_days, amount, utr, status, code, created_at, kind, addon_plan FROM payment_claims
          ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 60`
      )
      return list.map((c) => ({ ...c, label: labelOf(c.kind, c.plan_days, c.addon_plan), code: c.code ? prettyCode(c.code) : null }))
    }

    if (b === 'approve' && method === 'POST') {
      const claim = await one(db, 'SELECT * FROM payment_claims WHERE id = ?', [String(body?.claim_id || '')])
      if (!claim) throw new HttpError(404, 'Payment not found')
      const out = (c) => ({ code: prettyCode(c), email: claim.email, plan_days: claim.plan_days, kind: claim.kind, label: labelOf(claim.kind, claim.plan_days, claim.addon_plan) })
      if (claim.status === 'approved') return out(claim.code)
      const code = await issueCode(db, { userId: claim.user_id, planDays: claim.plan_days, claimId: claim.id, kind: claim.kind, addonPlan: claim.addon_plan })
      await db.execute({ sql: "UPDATE payment_claims SET status = 'approved', code = ? WHERE id = ?", args: [code, claim.id] })
      return out(code)
    }

    if (b === 'reject' && method === 'POST') {
      await db.execute({ sql: "UPDATE payment_claims SET status = 'rejected' WHERE id = ? AND status = 'pending'", args: [String(body?.claim_id || '')] })
      return { ok: true }
    }

    // a code without a submitted claim (e.g. the owner sent the screenshot on WhatsApp instead)
    if (b === 'code' && method === 'POST') {
      const email = String(body?.email || '').trim().toLowerCase()
      const kind = body?.kind === 'addon' ? 'addon' : 'app'
      const addon = kind === 'addon' ? addonOf(body?.addon_plan) : null
      const planDays = kind === 'addon' ? ADDON_DAYS : Number(body?.plan_days)
      if (kind === 'addon' ? !addon : !plans.some((p) => p.days === planDays)) throw bad('Choose a plan.')
      const u = await one(db, 'SELECT id, email FROM users WHERE email = ?', [email])
      if (!u) throw new HttpError(404, 'No account with that email.')
      const code = await issueCode(db, { userId: u.id, planDays, kind, addonPlan: addon ? addon.id : null })
      return { code: prettyCode(code), email: u.email, plan_days: planDays, kind, label: labelOf(kind, planDays, addon?.id) }
    }
  }

  throw new HttpError(404, 'Not found')
}

// ───────────── used by "Delete my account" (server/handler.js) ─────────────
// Removes the owner's subscription, add-on and access codes. The payment records (amount + UPI transaction id) are
// kept for your accounts, but lose the email, so nothing in them names the person any more.
// (To delete them completely instead, change the last line to: DELETE FROM payment_claims WHERE user_id = ?)
export function billingEraseStatements(userId) {
  return [
    { table: 'access_codes', sql: 'DELETE FROM access_codes WHERE user_id = ?', args: [userId] },
    { table: 'subscriptions', sql: 'DELETE FROM subscriptions WHERE user_id = ?', args: [userId] },
    { table: 'addons', sql: 'DELETE FROM addons WHERE user_id = ?', args: [userId] },
    { table: 'redeem_fails', sql: 'DELETE FROM redeem_fails WHERE user_id = ?', args: [userId] },
    { table: 'payment_claims', sql: "UPDATE payment_claims SET email = 'deleted-account' WHERE user_id = ?", args: [userId] },
  ]
}
