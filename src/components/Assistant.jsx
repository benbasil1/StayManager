import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { useData } from '../lib/store'
import { isSupabaseConfigured } from '../lib/supabase'
import { askAssistant } from '../lib/api'
import { buildAssistantContext } from '../lib/assistantContext'
import { daysUntil, fmtDay, intentLabel, parseNaturalDate, rupees, sharingName, statusLabel } from '../lib/utils'

// Suggestion chips follow what is actually in the PG's data.
function suggestionsFor(d) {
  const list = []
  if (d.tenantRows.some((r) => r.summary?.status === 'overdue')) list.push('Who has not paid rent?')
  else if (d.tenantRows.length) list.push('Who is yet to pay this month?')
  list.push('Give me a summary of my PG')
  if (d.stats.vacant > 0) list.push('Which rooms have vacant beds?')
  if (d.complaints.some((c) => c.status !== 'resolved')) list.push('Summarize open complaints')
  if (d.tenantRows.some((r) => r.tenant.leaving_on)) list.push('Who is leaving soon?')
  if (d.calls.length) list.push('What are callers asking about?')
  list.push('How much rent did I collect this month?')
  return list.slice(0, 6)
}

// Shows **bold** as bold (the chat is plain text otherwise).
function Rich({ text }) {
  return String(text).split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part
  )
}

const STOP = new Set(('show list give tell me the all only any of in on for to a an is are was what which who how many much my our and or with about please can you do does have has there their them those these this that '
  + 'complaint complaints complain compalints compalint request requests issue issues problem problems pending open progress resolved closed done fixed status high medium low priority').split(' '))

// Pulls status, priority and topic words out of a question like "show hot water complaints".
function parseComplaintQuery(t) {
  const status = /in[- ]?progress|progress|working/.test(t) ? 'in_progress'
    : /resolved|closed|done|fixed/.test(t) ? 'resolved'
    : /pending|unresolved|not resolved/.test(t) ? 'unresolved'
    : /\bopen\b|\bnew\b/.test(t) ? 'open' : null
  const priority = (t.match(/\b(high|medium|low)\b/) || [])[1] || null
  const words = t.replace(/[^a-z0-9₹ ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w))
  return { status, priority, words }
}

const complaintText = (c) => `${c.message} ${c.category || ''} ${c.tenant_name || ''}`.toLowerCase()
const wordHits = (c, words) => words.length > 0 && words.every((w) => complaintText(c).includes(w.length > 4 ? w.slice(0, 4) : w))

function looksLikeComplaintQuery(t, complaints) {
  if (/compl|compalint|issue|pending|open|progress|resolve|problem|request|maintenance|cleaning|priority|urgent/.test(t)) return true
  const { words } = parseComplaintQuery(t)
  return words.length > 0 && complaints.some((c) => wordHits(c, words))
}

function complaintAnswer(t, complaints) {
  if (!complaints.length) return 'There are no complaints or requests yet.'
  const { status, priority, words } = parseComplaintQuery(t)
  let list = complaints
  if (status === 'unresolved') list = list.filter((c) => c.status !== 'resolved')
  else if (status) list = list.filter((c) => c.status === status)
  if (priority) list = list.filter((c) => c.priority === priority)
  if (words.length) {
    const matched = list.filter((c) => wordHits(c, words))
    list = matched.length ? matched : list.filter((c) => words.some((w) => complaintText(c).includes(w.length > 4 ? w.slice(0, 4) : w)))
    if (!list.length) return `I found no complaints matching "${words.join(' ')}".`
  }
  if (!list.length) return 'Nothing matches that filter.'
  const count = (st) => list.filter((c) => c.status === st).length
  const head = status || priority || words.length
    ? `${list.length} matching: ${count('open')} open, ${count('in_progress')} in progress, ${count('resolved')} resolved.`
    : `${count('open')} open, ${count('in_progress')} in progress, ${count('resolved')} resolved.`
  return head + '\n' + list.map((c) => `• ${c.tenant_name} (${statusLabel[c.status]}): ${c.message}`).join('\n')
}

// "Rohit is leaving on 25 Oct" -> saves the leaving date on that tenant.
function leavingCommand(q, tenantRows, updateTenant) {
  const t = q.toLowerCase()
  if (!/leav|vacat|move out|moving out|shift out|check ?out/.test(t)) return null
  const date = parseNaturalDate(q)
  if (!date) return null
  const scored = tenantRows
    .map((r) => {
      const name = r.tenant.name.toLowerCase()
      const full = t.includes(name)
      const parts = name.split(/\s+/).filter((w) => w.length > 2 && t.includes(w))
      return { r, score: full ? 100 : parts.length }
    })
    .filter((x) => x.score > 0)
  if (!scored.length) return 'I could not tell which tenant that is. Say the name, for example: "Rohit is leaving on 25 Oct".'
  const best = Math.max(...scored.map((x) => x.score))
  const top = scored.filter((x) => x.score === best)
  if (top.length > 1) return `More than one tenant matches: ${top.map((x) => x.r.tenant.name).join(', ')}. Please use the full name.`
  const { tenant, room, bed } = top[0].r
  updateTenant(tenant.id, { leaving_on: date })
  return `Done. ${tenant.name} (Room ${room.room_no}, ${bed.label}) is leaving on ${fmtDay(date)}. The bed will show as free from that date.`
}

// Works offline with no AI key: answers straight from your own data.
function localAnswer(q, { rooms, complaints, calls, stats, property, tenantRows = [] }) {
  const t = q.toLowerCase()

  // small talk, so the assistant never looks lost
  if (/^\s*(hi|hii+|hello|hey|namaste|good (morning|afternoon|evening))\b/.test(t)) return `Hello! How can I help with ${property?.name || 'your PG'} today?`
  if (/who are you|what are you|your name|what can you do|\bhelp\b/.test(t)) return "I'm StayManager AI, your PG assistant. I can tell you who has not paid rent, which beds are vacant, open complaints, what callers asked, how much rent you collected, and details about any tenant. You can also say \"Rohit is leaving on 25 Oct\" and I will save it."
  if (/^\s*(thanks|thank you|ok thanks|great)\b/.test(t)) return 'You are welcome!'

  // a tenant mentioned by name -> their details
  const named = tenantRows
    .map((r) => { const n = String(r.tenant.name || '').toLowerCase(); return { r, score: t.includes(n) ? 100 : n.split(/\s+/).filter((w) => w.length > 2 && t.includes(w)).length } })
    .filter((x) => x.score > 0)
  if (named.length) {
    const best = Math.max(...named.map((x) => x.score))
    const top = named.filter((x) => x.score === best)
    if (top.length > 1) return `More than one tenant matches: ${top.map((x) => x.r.tenant.name).join(', ')}. Which one do you mean?`
    const { tenant, room, bed, summary } = top[0].r
    const rentLine = summary?.status === 'paid' ? 'Rent is fully paid.' : `${summary.status === 'overdue' ? 'Overdue' : 'Due'}: ${rupees(summary.due)} (${summary.unpaidMonths} month${summary.unpaidMonths === 1 ? '' : 's'} unpaid).`
    return `${tenant.name}: Room ${room.room_no}, ${bed.label}, floor ${room.floor}.\nRent ${rupees(tenant.rent_amount)}/month, due on day ${tenant.due_day || 5}. ${rentLine}\nMoved in ${fmtDay(tenant.move_in)}.${tenant.leaving_on ? ` Leaving on ${fmtDay(tenant.leaving_on)}.` : ''}`
  }

  // who has not paid
  if (/overdue|unpaid|not paid|haven'?t paid|hasn'?t paid|yet to pay|who.*(pay|paid)|rent due|pending rent|\bowe|\bdues?\b|balance/.test(t)) {
    const rows = tenantRows.filter((r) => r.summary && r.summary.status !== 'paid').sort((a, b) => b.summary.due - a.summary.due)
    if (!rows.length) return tenantRows.length ? 'Everyone is paid up. No rent is pending.' : 'There are no tenants yet.'
    const total = rows.reduce((sum, r) => sum + r.summary.due, 0)
    const late = rows.filter((r) => r.summary.status === 'overdue').length
    return `${rows.length} tenant${rows.length === 1 ? '' : 's'} with rent pending, ${rupees(total)} in total (${late} overdue).\n` +
      rows.slice(0, 10).map((r) => `• ${r.tenant.name} (Room ${r.room.room_no}): ${rupees(r.summary.due)}, ${r.summary.status === 'overdue' ? 'overdue' : 'due'} since ${fmtDay(r.summary.dueDate)}`).join('\n') +
      (rows.length > 10 ? `\n…and ${rows.length - 10} more.` : '')
  }

  // who is leaving
  if (/leaving|vacating|move out|moving out/.test(t)) {
    const rows = tenantRows.filter((r) => r.tenant.leaving_on).sort((a, b) => (a.tenant.leaving_on < b.tenant.leaving_on ? -1 : 1))
    if (!rows.length) return 'No tenant has a leaving date set.'
    return rows.map((r) => `• ${r.tenant.name} (Room ${r.room.room_no}): ${fmtDay(r.tenant.leaving_on)}, in ${daysUntil(r.tenant.leaving_on)} days`).join('\n')
  }

  if (/summary|overview|how is my|how's my|status of my/.test(t)) {
    const open = complaints.filter((c) => c.status !== 'resolved').length
    const pending = tenantRows.filter((r) => r.summary && r.summary.status !== 'paid').length
    return `${property?.name || 'Your PG'}: ${stats.occupancy}% occupied (${stats.filled}/${stats.totalBeds} beds), ${stats.vacant} vacant.\nMonthly rent from occupied beds: ${rupees(stats.revenue)}.\n${pending} tenant${pending === 1 ? '' : 's'} with rent pending. ${open} unresolved complaint${open === 1 ? '' : 's'}. ${calls.length} calls logged.`
  }

  if (/occupan|floor/.test(t)) {
    const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b)
    const lines = floors.map((f) => {
      const beds = rooms.filter((r) => r.floor === f).flatMap((r) => r.beds)
      const filled = beds.filter((b) => b.occupied).length
      return `Floor ${f}: ${filled}/${beds.length} beds filled`
    })
    return `${property?.name || 'Your PG'} is ${stats.occupancy}% occupied (${stats.filled}/${stats.totalBeds} beds).\n${lines.join('\n')}`
  }

  if (/revenue|income|earn|money|rent collect|collected/.test(t)) {
    return `Estimated monthly revenue is ${rupees(stats.revenue)} from ${stats.filled} occupied beds. If all ${stats.totalBeds} beds were filled it would be ${rupees(
      rooms.reduce((s, r) => s + r.price * r.beds.length, 0)
    )}.`
  }

  if (/vacan|free|empty|availab|bed/.test(t) && !/call|caller/.test(t)) {
    const withVacancy = rooms.filter((r) => r.beds.some((b) => !b.occupied))
    if (!withVacancy.length) return 'Every bed is filled right now.'
    return (
      `${stats.vacant} vacant beds across ${withVacancy.length} rooms:\n` +
      withVacancy
        .map((r) => `Room ${r.room_no} (Floor ${r.floor}, ${sharingName(r.beds.length)}): ${r.beds.filter((b) => !b.occupied).length} vacant, ${rupees(r.price)}/bed`)
        .join('\n')
    )
  }

  if (looksLikeComplaintQuery(t, complaints)) return complaintAnswer(t, complaints)

  if (/\bcalls?\b|caller|intent|enquir/.test(t)) {
    if (!calls.length) return 'No calls have been logged yet.'
    return (
      `${calls.length} calls logged. Top reasons people call:\n` +
      stats.intents.map(([i, n]) => `• ${intentLabel[i] || i}: ${n}`).join('\n')
    )
  }

  if (/price|cost|charge/.test(t)) {
    if (!rooms.length) return 'No rooms added yet.'
    const prices = rooms.map((r) => r.price)
    return `Rent per bed ranges from ${rupees(Math.min(...prices))} to ${rupees(Math.max(...prices))}.`
  }

  return 'I could not work that out without the AI service. I can still answer about rent pending, a tenant by name, vacancies, complaints (try "hot water complaints" or "only in progress"), revenue, occupancy, who is leaving, prices and call reasons.'
}

export default function Assistant() {
  const data = useData()
  const [messages, setMessages] = useState([
    { from: 'bot', text: "Hi! I'm StayManager AI. Ask me about rent due, vacant beds, complaints, calls or any tenant. You can also say things like \"Rohit is leaving on 25 Oct\"." },
  ])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef(null)
  const GREETING = messages[0]

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, busy])

  async function ask(question) {
    const q = question.trim()
    if (!q || busy) return
    // the last few real exchanges, so follow-ups like "and floor 2?" make sense
    const history = messages.filter((m) => m.ai || m.from === 'me').map(({ from, text }) => ({ from, text }))
    setMessages((m) => [...m, { from: 'me', text: q }])
    setInput('')
    setBusy(true)
    let answer
    let fromAi = false
    try {
      const leaveReply = leavingCommand(q, data.tenantRows, data.updateTenant)
      if (leaveReply) {
        answer = leaveReply
      } else if (isSupabaseConfigured) {
        let context
        try { context = buildAssistantContext(data) } catch (err) {
          console.error('assistant context', err) // never let a data oddity stop the assistant: send the basics instead
          context = { property: data.property?.name, summary: data.stats }
        }
        const res = await askAssistant(q, context, history)
        fromAi = !!res?.ai
        answer = res?.ai ? res.answer : `The AI is not available right now, so here is what I can tell from your data:\n${localAnswer(q, data)}\n\n(${String(res?.reason || 'No reason given.').slice(0, 200)})`
      } else {
        await new Promise((r) => setTimeout(r, 450))
        answer = localAnswer(q, data)
      }
    } catch (e) {
      console.error('assistant', e)
      const why = /not found|\(404\)/i.test(String(e?.message))
        ? 'The live server does not have the assistant yet. Deploy the latest "server" folder (handler.js and assistant.js) and try again.'
        : `The AI request failed: ${String(e?.message || 'unknown error').slice(0, 200)}`
      answer = `${why}\n\nHere is what I can tell from your data:\n${localAnswer(q, data)}`
    }
    setMessages((m) => [...m, { from: 'bot', text: answer, ai: fromAi }])
    setBusy(false)
  }

  return (
    <div className="assistant">
      <div className="assistant-head">
        <span className="assistant-logo"><Icon name="bot" size={26} /></span>
        <div style={{ flex: 1 }}>
          <h2>AI Assistant</h2>
          <p className="muted">Ask about your PG data</p>
        </div>
        {messages.length > 1 && <button className="btn ghost sm" onClick={() => setMessages([GREETING])}>New chat</button>}
      </div>

      <div className="chat">
        {messages.map((m, i) => (
          <div key={i} className={'bubble ' + m.from}><Rich text={m.text} /></div>
        ))}
        {busy && <div className="bubble bot typing"><i /><i /><i /></div>}
        <div ref={endRef} />
      </div>

      <div className="suggest">
        {suggestionsFor(data).map((s) => (
          <button key={s} className="suggest-chip" onClick={() => ask(s)}>{s}</button>
        ))}
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(input) }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask anything…" />
        <button className="send" aria-label="Send" disabled={!input.trim() || busy}><Icon name="send" size={22} /></button>
      </form>
    </div>
  )
}
