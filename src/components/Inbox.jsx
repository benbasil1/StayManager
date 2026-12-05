import { useEffect, useRef, useState } from 'react'
import { useData } from '../lib/store'
import TenantDrawer from './TenantDrawer'
import Icon from './Icon'
import { fmtDate, fmtDateTime, fmtDuration, intentLabel, kindLabel, waLink } from '../lib/utils'

// Owner view: the owner only needs to know whether a complaint is resolved or not.
// The attender (StaffApp.jsx) is the only one who changes a complaint's status.
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'not_resolved', label: 'Not resolved' },
  { key: 'resolved', label: 'Resolved' },
]

// The Dashboard may open the Inbox with an old filter name (open / in_progress). Map them to the new chips.
const startFilter = (f) => (f === 'resolved' ? 'resolved' : !f || f === 'all' ? 'all' : 'not_resolved')

// Resolved complaints are removed automatically this many days after they were resolved (the server does the deleting)
const KEEP_DAYS = 7
const DAY_MS = 86400000
// Days left before a resolved complaint disappears (null if we do not know when it was resolved)
function daysLeft(c) {
  if (c.status !== 'resolved' || !c.resolved_at) return null
  const left = KEEP_DAYS * DAY_MS - (Date.now() - new Date(c.resolved_at).getTime())
  return Math.max(0, Math.ceil(left / DAY_MS))
}
const goneLabel = (d) => (d <= 1 ? 'Disappears within a day' : `Disappears in ${d} days`)

const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10)

// Find the tenant a complaint belongs to: by caller phone first, then by name (+ room number in the message).
function findTenantRow(c, tenantRows) {
  const phone = last10(c.caller_phone)
  if (phone.length === 10) {
    const hit = tenantRows.find((r) => last10(r.tenant.phone) === phone || last10(r.tenant.whatsapp) === phone)
    if (hit) return hit
  }
  const name = String(c.tenant_name || '').trim().toLowerCase()
  if (!name) return null
  const byName = tenantRows.filter((r) => r.tenant.name.trim().toLowerCase() === name)
  if (byName.length <= 1) return byName[0] || null
  const roomNo = (String(c.message || '').match(/\(Room\s+([^)]+)\)/i) || [])[1]
  return (roomNo && byName.find((r) => String(r.room.room_no).toLowerCase() === roomNo.trim().toLowerCase())) || null
}

const pillStyle = { padding: '9px 16px', fontSize: '0.875rem' }

// Read-only badges (no buttons, so the owner cannot change anything here)
const badgeBase = { display: 'inline-block', padding: '5px 12px', borderRadius: 999, fontSize: '0.8125rem', fontWeight: 600 }
const resolvedBadge = { ...badgeBase, background: 'rgba(61, 139, 94, 0.22)', color: '#7fd3a0' }
const pendingBadge = { ...badgeBase, background: 'rgba(214, 158, 46, 0.22)', color: '#f0c36a' }
const infoBadge = { ...badgeBase, background: 'rgba(255, 255, 255, 0.08)', color: 'inherit', fontWeight: 500 }

// Summary bar at the top of the list, and a notification bar when the attender resolves a complaint
const barStyle = { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '12px 16px', margin: '4px 0 14px', borderRadius: 14, background: 'rgba(255, 255, 255, 0.05)', fontSize: '0.9375rem' }
const keepBarStyle = { padding: '12px 16px', margin: '4px 0 14px', borderRadius: 14, background: 'rgba(214, 158, 46, 0.16)', color: '#f0c36a', fontSize: '0.9375rem' }
const noticeStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, width: '100%', padding: '12px 16px', margin: '4px 0 14px', borderRadius: 14, border: 0, textAlign: 'left', cursor: 'pointer', background: 'rgba(61, 139, 94, 0.22)', color: '#7fd3a0', fontSize: '0.9375rem', fontWeight: 600, fontFamily: 'inherit' }

// Call / WhatsApp buttons so the owner can reach the tenant straight from a complaint.
function ContactButtons({ phone, whatsapp, onDetails }) {
  if (!phone && !onDetails) return <p className="meta">No phone number saved for this complaint, so Call and WhatsApp are not available.</p>
  return (
    <div className="status-row">
      {phone && <a className="act wa" style={pillStyle} href={`tel:${phone}`}><Icon name="phone" size={16} /> Call</a>}
      {phone && <a className="act" style={pillStyle} href={waLink(whatsapp || phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
      {onDetails && <button type="button" className="act" style={pillStyle} onClick={onDetails}>Tenant details</button>}
    </div>
  )
}

function Complaints({ initialFilter }) {
  const { complaints, tenantRows } = useData()
  const [filter, setFilter] = useState(startFilter(initialFilter))
  const [openTenantId, setOpenTenantId] = useState(null)
  const openRow = openTenantId && tenantRows.find((r) => r.tenant.id === openTenantId)
  const resolvedCount = complaints.filter((c) => c.status === 'resolved').length
  const pendingCount = complaints.length - resolvedCount
  const expiringSoon = complaints.filter((c) => { const d = daysLeft(c); return d !== null && d <= 1 }).length

  // Notification bar: shows when a complaint changes to Resolved while the owner has the Inbox open
  const [notice, setNotice] = useState('')
  const prevStatus = useRef(null)
  useEffect(() => {
    const now = {}
    complaints.forEach((c) => { now[c.id] = c.status })
    if (prevStatus.current) {
      const done = complaints.filter((c) => c.status === 'resolved' && prevStatus.current[c.id] && prevStatus.current[c.id] !== 'resolved')
      if (done.length === 1) setNotice(`${done[0].tenant_name}'s complaint was marked Resolved.`)
      else if (done.length > 1) setNotice(`${done.length} complaints were marked Resolved.`)
    }
    prevStatus.current = now
  }, [complaints])
  useEffect(() => {
    if (!notice) return undefined
    const t = setTimeout(() => setNotice(''), 8000)
    return () => clearTimeout(t)
  }, [notice])

  const list = complaints.filter(
    (c) => filter === 'all' || (filter === 'resolved' ? c.status === 'resolved' : c.status !== 'resolved')
  )

  return (
    <>
      {notice && (
        <button type="button" style={noticeStyle} onClick={() => setNotice('')}>
          <span>✓ {notice}</span>
          <span style={{ fontWeight: 400, opacity: 0.8 }}>Dismiss</span>
        </button>
      )}
      <div style={barStyle} role="status">
        <span style={pendingBadge}>{pendingCount} not resolved</span>
        <span style={resolvedBadge}>{resolvedCount} resolved</span>
      </div>
      {resolvedCount > 0 && (
        <div style={keepBarStyle} role="note">
          Resolved complaints are removed automatically {KEEP_DAYS} days after they are resolved.
          {expiringSoon > 0 && <strong> {expiringSoon} will disappear within a day.</strong>}
        </div>
      )}
      <div className="chips">
        {FILTERS.map((f) => (
          <button key={f.key} className={'chip' + (filter === f.key ? ' active' : '')} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="list">
        {list.length === 0 && <div className="empty">Nothing here. Complaints appear when tenants scan your QR code (Settings) or your voice agent logs them.</div>}
        {list.map((c) => {
          const row = findTenantRow(c, tenantRows)
          const phone = (row && row.tenant.phone) || c.caller_phone
          const resolved = c.status === 'resolved'
          // "informed" = the tenant was told about the complaint's current status (the attender sends this message)
          const informed = c.notified_status === c.status
          const left = daysLeft(c)
          return (
          <div className="item" key={c.id}>
            <div className="item-top">
              <span className={'dot ' + (c.priority === 'high' ? 'dot-red' : 'dot-orange')} />
              <strong>{c.tenant_name}</strong>
              <span className="tag">{kindLabel[c.kind] || c.kind}</span>
            </div>
            <p>{c.message}</p>
            <p className="meta">{c.category} • {c.priority.charAt(0).toUpperCase() + c.priority.slice(1)} • {fmtDate(c.created_at)}</p>
            <div className="status-row">
              <span style={resolved ? resolvedBadge : pendingBadge}>{resolved ? 'Resolved' : 'Not resolved'}</span>
              {c.status !== 'open' && <span style={infoBadge}>{informed ? 'Tenant informed' : 'Tenant not informed'}</span>}
              {left !== null && <span style={infoBadge}>{goneLabel(left)}</span>}
            </div>
            <ContactButtons phone={phone} whatsapp={row && row.tenant.whatsapp} onDetails={row ? () => setOpenTenantId(row.tenant.id) : undefined} />
          </div>
          )
        })}
      </div>
      {openRow && <TenantDrawer row={openRow} onClose={() => setOpenTenantId(null)} />}
    </>
  )
}

function Calls() {
  const { calls } = useData()
  const [openId, setOpenId] = useState(null)
  const dot = { green: 'dot-green', orange: 'dot-orange', red: 'dot-red' }

  return (
    <div className="list">
      {calls.length === 0 && <div className="empty">No calls yet. Calls handled by your AI voice agent will show up here.</div>}
      {calls.map((c) => (
        <button className="item call-item" key={c.id} onClick={() => setOpenId(openId === c.id ? null : c.id)}>
          <div className="item-top">
            <span className={'dot ' + (dot[c.sentiment] || 'dot-green')} />
            <strong>{c.caller_name}</strong>
            <span className="tag">{intentLabel[c.intent] || c.intent}</span>
          </div>
          <p className={openId === c.id ? '' : 'clamp2'}>{c.summary}</p>
          <p className="meta">{fmtDuration(c.duration_seconds)} • {fmtDateTime(c.created_at)}</p>
        </button>
      ))}
    </div>
  )
}

export default function Inbox({ tab, setTab, complaintFilter }) {
  return (
    <div className="inbox-page">
      <h2 className="page-title">Inbox</h2>
      <div className="seg">
        <button className={tab === 'complaints' ? 'active' : ''} onClick={() => setTab('complaints')}>Complaints</button>
        <button className={tab === 'calls' ? 'active' : ''} onClick={() => setTab('calls')}>Calls</button>
      </div>
      {tab === 'complaints' ? <Complaints key={complaintFilter} initialFilter={complaintFilter} /> : <Calls />}
    </div>
  )
}