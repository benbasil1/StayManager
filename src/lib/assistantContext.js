import { daysUntil, todayStr } from './utils'

// Builds the snapshot the AI answers from. Everything the owner is likely to ask about is worked out HERE
// (totals, who is overdue, what is vacant, ages of complaints), because language models are unreliable at adding up lists.
// No phone numbers, e-mail addresses or ID details are included.
const pad = (n) => String(n).padStart(2, '0')
const ymOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
const daysSince = (iso) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86400000)) : null)
const tally = (list, key) => list.reduce((m, x) => { const k = x[key] || 'other'; m[k] = (m[k] || 0) + 1; return m }, {})
const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n)

export function buildAssistantContext(data) {
  const { tenants = [], payments = [], complaints = [], calls = [], stats = {}, property, rowByBed = {} } = data
  // be forgiving about odd rows (a tenant whose bed was deleted, a room with no beds) so one bad row never breaks the assistant
  const rooms = (data.rooms || []).map((r) => ({ ...r, beds: r.beds || [] }))
  const tenantRows = (data.tenantRows || []).filter((r) => r?.tenant && r.room && r.bed)
  const now = new Date()
  const thisMonth = ymOf(now)
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const lastMonth = ymOf(prev)
  const nameById = Object.fromEntries(tenants.map((t) => [t.id, t.name]))
  const roomOfName = Object.fromEntries(tenantRows.map((r) => [String(r.tenant.name || '').toLowerCase(), r.room.room_no]))

  // ----- rooms and beds -----
  // occupied beds are already listed with their tenant under "tenants", so rooms only carry what is free (keeps the request small and fast)
  const roomsOut = rooms.map((r) => ({
    room: r.room_no, floor: r.floor, sharing: r.beds.length, price_per_bed: r.price,
    occupied_beds: r.beds.filter((b) => b.occupied).length,
    vacant_beds: r.beds.filter((b) => !b.occupied).map((b) => ({ bed: b.label, empty_days: b.vacant_since ? daysSince(b.vacant_since) : null })),
  }))
  const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b).map((f) => {
    const beds = rooms.filter((r) => r.floor === f).flatMap((r) => r.beds)
    const occupied = beds.filter((b) => b.occupied).length
    return { floor: f, beds: beds.length, occupied, vacant: beds.length - occupied }
  })
  const potential = rooms.reduce((s, r) => s + r.price * r.beds.length, 0)
  const lostToVacancy = rooms.reduce((s, r) => s + r.price * r.beds.filter((b) => !b.occupied).length, 0)

  // ----- tenants and rent -----
  const byTenant = {}
  payments.forEach((p) => { (byTenant[p.tenant_id] ||= []).push(p) })
  const tenantsOut = [...tenantRows]
    .sort((a, b) => String(a.room.room_no).localeCompare(String(b.room.room_no), undefined, { numeric: true }))
    .map((r) => {
      const t = r.tenant
      const s = r.summary || {}
      const last = (byTenant[t.id] || []).slice().sort((a, b) => (a.paid_on < b.paid_on ? 1 : -1))[0]
      return {
        name: t.name, room: r.room.room_no, floor: r.room.floor, bed: r.bed.label,
        rent: Number(t.rent_amount) || 0, rent_due_day: t.due_day || 5, deposit: Number(t.deposit) || 0,
        move_in: t.move_in || null, leaving_on: t.leaving_on || null,
        days_until_leaving: t.leaving_on ? daysUntil(t.leaving_on) : null,
        rent_status: s.status, amount_due: s.due || 0, unpaid_months: s.unpaidMonths || 0, next_due_date: s.dueDate || null,
        last_payment: last ? { date: last.paid_on, amount: Number(last.amount), for_month: last.for_month || null } : null,
      }
    })
  const overdue = tenantsOut.filter((t) => t.rent_status === 'overdue').sort((a, b) => b.amount_due - a.amount_due)
  const dueSoon = tenantsOut.filter((t) => t.rent_status === 'due')
  const leaving = tenantsOut.filter((t) => t.leaving_on).sort((a, b) => (a.leaving_on < b.leaving_on ? -1 : 1))

  // ----- money received -----
  const sum = (list) => list.reduce((s, p) => s + (Number(p.amount) || 0), 0)
  const paidIn = (ym) => payments.filter((p) => String(p.paid_on).slice(0, 7) === ym)
  const byMonth = {}
  payments.forEach((p) => { const k = String(p.paid_on).slice(0, 7); byMonth[k] = (byMonth[k] || 0) + (Number(p.amount) || 0) })
  const recentPayments = payments.slice().sort((a, b) => (a.paid_on < b.paid_on ? 1 : -1)).slice(0, 25)
    .map((p) => ({ tenant: nameById[p.tenant_id] || 'former tenant', amount: Number(p.amount), paid_on: p.paid_on, for_month: p.for_month || null, method: p.method || null }))

  // ----- complaints and calls -----
  const rank = { open: 0, in_progress: 1, resolved: 2 }
  const complaintsSorted = complaints.slice().sort((a, b) => (rank[a.status] - rank[b.status]) || (a.created_at < b.created_at ? 1 : -1))
  const unresolved = complaints.filter((c) => c.status !== 'resolved')
  const complaintsOut = complaintsSorted.slice(0, 40).map((c) => ({
    tenant: c.tenant_name, room: roomOfName[String(c.tenant_name || '').toLowerCase()] ?? null,
    message: clip(c.message, 160), category: c.category || null, priority: c.priority, kind: c.kind, status: c.status, days_old: daysSince(c.created_at),
  }))
  const callsOut = calls.slice().sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 25).map((c) => ({
    caller: c.caller_name || 'unknown', summary: clip(c.summary, 160), intent: c.intent, sentiment: c.sentiment,
    minutes: Math.round(((c.duration_seconds || 0) / 60) * 10) / 10, days_ago: daysSince(c.created_at), needs_follow_up: !!c.needs_follow_up,
  }))

  return {
    today: now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + ` (${todayStr()})`,
    property: property?.name || 'My PG',
    summary: {
      total_rooms: stats.totalRooms, total_beds: stats.totalBeds, occupied_beds: stats.filled, vacant_beds: stats.vacant, occupancy_percent: stats.occupancy,
      monthly_rent_roll_from_occupied_beds: stats.revenue, monthly_rent_if_all_beds_filled: potential, monthly_rent_lost_to_vacant_beds: lostToVacancy,
      active_tenants: tenantsOut.length,
      rent_overdue_total: overdue.reduce((s, t) => s + t.amount_due, 0), tenants_overdue: overdue.length,
      rent_due_not_yet_late_total: dueSoon.reduce((s, t) => s + t.amount_due, 0), tenants_due_not_yet_late: dueSoon.length,
      collected_this_month: sum(paidIn(thisMonth)), collected_last_month: sum(paidIn(lastMonth)),
      complaints_open: complaints.filter((c) => c.status === 'open').length,
      complaints_in_progress: complaints.filter((c) => c.status === 'in_progress').length,
      complaints_resolved: complaints.filter((c) => c.status === 'resolved').length,
      high_priority_unresolved: unresolved.filter((c) => c.priority === 'high').length,
      calls_logged: calls.length, calls_last_7_days: stats.totalCalls, calls_needing_follow_up: calls.filter((c) => c.needs_follow_up).length,
    },
    floors,
    rooms: roomsOut,
    tenants: tenantsOut,
    overdue_rent: overdue.map((t) => ({ name: t.name, room: t.room, amount_due: t.amount_due, unpaid_months: t.unpaid_months, since: t.next_due_date })),
    leaving_soon: leaving.map((t) => ({ name: t.name, room: t.room, leaving_on: t.leaving_on, in_days: t.days_until_leaving })),
    payments_received_by_month: Object.entries(byMonth).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 6).map(([month, total]) => ({ month, total })),
    recent_payments: recentPayments,
    complaints: complaintsOut,
    unresolved_complaints_by_category: tally(unresolved, 'category'),
    unresolved_complaints_by_priority: tally(unresolved, 'priority'),
    calls: callsOut,
    call_reasons: Object.fromEntries(stats.intents || []),
  }
}
