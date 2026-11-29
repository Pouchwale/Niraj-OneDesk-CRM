/**
 * Quotation Follow-up → Performance as one short PDF.
 *
 * 29 Nov 2026, the user: the 50-page report (every won / lost / open quotation and
 * every customer, one line each) was "too long and complex — make it easier,
 * simpler". Now counts only, about two pages:
 *
 *   1. Five boxes — quotations, won (and value), lost, open, win rate
 *   2. By coordinator — quotations, won, lost, open, win rate, value won
 *   3. Customers by coordinator — how many customers, with a win / still open / only lost
 *   4. Why quotations were lost — the free-text remarks put into a few reasons
 *   5. Top 10 customers by value won (beside 4)
 *   6. Month by month — won, open, lost, value won
 *
 * A short table is never cut across two pages; it moves to the next page whole.
 *
 * No points or Avg score (the user: drop them). It is handed the same numbers the
 * screen shows (src/lib/quotation-stats.ts). A4 landscape, in the house letterhead.
 */

import type { QuotationPerformance } from '@/lib/quotation-stats'
import type { Quotation } from '@/lib/types'
import { formatCurrency } from '@/lib/utils'
import { loadLogo } from '@/features/companies/overview-report-pdf'
import { drawLetterhead, drawPageChrome, pdfText, PDF_COLOURS } from './quotation-conversions-pdf'

const { BRAND, WHITE, BLUSH, BLUSH_LINE, INK, MUTED, RULE } = PDF_COLOURS
const TITLE = 'Quotation Performance'

export interface PerformancePdfInput {
  period: string
  who: string
  filters: string[]
  generatedBy: string
  today: string
  performance: { team: QuotationPerformance; people: { name: string; performance: QuotationPerformance }[] }
  months: { month: string; open: number; closed: number; lost: number; valueWon: number }[]
  won: Quotation[]
  lost: Quotation[]
  open: Quotation[]
  /** Whose quotation it is, as the list shows it. */
  nameOf: (q: Quotation) => string
}

const n = (v: number) => v.toLocaleString('en-IN')
const money = (v: number | null | undefined) => (v ? pdfText(formatCurrency(v)) : '-')
const rate = (v: number | null) => (v === null ? '-' : `${v}%`)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthName = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`

/** A coordinator line: quotations, won, lost, open, win rate, value won. */
export const coordinatorCells = (name: string, p: QuotationPerformance): string[] => [name, n(p.quotations), n(p.closed), n(p.lost), n(p.open), rate(p.winRate), money(p.valueWon)]

const customerKey = (name: string) => name.toLowerCase().replace(/\bprivate\b/g, 'pvt').replace(/\blimited\b/g, 'ltd').replace(/[^a-z0-9]/g, '')

/** Each customer once (spellings like "Pvt Ltd" / "Private Limited" joined): who handles them, won count, value won. */
export function topCustomers(quotations: readonly Quotation[], nameOf: (q: Quotation) => string, limit = 10) {
  const groups = new Map<string, Quotation[]>()
  for (const q of quotations) {
    const key = customerKey(q.customer_name) || q.customer_name
    groups.set(key, [...(groups.get(key) ?? []), q])
  }
  return [...groups.values()]
    .map((qs) => {
      const won = qs.filter((q) => q.status === 'closed')
      return { customer: qs[0].customer_name, coordinators: [...new Set(qs.map(nameOf))].sort().join(', '), won: won.length, valueWon: won.reduce((a, q) => a + (q.amount ?? 0), 0) }
    })
    .filter((c) => c.valueWon > 0)
    .sort((a, b) => b.valueWon - a.valueWon || a.customer.localeCompare(b.customer))
    .slice(0, limit)
}

/**
 * How many customers each coordinator quoted, each counted once and in one place:
 * with a win (any quotation won), still open (none won, one still waiting), or only lost.
 */
export function customersByCoordinator(quotations: readonly Quotation[], nameOf: (q: Quotation) => string) {
  const people = new Map<string, Map<string, Set<Quotation['status']>>>()
  for (const q of quotations) {
    const name = nameOf(q)
    const customers = people.get(name) ?? new Map<string, Set<Quotation['status']>>()
    const key = customerKey(q.customer_name) || q.customer_name
    customers.set(key, (customers.get(key) ?? new Set()).add(q.status))
    people.set(name, customers)
  }
  return [...people.entries()]
    .map(([name, customers]) => {
      const states = [...customers.values()]
      const withWin = states.filter((s) => s.has('closed')).length
      const stillOpen = states.filter((s) => !s.has('closed') && s.has('open')).length
      return { name, customers: states.length, withWin, stillOpen, onlyLost: states.length - withWin - stillOpen }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The lost remark is typed freely, so it is put into a few plain reasons by its
 * words (first match wins, in this order). Blank remarks have their own line.
 */
export const LOST_REASONS: { reason: string; words: RegExp }[] = [
  { reason: 'Rates too high', words: /high|price|costly|expensive|charges|margin|counter rate|better rate/ },
  { reason: 'Went to another vendor', words: /vendor|supplier|elsewhere|somewhere else|competitor/ },
  { reason: 'Cancelled, on hold or not needed', words: /cancel|cancle|hold|closed|close the order|not required|no more requirement|no requirement/ },
  { reason: 'No reply from the customer', words: /no (more |further )?updates?|not (answer|respond|repl|giv)|no response|any response|no inquiry|reminder|not received any/ },
  { reason: 'Waiting on the customer (design, sample, approval)', words: /approval|design|desing|awaiting|wait|pending|cdr/ },
  { reason: 'Moved to digital or another product', words: /digital|instead/ },
]
export const OTHER_REASON = 'Other reasons'
export const NO_REMARK = 'No remark written'

export const lostReasonOf = (remark: string | null | undefined): string => {
  const text = (remark ?? '').trim().toLowerCase()
  if (!text) return NO_REMARK
  return LOST_REASONS.find((r) => r.words.test(text))?.reason ?? OTHER_REASON
}

/** Lost quotations by reason, most first; "Other" and "No remark" last. */
export function lostReasons(lost: readonly Quotation[]) {
  const counts = new Map<string, number>()
  for (const q of lost) {
    const reason = lostReasonOf(q.lost_remark)
    counts.set(reason, (counts.get(reason) ?? 0) + 1)
  }
  const last = (r: string) => (r === NO_REMARK ? 2 : r === OTHER_REASON ? 1 : 0)
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, count, share: lost.length ? Math.round((count / lost.length) * 100) : 0 }))
    .sort((a, b) => last(a.reason) - last(b.reason) || b.count - a.count)
}

export async function downloadPerformancePdf(input: PerformancePdfInput): Promise<void> {
  const doc = await renderPerformancePdf(input, await loadLogo())
  doc.save(`Quotation Performance ${input.today}.pdf`)
}

export async function renderPerformancePdf(input: PerformancePdfInput, logo?: string | null) {
  const { default: jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).default
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 14
  const generatedAt = new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  let y = drawLetterhead(doc, { title: TITLE, who: input.who, period: input.period, generatedBy: input.generatedBy, generatedAt, logo })

  if (input.filters.length) {
    doc.setFontSize(8.5)
    doc.setTextColor(...INK)
    const lines = doc.splitTextToSize(`Filters applied: ${input.filters.map(pdfText).join('  ·  ')}`, W - 2 * M) as string[]
    doc.text(lines, M, y)
    y += lines.length * 3.8 + 1.5
  }

  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  const ROW = 6.4
  /** Roughly how tall a table of this many lines is, with its heading, head and total. */
  const tallness = (rows: number, note = true) => (Math.max(rows, 1) + 2) * ROW + (note ? 8 : 5)
  /** Starts a new page when what comes next does not fit, so a short table is never cut in two. */
  const room = (needed: number) => {
    if (y + needed > H - 16) {
      doc.addPage()
      y = 22
    }
  }
  /** A heading (and a line under it) at x; gives back where the table starts. */
  const heading = (title: string, note: string | undefined, x: number, at: number, width: number) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(...INK)
    doc.text(pdfText(title), x, at)
    if (!note) return at + 3.5
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.8)
    doc.setTextColor(...MUTED)
    const lines = doc.splitTextToSize(pdfText(note), width) as string[]
    doc.text(lines, x, at + 4)
    return at + 3.5 + lines.length * 3.3
  }
  /** One table at x, `width` wide, from `at`; gives back where it ends. */
  const tableAt = (x: number, width: number, at: number, head: string[], body: string[][], options: { foot?: string[]; leftCols?: number[]; widths?: Record<number, number>; empty?: string } = {}) => {
    if (!body.length) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8.5)
      doc.setTextColor(...MUTED)
      doc.text(pdfText(options.empty ?? 'Nothing here for these filters.'), x, at + 3)
      return at + 6
    }
    const left = options.leftCols ?? [0]
    const align = (i: number) => (left.includes(i) ? ('left' as const) : ('right' as const))
    const columnStyles: Record<number, Record<string, unknown>> = {}
    for (const c of left) columnStyles[c] = { halign: 'left' }
    for (const [c, w] of Object.entries(options.widths ?? {})) columnStyles[Number(c)] = { ...(columnStyles[Number(c)] ?? {}), cellWidth: w }
    autoTable(doc, {
      startY: at,
      head: [head.map((content, i) => ({ content: pdfText(content), styles: { halign: align(i) } }))],
      body: body.map((r) => r.map(pdfText)),
      ...(options.foot ? { foot: [options.foot.map((content, i) => ({ content: pdfText(content), styles: { halign: align(i) } }))] } : {}),
      margin: { left: x, right: W - x - width, top: 22, bottom: 16 },
      tableWidth: width,
      theme: 'grid',
      rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 8.8, cellPadding: 1.7, textColor: INK, lineColor: RULE, lineWidth: 0.15, halign: 'right', valign: 'middle', overflow: 'ellipsize' },
      headStyles: { fillColor: BRAND, textColor: WHITE, fontStyle: 'bold', fontSize: 8.4, lineColor: BLUSH_LINE },
      footStyles: { fillColor: BLUSH, textColor: INK, fontStyle: 'bold', lineColor: BLUSH_LINE },
      alternateRowStyles: { fillColor: [252, 252, 253] },
      columnStyles,
      showHead: 'everyPage',
      showFoot: 'lastPage',
    })
    return lastY()
  }
  /** A full-width section: heading and table, kept on one page when it fits on one. */
  const section = (title: string, note: string | undefined, head: string[], body: string[][], options: Parameters<typeof tableAt>[5] = {}) => {
    room(tallness(body.length, !!note))
    y = tableAt(M, W - 2 * M, heading(title, note, M, y, W - 2 * M) + 1.5, head, body, options) + 9
  }

  /* ----- 1. Five boxes ----- */
  const t = input.performance.team
  const tiles: [string, string, string][] = [
    ['Quotations', n(t.quotations), ''],
    ['Won', n(t.closed), money(t.valueWon)],
    ['Lost', n(t.lost), ''],
    ['Open', n(t.open), 'waiting on the customer'],
    ['Win rate', rate(t.winRate), 'won out of won + lost'],
  ]
  const gap = 4
  const tileW = (W - 2 * M - gap * (tiles.length - 1)) / tiles.length
  const tileH = 22
  tiles.forEach(([label, value, hint], i) => {
    const x = M + i * (tileW + gap)
    doc.setFillColor(...WHITE)
    doc.setDrawColor(...BRAND)
    doc.setLineWidth(0.2)
    doc.roundedRect(x, y, tileW, tileH, 1.5, 1.5, 'FD')
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.8)
    doc.setTextColor(...MUTED)
    doc.text(label.toUpperCase(), x + 4, y + 5.5)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(16)
    doc.setTextColor(...INK)
    doc.text(value, x + 4, y + 13)
    if (hint) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.setTextColor(...MUTED)
      doc.text(hint, x + 4, y + 18.5)
    }
  })
  y += tileH + 9

  /* ----- 2. By coordinator ----- */
  if (input.performance.people.length) {
    section('By coordinator', undefined, ['Coordinator', 'Quotations', 'Won', 'Lost', 'Open', 'Win rate', 'Value won'], input.performance.people.map((p) => coordinatorCells(p.name, p.performance)), {
      foot: coordinatorCells('Team', t),
      widths: { 0: 70 },
    })
  }

  /* ----- 3. Customers by coordinator ----- */
  const all = [...input.won, ...input.lost, ...input.open]
  const customers = customersByCoordinator(all, input.nameOf)
  const sum = (k: 'customers' | 'withWin' | 'stillOpen' | 'onlyLost') => n(customers.reduce((a, c) => a + c[k], 0))
  section(
    'Customers by coordinator',
    'Each customer counted once per coordinator: with a win if any quotation was won; still open if none won and one is waiting; else only lost.',
    ['Coordinator', 'Customers', 'With a win', 'Still open', 'Only lost'],
    customers.map((c) => [c.name, n(c.customers), n(c.withWin), n(c.stillOpen), n(c.onlyLost)]),
    { widths: { 0: 70 }, foot: customers.length > 1 ? ['All coordinators', sum('customers'), sum('withWin'), sum('stillOpen'), sum('onlyLost')] : undefined, empty: 'No customer in this report.' }
  )

  /* ----- 4 and 5, side by side: why quotations were lost · top 10 customers ----- */
  const reasons = lostReasons(input.lost)
  const top = topCustomers(all, input.nameOf)
  const half = (W - 2 * M - 8) / 2
  room(Math.max(tallness(reasons.length), tallness(top.length)))
  const top0 = y
  const leftEnd = tableAt(M, half, heading(`Why quotations were lost: ${n(input.lost.length)}`, 'From the lost remark each coordinator wrote, put into a few plain reasons.', M, top0, half) + 1.5, ['Reason', 'Lost', 'Share'], reasons.map((r) => [r.reason, n(r.count), `${r.share}%`]), {
    widths: { 1: 22, 2: 22 },
    foot: ['Total', n(input.lost.length), input.lost.length ? '100%' : '-'],
    empty: 'No quotation lost with these filters.',
  })
  const rightEnd = tableAt(M + half + 8, half, heading('Top 10 customers by value won', 'Each customer once, however its name is spelt.', M + half + 8, top0, half) + 1.5, ['Customer', 'Coordinator', 'Won', 'Value won'], top.map((c) => [c.customer, c.coordinators, n(c.won), money(c.valueWon)]), {
    leftCols: [0, 1],
    widths: { 1: 38, 2: 12, 3: 28 },
    empty: 'No quotation won with these filters.',
  })
  y = Math.max(leftEnd, rightEnd) + 9

  /* ----- 6. Month by month ----- */
  section('Month by month', 'Open ones by quotation date; won and lost ones by closing date.', ['Month', 'Won', 'Open', 'Lost', 'Total', 'Value won'], input.months.map((m) => [monthName(m.month), n(m.closed), n(m.open), n(m.lost), n(m.closed + m.open + m.lost), money(m.valueWon)]), {
    widths: { 0: 50 },
    foot: ['Total', ...(['closed', 'open', 'lost'] as const).map((k) => n(input.months.reduce((a, m) => a + m[k], 0))), n(input.months.reduce((a, m) => a + m.closed + m.open + m.lost, 0)), money(input.months.reduce((a, m) => a + m.valueWon, 0))],
  })

  /* ----- how it is counted ----- */
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.6)
  const note = doc.splitTextToSize(
    'Counted like the page: quotations are those quoted in the dates; won, lost and their values are those closed or lost in the dates. Win rate = won out of won + lost. Amounts in Rs. The full list of quotations is on the Quotation Follow-up page and its Excel download.',
    W - 2 * M
  ) as string[]
  room(note.length * 3.2 + 2)
  doc.setTextColor(...MUTED)
  doc.text(note, M, y)

  drawPageChrome(doc, TITLE, input.period, generatedAt)
  return doc
}
