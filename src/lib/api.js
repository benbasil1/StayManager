// All database reads/writes go through the StayManager API (Cloudflare Pages Functions -> Turso).
// Login is also stored in Turso (see supabase.js): every request carries the user's login token.
import { supabase } from './supabase'
import { ymd } from './utils'

// Website: leave VITE_API_BASE empty (same domain). Android/iOS app: set it to your site, e.g. https://staymanager.pages.dev
const BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '')

async function call(method, path, body) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  let res
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.')
  }
  let payload = null
  try { payload = await res.json() } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && token) await supabase.auth.signOut() // expired or invalid login: go back to the sign-in screen
    if (res.status === 402 && payload?.code === 'PAYWALL') window.dispatchEvent(new Event('sm:paywall')) // trial / subscription ended: show the paywall
    const err = new Error(payload?.error || `Request failed (${res.status})`)
    if (payload?.code) err.code = payload.code
    throw err
  }
  return payload
}

export const askAssistant = (question, context, history = []) => call('POST', '/assistant', { question, context, history })

export const loadProperties = () => call('GET', '/properties')

export async function loadPropertyData(propertyId) {
  const d = await call('GET', `/properties/${propertyId}/data`)
  return {
    ...d,
    rooms: d.rooms.map((r) => ({
      ...r,
      beds: [...(r.beds || [])].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    })),
  }
}

// tiny "did anything change?" check used by the background refresh
export const loadPulse = (propertyId) => call('GET', `/properties/${propertyId}/pulse`)

export const createProperty = (row) => call('POST', '/properties', row)
// deletes the PG and everything in it; `name` must match the PG's name (a safety check the server enforces too)
export const deleteProperty = (id, name) => call('POST', `/properties/${encodeURIComponent(id)}/delete`, { name })

export const insertRoom = (room) => call('POST', '/rooms', room) // room includes its beds
export const removeRoom = (id) => call('DELETE', `/rooms/${id}`)
export const setRoomPrice = (id, price) => call('PATCH', `/rooms/${id}`, { price })

export const insertBed = (bed) => call('POST', '/beds', bed)
export const setBedOccupied = (id, occupied) =>
  call('PATCH', `/beds/${id}`, { occupied, vacant_since: occupied ? null : ymd(new Date()) })
export const removeBed = (id) => call('DELETE', `/beds/${id}`)

export const insertTenant = (tenant) => call('POST', '/tenants', tenant)
export const patchTenant = (id, patch) => call('PATCH', `/tenants/${id}`, patch)

export const insertPayment = (payment) => call('POST', '/payments', payment)
export const patchPayment = (id, patch) => call('PATCH', `/payments/${id}`, patch)
export const removePayment = (id) => call('DELETE', `/payments/${id}`)

export const setComplaintStatus = (id, status) => call('PATCH', `/complaints/${id}`, { status })
export const setComplaintNotified = (id, status) => call('PATCH', `/complaints/${id}`, { notified_status: status })

export const loadSampleData = () => call('POST', '/seed')

// permanently deletes the signed-in owner's account and ALL their data (the password is only needed if the account has one)
export const deleteAccount = (email, password) => call('POST', '/account/delete', { email, password })

export const sendFeedback = ({ kind, message }) => call('POST', '/feedback', { kind, message })

// ----- files (ID photos, payment screenshots) stored in Turso -----
const fileId = (path) => path.replace(/^turso:/, '') // "turso:<id>.jpg" -> "<id>.jpg"

export async function uploadFile(tenantId, blob, name = 'file') {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  let res
  try {
    res = await fetch(`${BASE}/api/files?tenant_id=${encodeURIComponent(tenantId)}&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'content-type': blob.type || 'application/octet-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: blob,
    })
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.')
  }
  let payload = null
  try { payload = await res.json() } catch { /* empty body */ }
  if (!res.ok) throw new Error(payload?.error || `Upload failed (${res.status})`)
  return payload.path // saved on the tenant / payment
}

// Returns a temporary local link (blob:) that works in <img src> and window.open
export async function downloadFileUrl(path) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  let res
  try {
    res = await fetch(`${BASE}/api/files/${encodeURIComponent(fileId(path))}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.')
  }
  if (!res.ok) throw new Error(res.status === 404 ? 'This file was not found.' : `Could not open the file (${res.status})`)
  return URL.createObjectURL(await res.blob())
}

export const deleteFile = (path) => call('DELETE', `/files/${encodeURIComponent(fileId(path))}`)

// ----- roles & attenders (staff) -----
export const myRole = () => call('GET', '/role')
export const loadStaffData = () => call('GET', '/staff/load')
export const staffSetComplaintStatus = (id, status) => call('PATCH', `/staff/complaints/${id}`, { status })
export const staffSetComplaintNotified = (id, status) => call('PATCH', `/staff/complaints/${id}`, { notified_status: status })
export const loadStaff = (propertyId) => call('GET', `/staff?property_id=${encodeURIComponent(propertyId)}`)
export const addStaff = (row) => call('POST', '/staff', row)
export const removeStaff = (id) => call('DELETE', `/staff/${id}`)
export const resetStaffPassword = (id, password) => call('PATCH', `/staff/${id}`, { password })

export const setPropertyPhones = (propertyId, ownerPhone, attenderPhone) => call('PATCH', `/properties/${propertyId}`, { owner_phone: ownerPhone || '', attender_phone: attenderPhone || '' })
export const setPropertyWaLink = (propertyId, link) => call('PATCH', `/properties/${propertyId}`, { wa_group_link: link || '' })

// ----- complaint QR -----
export const getReportCode = (propertyId) => call('GET', `/properties/${propertyId}/qr`)
export const resetReportCode = (propertyId) => call('POST', `/properties/${propertyId}/qr`)

// public (no login): used by the page a tenant opens after scanning the QR
async function publicCall(method, path, body) {
  let res
  try {
    res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new Error('Could not reach the server. Check your internet connection.')
  }
  let payload = null
  try { payload = await res.json() } catch { /* empty body */ }
  if (!res.ok) throw new Error(payload?.error || `Request failed (${res.status})`)
  return payload
}
export const reportInfo = (code) => publicCall('GET', `/report/${encodeURIComponent(code)}`)
export const sendReport = (code, data) => publicCall('POST', `/report/${encodeURIComponent(code)}`, data)

// ----- subscription (30-day trial, then UPI payment + access code) -----
export const billingStatus = () => call('GET', '/billing/status')
// kind 'app' = the StayManager plan (plan = days), kind 'addon' = AI Call Service (plan = 'basic' | 'intermediate' | 'pro')
export const submitPayment = (plan, utr, kind = 'app') =>
  call('POST', '/billing/claim', kind === 'addon' ? { kind: 'addon', addon_plan: plan, utr } : { plan_days: plan, utr })
export const redeemCode = (code) => call('POST', '/billing/redeem', { code })
// admin only (the server checks ADMIN_EMAILS)
export const adminClaims = () => call('GET', '/billing/admin/claims')
export const adminApprove = (claim_id) => call('POST', '/billing/admin/approve', { claim_id })
export const adminReject = (claim_id) => call('POST', '/billing/admin/reject', { claim_id })
export const adminMakeCode = (email, plan, kind = 'app') =>
  call('POST', '/billing/admin/code', kind === 'addon' ? { email, kind: 'addon', addon_plan: plan } : { email, plan_days: plan })
