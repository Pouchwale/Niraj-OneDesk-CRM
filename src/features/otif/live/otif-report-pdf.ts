/**
 * The OTIF dates as a PDF report (7 Nov 2026: the user asked for a clear PDF
 * report in place of the Excel download; since 14 Nov 2026 any From–To dates
 * in place of one Saturday-to-Friday week). A4 landscape in the house
 * letterhead style of the Overview report (companies/overview-report-pdf.ts):
 * logo and title, the dates and what places an order in them, the filters and the source file, the four figures, then delay buckets,
 * (with how many customers in each), departments, Relation Managers and the last 12 weeks. Since 28 Nov
 * 2026 it is kept short: no order-by-order list (the user: "simple and minimal"). Tables repeat their header across pages;
 * every page carries a footer with its number.
 *
 * The figures are the ones on screen, handed over as they are: nothing is
 * worked out again here.
 */

import type { RowInput } from 'jspdf-autotable'

import { loadLogo } from '@/features/companies/overview-report-pdf'
import type { OtifSummary } from '@/lib/demo-data'
import { delayBucketOf, type ManagerLine, type OtifLiveRow } from '@/lib/otif-live'
import { truncatePercent } from '@/lib/utils'

export interface OtifReportInput {
  /** The first and last day of the dates chosen (yyyy-mm-dd), both included. */
  from: string
  to: string
  /** Which date places an order in the dates: "PO Closed Date", "PO Due Date" or "SO Date". */
  basisLabel: string
  filters: { department: string | null; relationManager: string | null; bucket: string | null }
  file: { name: string; sheet: string; savedAt: string | null; orders: number }
  /** The orders of the dates with the filters applied, in the screen's order. */
  rows: readonly OtifLiveRow[]
  summary: OtifSummary
  buckets: readonly { bucket: string; count: number; percentage: number }[]
  managers: readonly ManagerLine[]
  trend: readonly { start: string; total: number; yes: number; pct: number | null }[]
  generatedBy: string
  /** When a saved report is open: its name, who saved it and when. */
  savedReport?: { name: string; savedByName: string; savedAt: string } | null
}

type RGB = [number, number, number]
// The Overview report's palette: the logo's maroon and blush.
const BRAND: RGB = [208, 32, 46]
const WHITE: RGB = [255, 255, 255]
const BLUSH: RGB = [253, 236, 238]
const BLUSH_LINE: RGB = [244, 196, 201]
const INK: RGB = [33, 33, 38]
const MUTED: RGB = [110, 110, 120]
const RULE: RGB = [226, 226, 232]
const LABEL_BG: RGB = [248, 248, 250]
const GOOD: RGB = [5, 150, 105]
const WARN: RGB = [217, 119, 6]
const BAD: RGB = [225, 29, 72]
const BAR_BG: RGB = [238, 238, 242]
/** The delay buckets in the on-screen chart's colours (DelayBucketChart). */
const BUCKET_COLOURS: Record<string, RGB> = {
  'On-Time / Early': [52, 211, 153],
  '1-3 Days Late': [251, 191, 36],
  '4-7 Days Late': [251, 146, 60],
  '8-10 Days Late': [248, 113, 113],
  '10+ Days Late': [225, 29, 72],
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "06 Nov 2026" from yyyy-mm-dd; "-" when there is none. */
export const pdfDate = (day: string | null) => (day ? `${day.slice(8, 10)} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}` : '-')

/** "74.2%" */
/** Two decimals, cut not rounded (14 Nov 2026): 74.1758% is 74.17%. */
export const pdfPct = (v: number | null) => (v === null ? '-' : truncatePercent(v))

/** The OTIF score's colour, as on screen: above 85% green, above 70% amber, else red. */
export const pctColour = (v: number | null): RGB => (v === null ? MUTED : v > 85 ? GOOD : v > 70 ? WARN : BAD)

/** One order as the report's table row, in the team's column order. */
/** How many different customers have orders in each delay band, and in all of them (28 Nov 2026). */
export function customersByBucket(rows: readonly OtifLiveRow[]): { byBucket: Record<string, number>; total: number } {
  const sets = new Map<string, Set<string>>()
  const all = new Set<string>()
  for (const r of rows) {
    const name = (r.customerName ?? '').trim().toLowerCase()
    if (!name) continue
    const bucket = delayBucketOf(r)
    if (!sets.has(bucket)) sets.set(bucket, new Set())
    sets.get(bucket)!.add(name)
    all.add(name)
  }
  return { byBucket: Object.fromEntries([...sets].map(([b, s]) => [b, s.size])), total: all.size }
}

/**
 * Each delay band split by department (28 Nov 2026, the user: "with … pouch, sleeve and laminate"):
 * orders and different customers for every department the orders hold, and for all of them.
 */
export function delayByDepartment(rows: readonly OtifLiveRow[], bandOrder: readonly string[]) {
  const departments = [...new Set(rows.map((r) => r.department ?? 'No department'))].sort()
  const count = (list: readonly OtifLiveRow[]) => ({ orders: list.length, customers: new Set(list.map((r) => (r.customerName ?? '').trim().toLowerCase()).filter(Boolean)).size })
  const line = (list: readonly OtifLiveRow[]) => ({ byDepartment: departments.map((d) => count(list.filter((r) => (r.department ?? 'No department') === d))), all: count(list) })
  const present = new Set(rows.map(delayBucketOf))
  const bands = [...bandOrder.filter((b) => present.has(b)), ...[...present].filter((b) => !bandOrder.includes(b))]
  return { departments, bands: bands.map((bucket) => ({ bucket, ...line(rows.filter((r) => delayBucketOf(r) === bucket)) })), total: line(rows) }
}

export function orderCells(r: OtifLiveRow): string[] {
  return [
    r.poNo,
    r.soNo ?? '-',
    pdfDate(r.soDate),
    pdfDate(r.poDueDate),
    r.poClosedDate ? pdfDate(r.poClosedDate) : 'Open',
    r.delayDays === null ? '-' : r.delayDays > 0 ? `+${r.delayDays}` : String(r.delayDays),
    r.dayCommitted === null ? '-' : String(r.dayCommitted),
    r.customerName ?? '-',
    r.openOrderQty === null ? '-' : r.openOrderQty.toLocaleString('en-IN'),
    r.otifScore ?? '-',
    r.relationManager ?? '-',
    r.department ?? '-',
  ]
}

/** "OTIF report 2026-10-31 to 2026-11-06.pdf" */
export const otifReportFileName = (from: string, to: string) => `OTIF report ${from} to ${to}.pdf`

/** The report details, as label / value pairs. */
export function reportDetails(input: Pick<OtifReportInput, 'from' | 'to' | 'basisLabel' | 'filters' | 'file' | 'savedReport'>): [string, string][] {
  const saved = input.file.savedAt
    ? new Date(input.file.savedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'unknown'
  const report = input.savedReport
  return [
    ['Dates', `${pdfDate(input.from)} to ${pdfDate(input.to)}`],
    ...(report
      ? ([['Saved report', `${report.name}, saved by ${report.savedByName} on ${new Date(report.savedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`]] as [string, string][])
      : []),
    ['Orders counted by', input.basisLabel],
    ['Department', input.filters.department ?? 'All departments'],
    ['Relation Manager', input.filters.relationManager ?? 'Everyone'],
    ['Delay', input.filters.bucket ?? 'All orders'],
    ['Source file', `${input.file.name} (sheet ${input.file.sheet}), saved ${saved}`],
  ]
}

export async function downloadOtifPdf(input: OtifReportInput): Promise<void> {
  const doc = await renderOtifPdf(input, await loadLogo())
  doc.save(otifReportFileName(input.from, input.to))
}

/** The report as a jsPDF document, not yet saved. */
export async function renderOtifPdf(input: OtifReportInput, logo?: string | null) {
  const { default: jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).default
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 14
  const GAP = 9
  const COL = (W - 2 * M - GAP) / 2
  const week = `${pdfDate(input.from)} to ${pdfDate(input.to)}`
  const generatedAt = new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  const s = input.summary

  /** A small uppercase maroon label with a hairline under it, across `width` from `x`. */
  const sectionLabel = (text: string, x: number, y: number, width = W - 2 * M) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.5)
    doc.setTextColor(...INK)
    doc.text(text.toUpperCase(), x, y, { charSpace: 0.35 })
    doc.setDrawColor(...RULE)
    doc.setLineWidth(0.2)
    doc.line(x, y + 1.8, x + width, y + 1.8)
  }
  const tableStyle = {
    theme: 'grid' as const,
    styles: { font: 'helvetica', fontSize: 7.8, cellPadding: 1.9, textColor: INK, lineColor: RULE, lineWidth: 0.15, overflow: 'linebreak' as const, valign: 'middle' as const },
    headStyles: { fillColor: BRAND, textColor: WHITE, fontStyle: 'bold' as const, fontSize: 7.6, lineColor: BLUSH_LINE },
    alternateRowStyles: { fillColor: [252, 252, 253] as RGB },
  }
  /** A bar in a table cell, `share` of its width (0-100), in `colour`. */
  const bar = (cell: { x: number; y: number; width: number; height: number }, share: number, colour: RGB) => {
    const w = cell.width - 4
    const h = 2.4
    const x = cell.x + 2
    const y = cell.y + (cell.height - h) / 2
    doc.setFillColor(...BAR_BG)
    doc.rect(x, y, w, h, 'F')
    if (share > 0) {
      doc.setFillColor(...colour)
      doc.rect(x, y, (w * Math.min(100, share)) / 100, h, 'F')
    }
  }

  /* ----- letterhead ----- */
  const top = 12
  if (logo) {
    try {
      doc.addImage(logo, 'PNG', M, top, 16, 16)
    } catch {
      /* drawn without the logo */
    }
  }
  const tx = logo ? M + 20 : M
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...INK)
  doc.text('ONEDESK CRM  ·  OTIF ANALYTICS', tx, top + 3.5, { charSpace: 0.4 })
  doc.setFontSize(21)
  doc.setTextColor(...INK)
  doc.text('OTIF Delivery Report', tx, top + 11.5)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(...MUTED)
  doc.text(input.savedReport ? 'On-time in-full delivery for the chosen dates, from a saved OTIF report' : 'On-time in-full delivery for the chosen dates, from the OTIF-SCORE file', tx, top + 16.5)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...INK)
  doc.text('REPORT DATES', W - M, top + 3.5, { align: 'right', charSpace: 0.4 })
  doc.setFontSize(12)
  doc.setTextColor(...INK)
  doc.text(week, W - M, top + 10, { align: 'right' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(...MUTED)
  doc.text(`Generated ${generatedAt}`, W - M, top + 14.5, { align: 'right' })
  doc.text(`by ${input.generatedBy}`, W - M, top + 18.5, { align: 'right' })

  doc.setDrawColor(...BRAND)
  doc.setLineWidth(0.6)
  doc.line(M, top + 22, W - M, top + 22)

  /* ----- report details ----- */
  let y = top + 30
  sectionLabel('Report details', M, y)
  const details = reportDetails(input)
  const detailRows: string[][] = []
  for (let i = 0; i < details.length; i += 2) detailRows.push([details[i][0], details[i][1], details[i + 1]?.[0] ?? '', details[i + 1]?.[1] ?? ''])
  autoTable(doc, {
    startY: y + 4,
    body: detailRows,
    margin: { left: M, right: M },
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.2, textColor: INK, lineColor: RULE, lineWidth: 0.15 },
    columnStyles: {
      0: { fillColor: LABEL_BG, textColor: MUTED, cellWidth: 44 },
      1: { fontStyle: 'bold' },
      2: { fillColor: LABEL_BG, textColor: MUTED, cellWidth: 44 },
      3: { fontStyle: 'bold' },
    },
  })
  y = lastY() + 9

  /* ----- at a glance ----- */
  sectionLabel('At a glance', M, y)
  y += 5
  const tiles: { label: string; value: string; colour: RGB }[] = [
    { label: 'OTIF score', value: pdfPct(s.totalPOs ? s.otifPercentage : null), colour: pctColour(s.totalPOs ? s.otifPercentage : null) },
    { label: 'Total POs', value: s.totalPOs.toLocaleString('en-IN'), colour: INK },
    { label: 'On time and in full (OTIF YES)', value: s.onTimeCount.toLocaleString('en-IN'), colour: GOOD },
    { label: 'Not OTIF (OTIF NO)', value: s.lateCount.toLocaleString('en-IN'), colour: BAD },
  ]
  const boxW = (W - 2 * M - 3 * 4) / 4
  tiles.forEach((t, i) => {
    const x = M + i * (boxW + 4)
    doc.setFillColor(...WHITE)
    doc.setDrawColor(...BRAND)
    doc.setLineWidth(0.2)
    doc.roundedRect(x, y, boxW, 17, 1.5, 1.5, 'FD')
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(...MUTED)
    doc.text(t.label.toUpperCase(), x + 3.5, y + 5.5, { charSpace: 0.2 })
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(15)
    doc.setTextColor(...t.colour)
    doc.text(t.value, x + 3.5, y + 13.2)
  })
  y += 17 + 4.5
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.8)
  doc.setTextColor(...MUTED)
  doc.text('OTIF % = orders the sheet marks OTIF Score YES / all orders in these dates. Late = the orders marked NO.', M, y)
  y += 8

  /** Two tables side by side under their labels; returns the y below the taller one. */
  const pair = (
    left: { title: string; head: string[]; body: RowInput[]; draw?: (col: number, row: number, cell: { x: number; y: number; width: number; height: number }) => void; paint?: (col: number, row: number) => RGB | null; widths?: Record<number, number> },
    right: typeof left,
    startY: number
  ) => {
    let y0 = startY
    // Keep the two tables together: a pair that would not fit below goes to the next page whole.
    const rowsTall = Math.max(left.body.length, right.body.length, 1)
    const needed = 4 + 7.5 + rowsTall * 6.9
    if (y0 + needed > H - 16 && y0 > 30) {
      doc.addPage()
      y0 = 22
    }
    const ends: number[] = []
    ;[left, right].forEach((t, i) => {
      const x = i === 0 ? M : M + COL + GAP
      sectionLabel(t.title, x, y0, COL)
      const columnStyles: Record<number, { halign?: 'right'; cellWidth?: number }> = {}
      t.head.forEach((_, c) => {
        if (c > 0) columnStyles[c] = { halign: 'right' }
      })
      for (const [c, w] of Object.entries(t.widths ?? {})) columnStyles[Number(c)] = { ...columnStyles[Number(c)], cellWidth: w }
      autoTable(doc, {
        ...tableStyle,
        startY: y0 + 4,
        head: [t.head],
        body: t.body.length ? t.body : [[{ content: 'Nothing in these dates.', colSpan: t.head.length, styles: { textColor: MUTED, fontStyle: 'italic', halign: 'left' } }]],
        margin: { left: x, right: i === 0 ? W - M - COL : M, top: 22, bottom: 16 },
        tableWidth: COL,
        columnStyles,
        didParseCell: (data) => {
          if (data.section !== 'body' || !t.paint || !t.body.length) return
          const colour = t.paint(data.column.index, data.row.index)
          if (colour) {
            data.cell.styles.textColor = colour
            data.cell.styles.fontStyle = 'bold'
          }
        },
        didDrawCell: (data) => {
          if (data.section === 'body' && t.draw && t.body.length) t.draw(data.column.index, data.row.index, data.cell)
        },
      })
      ends.push(lastY())
    })
    return Math.max(...ends) + 9
  }

  /* ----- delay buckets (with how many customers, 28 Nov 2026) and departments ----- */
  const departments = Object.entries(s.byCategory).sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
  const customers = customersByBucket(input.rows)
  y = pair(
    {
      title: 'Delay buckets',
      head: ['Delay', 'Orders', 'Customers', 'Share', ''],
      body: [
        ...input.buckets.map((b) => [b.bucket, b.count.toLocaleString('en-IN'), (customers.byBucket[b.bucket] ?? 0).toLocaleString('en-IN'), pdfPct(s.totalPOs ? b.percentage : null), '']),
        [{ content: 'All orders', styles: { fontStyle: 'bold' } }, { content: input.rows.length.toLocaleString('en-IN'), styles: { fontStyle: 'bold' } }, { content: customers.total.toLocaleString('en-IN'), styles: { fontStyle: 'bold' } }, '', ''],
      ],
      widths: { 4: 32 },
      draw: (col, row, cell) => {
        if (col === 4 && row < input.buckets.length) bar(cell, input.buckets[row].percentage, BUCKET_COLOURS[input.buckets[row].bucket] ?? MUTED)
      },
    },
    {
      title: 'Departments',
      head: ['Department', 'Orders', 'OTIF YES', 'OTIF NO', 'OTIF %'],
      body: departments.map(([name, d]) => [name, String(d.total), String(d.onTime), String(d.total - d.onTime), pdfPct(d.pct)]),
      paint: (col, row) => (col === 4 ? pctColour(departments[row][1].pct) : null),
    },
    y
  )

  /* ----- delay by department: orders and customers per band for Label, Laminates and Sleeves (28 Nov 2026) ----- */
  {
    const split = delayByDepartment(input.rows, input.buckets.map((b) => b.bucket))
    const rowsTall = split.bands.length + 1
    if (y + 4 + 15 + rowsTall * 6.9 > H - 16) {
      doc.addPage()
      y = 22
    }
    sectionLabel('Delay by department (orders · customers)', M, y)
    const head1 = [
      { content: 'Delay', rowSpan: 2, styles: { valign: 'bottom' as const } },
      ...split.departments.map((d) => ({ content: d, colSpan: 2, styles: { halign: 'center' as const } })),
      { content: 'All departments', colSpan: 2, styles: { halign: 'center' as const } },
    ]
    const head2 = [...split.departments, 'all'].flatMap(() => ['Orders', 'Customers']).map((content) => ({ content, styles: { halign: 'right' as const } }))
    const cells = (line: { orders: number; customers: number }) => [line.orders.toLocaleString('en-IN'), line.customers.toLocaleString('en-IN')]
    autoTable(doc, {
      ...tableStyle,
      startY: y + 4,
      head: [head1, head2],
      body: split.bands.map((b) => [b.bucket, ...b.byDepartment.flatMap(cells), ...cells(b.all)]),
      foot: [['All orders', ...split.total.byDepartment.flatMap(cells), ...cells(split.total.all)]],
      footStyles: { fillColor: BLUSH, textColor: INK, fontStyle: 'bold', lineColor: BLUSH_LINE, halign: 'right' },
      margin: { left: M, right: M, top: 22, bottom: 16 },
      columnStyles: Object.fromEntries(Array.from({ length: split.departments.length * 2 + 2 }, (_, i) => [i + 1, { halign: 'right' as const }])),
      didParseCell: (data) => {
        if (data.section === 'foot' && data.column.index === 0) data.cell.styles.halign = 'left'
      },
    })
    y = lastY() + 9
  }

  /* ----- Relation Managers and the last 12 weeks ----- */
  y = pair(
    {
      title: 'By Relation Manager',
      head: ['Relation Manager', 'Orders', 'OTIF YES', 'OTIF NO', 'OTIF %'],
      body: input.managers.map((m) => [m.name, String(m.total), String(m.yes), String(m.no), pdfPct(m.pct)]),
      paint: (col, row) => (col === 4 ? pctColour(input.managers[row].pct) : null),
    },
    {
      title: `Last ${input.trend.length} weeks (by ${input.basisLabel})`,
      head: ['Week (Saturday to Friday)', 'Orders', 'OTIF YES', 'OTIF %', ''],
      body: input.trend.map((t) => {
        const end = new Date(Date.parse(`${t.start}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10)
        return [`${pdfDate(t.start)} to ${pdfDate(end)}`, String(t.total), String(t.yes), pdfPct(t.pct), '']
      }),
      widths: { 0: 52, 4: 26 },
      paint: (col, row) => (col === 3 ? pctColour(input.trend[row].pct) : null),
      draw: (col, row, cell) => {
        if (col === 4) bar(cell, input.trend[row].pct ?? 0, pctColour(input.trend[row].pct))
      },
    },
    y
  )

  /* The order-by-order list was taken out (28 Nov 2026, the user: "simple and minimal"): the report ends
     with the counts above; the orders themselves stay on the OTIF page. */
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.6)
  doc.setTextColor(...MUTED)
  doc.text('Customers: different customer names with an order in that delay band (a customer with orders in two bands counts in both). Each order is listed on the OTIF page.', M, Math.min(y, H - 18))

  /* ----- running header (pages 2+) and footer (every page) ----- */
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    if (p > 1) {
      if (logo) {
        try {
          doc.addImage(logo, 'PNG', M, 6, 6, 6)
        } catch {
          /* no logo */
        }
      }
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(8)
      doc.setTextColor(...INK)
      doc.text('OTIF Delivery Report', logo ? M + 8 : M, 10.3)
      doc.setFont('helvetica', 'normal')
      doc.setTextColor(...MUTED)
      doc.text(`${week}  ·  by ${input.basisLabel}`, W - M, 10.3, { align: 'right' })
      doc.setDrawColor(...BRAND)
      doc.setLineWidth(0.3)
      doc.line(M, 13.5, W - M, 13.5)
    }
    doc.setDrawColor(...RULE)
    doc.setLineWidth(0.2)
    doc.line(M, H - 10, W - M, H - 10)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(...MUTED)
    doc.text(`OneDesk CRM  ·  OTIF report  ·  ${week}  ·  Generated ${generatedAt}  ·  Internal, for management use`, M, H - 6)
    doc.text(`Page ${p} of ${pages}`, W - M, H - 6, { align: 'right' })
  }

  return doc
}
