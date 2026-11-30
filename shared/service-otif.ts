/**
 * The Service score's Total POs, from OTIF. Since 24 Nov 2026 (the user's
 * rule, for every month) a coordinator's number for a month is the number of
 * different production orders (PO No.) in the OTIF-SCORE file that closed
 * that month (PO Closed Date) under that coordinator as Relation Manager; it
 * was the number of different customers from 16 Nov 2026. Nobody types it.
 * The mails stay every Service record of the coordinator in the period, and
 * the score is still (points ÷ the number) × 10: mails are not matched to POs.
 * Since 30 Nov 2026 that is only for POs closed before November 2026; later
 * ones are scored PO by PO (SERVICE_PO_RULE_FROM, below).
 *
 * The names below still say "customers" (OtifCustomerCounts and so on) so the
 * score history, the server and the screen keep reading the same field.
 */

import type { OtifLiveRow } from './otif-reports'
import { poKey } from './service-po'

export const SERVICE_OTIF_ROUTE = '/api/service-otif'

/** The first month whose Total Customers comes from OTIF (yyyy-mm): every month (16 Nov 2026), so no typed number is used. */
export const OTIF_CUSTOMERS_FROM = '0000-01'

/** month (yyyy-mm) → coordinator id → different POs closed. */
export type OtifCustomerCounts = Record<string, Record<string, number>>

/**
 * The Service score by PO (30 Nov 2026, the user's rule;
 * src/lib/service-po-score.ts) is for POs closed from this day. Earlier
 * months keep the points formula above.
 */
export const SERVICE_PO_RULE_FROM = '2026-11-01'

/** The first Saturday-to-Friday week scored by PO, its 31 October included (the user's choice). */
export const SERVICE_PO_RULE_FIRST_WEEK = '2026-10-31'

/**
 * Emails that also count for another coordinator's POs, from
 * SERVICE_PO_RULE_FROM (21 Nov 2026, the user's choice): Aniketa Jadav
 * (coord-6) mailed Disha Acharya's customers before Disha took over. They
 * stay recorded under Aniketa.
 */
export const SERVICE_MAILS_COUNT_FOR: readonly { from: string; to: string }[] = [{ from: 'coord-6', to: 'user-mu6lihq4-pcxcy' }]

/** One PO closed in OTIF under a CRM coordinator, from SERVICE_PO_RULE_FIRST_WEEK on. */
export interface ServicePo {
  /** As compared (poKey). */
  poNo: string
  coordinatorId: string
  customer: string | null
  /** PO Closed Date, yyyy-mm-dd. */
  closed: string
  /** PO Due Date (Production Order Due Date). */
  due: string | null
  /** The inventory app's PO RFD Date, as the CRM last saw it while the PO was open. */
  rfd: string | null
}

/** The closed POs the Service score matches emails against, each once; the RFD dates are added after. */
export function closedServicePos(
  rows: readonly Pick<OtifLiveRow, 'poNo' | 'poClosedDate' | 'poDueDate' | 'customerName' | 'relationManager'>[],
  coordinatorOf: (relationManager: string | null) => string | null
): ServicePo[] {
  const out = new Map<string, ServicePo>()
  for (const r of rows) {
    if (!r.poClosedDate || r.poClosedDate < SERVICE_PO_RULE_FIRST_WEEK) continue
    const poNo = poKey(r.poNo)
    const coordinatorId = coordinatorOf(r.relationManager)
    if (!poNo || !coordinatorId) continue
    const key = `${coordinatorId}|${poNo}`
    if (!out.has(key)) out.set(key, { poNo, coordinatorId, customer: r.customerName, closed: r.poClosedDate, due: r.poDueDate, rfd: null })
  }
  return [...out.values()]
}

export interface OtifCustomerTally {
  counts: OtifCustomerCounts
  /** The same by week: the week's Saturday (yyyy-mm-dd, Saturday to Friday) → coordinator id → different POs closed. */
  weeks: OtifCustomerCounts
  /** month → Relation Manager as the file writes it ("(blank)" when empty) → POs, for names that are no CRM coordinator. */
  unmatched: Record<string, Record<string, number>>
}

export interface ServiceOtifResponse {
  /** Whether the OTIF file is set up on the server (EXCEL_OTIF_PATH). */
  configured: boolean
  /** Why the file could not be read, when it could not. */
  error: string | null
  /** When the server last read the file, and when the file was last saved. */
  readAt: string | null
  fileModifiedAt: string | null
  counts: OtifCustomerCounts | null
  /** By week (its Saturday), for the Service score of a week. */
  weeks: OtifCustomerCounts | null
  unmatched: OtifCustomerTally['unmatched'] | null
  /** The closed POs from SERVICE_PO_RULE_FIRST_WEEK on, for the score by PO. */
  pos: ServicePo[] | null
}

/** The Saturday starting the company week (Saturday to Friday) a day falls in. */
export function saturdayOf(day: string): string {
  const t = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
  const back = (new Date(t).getUTCDay() + 1) % 7
  return new Date(t - back * 86_400_000).toISOString().slice(0, 10)
}

/** A customer name as compared: case and spacing aside. */
export const customerKey = (name: string) => name.trim().replace(/\s+/g, ' ').toUpperCase()

/** A PO number as compared: case and spacing aside. */
export const poNumberKey = (po: string) => po.trim().replace(/\s+/g, ' ').toUpperCase()

/**
 * Each coordinator's different POs closed per month (from `from` on), by PO
 * Closed Date. `coordinatorOf` turns the file's Relation Manager into a CRM
 * coordinator id (null when it is nobody's); orders still open (no closed
 * date) or with no PO number are not counted, and a PO on several lines of
 * the file counts once.
 */
export function countOtifCustomers(
  rows: readonly Pick<OtifLiveRow, 'poNo' | 'poClosedDate' | 'relationManager'>[],
  coordinatorOf: (relationManager: string | null) => string | null,
  from: string = OTIF_CUSTOMERS_FROM
): OtifCustomerTally {
  const seen = new Map<string, Set<string>>()
  const weekly = new Map<string, Set<string>>()
  for (const r of rows) {
    if (!r.poClosedDate || !r.poNo?.trim()) continue
    const month = r.poClosedDate.slice(0, 7)
    if (month < from) continue
    const id = coordinatorOf(r.relationManager)
    const who = id ? `c|${id}` : `u|${r.relationManager?.trim() || '(blank)'}`
    const key = `${month}|${who}`
    let set = seen.get(key)
    if (!set) seen.set(key, (set = new Set()))
    set.add(poNumberKey(r.poNo))
    if (id) {
      const wk = `${saturdayOf(r.poClosedDate)}|${id}`
      let ws = weekly.get(wk)
      if (!ws) weekly.set(wk, (ws = new Set()))
      ws.add(poNumberKey(r.poNo))
    }
  }
  const weeks: OtifCustomerCounts = {}
  for (const [key, set] of weekly) {
    const [week, id] = key.split('|')
    ;(weeks[week] ??= {})[id] = set.size
  }
  const counts: OtifCustomerCounts = {}
  const unmatched: OtifCustomerTally['unmatched'] = {}
  for (const [key, set] of seen) {
    const [month, kind, ...rest] = key.split('|')
    const name = rest.join('|')
    const into = kind === 'c' ? counts : unmatched
    ;(into[month] ??= {})[name] = set.size
  }
  return { counts, weeks, unmatched }
}
