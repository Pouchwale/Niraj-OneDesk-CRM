/**
 * The Service score by PO (30 Nov 2026, the user's rule), for POs closed from
 * 1 Nov 2026 (and the whole week of 31 Oct): of the POs OTIF shows closed in
 * the period under the coordinator (PO Closed Date, Relation Manager), how
 * many had their customer emailed in time.
 *
 *   Status      PO Closed Date against PO Due Date: before = Early, the same
 *               day = On Time, after = Delay. What the coordinator typed as
 *               the status is not used.
 *   Early and   an email (a Service record on that PO with an Information
 *   On Time     Date) on or before the PO Closed Date.
 *   Delay       an email before the PO RFD Date of the inventory app's API
 *               (strictly before). With no RFD date the PO is left out for
 *               now, neither for nor against.
 *   Score       POs emailed in time / POs counted x 100.
 *
 * The email may be from an earlier week than the one the PO closed in. It has
 * to be the coordinator's own, except those in SERVICE_MAILS_COUNT_FOR.
 */

import type { DispatchStatus, ServiceRecord } from './types'
import { SERVICE_MAILS_COUNT_FOR, SERVICE_PO_RULE_FROM, type ServicePo } from '../../shared/service-otif'
import { poKey } from '../../shared/service-po'

/** In time, emailed too late, never emailed, or left out (a Delay with no RFD date, or no due date). */
export type ServicePoResult = 'in_time' | 'late' | 'no_mail' | 'left_out'

export interface ServicePoOutcome extends ServicePo {
  status: DispatchStatus | null
  /** The first Information Date of the emails that count for this PO. */
  emailedOn: string | null
  result: ServicePoResult
}

/** Closed against the PO Due Date; null with no due date. */
export function poStatus(po: Pick<ServicePo, 'closed' | 'due'>): DispatchStatus | null {
  if (!po.due) return null
  return po.closed < po.due ? 'Early' : po.closed === po.due ? 'On Time' : 'Delay'
}

type MailRecord = Pick<ServiceRecord, 'po_no' | 'coordinator_id' | 'information_date' | 'date'>

/** Who a record counts for: its coordinator, and whoever SERVICE_MAILS_COUNT_FOR adds. */
function countsFor(r: MailRecord): string[] {
  if (!r.coordinator_id) return []
  const extra = SERVICE_MAILS_COUNT_FOR.filter((m) => m.from === r.coordinator_id && r.date >= SERVICE_PO_RULE_FROM).map((m) => m.to)
  return [r.coordinator_id, ...extra]
}

/** How each PO closed in the period did (both ends included; an open end is open). */
export function servicePoOutcomes(
  records: readonly MailRecord[],
  pos: readonly ServicePo[],
  from: string | null,
  to: string | null
): ServicePoOutcome[] {
  // `${coordinator}|${po}` -> the first day its customer was emailed.
  const first = new Map<string, string>()
  for (const r of records) {
    const po = poKey(r.po_no)
    if (!po || !r.information_date) continue
    for (const id of countsFor(r)) {
      const key = `${id}|${po}`
      const held = first.get(key)
      if (!held || r.information_date < held) first.set(key, r.information_date)
    }
  }
  const resultOf = (p: ServicePo, status: DispatchStatus | null, emailedOn: string | null): ServicePoResult => {
    if (!status) return 'left_out'
    if (status === 'Delay') {
      if (!p.rfd) return 'left_out'
      if (!emailedOn) return 'no_mail'
      return emailedOn < p.rfd ? 'in_time' : 'late'
    }
    if (!emailedOn) return 'no_mail'
    return emailedOn <= p.closed ? 'in_time' : 'late'
  }
  return pos
    .filter((p) => (!from || p.closed >= from) && (!to || p.closed <= to))
    .map((p) => {
      const status = poStatus(p)
      const emailedOn = first.get(`${p.coordinatorId}|${p.poNo}`) ?? null
      return { ...p, status, emailedOn, result: resultOf(p, status, emailedOn) }
    })
}

export interface ServicePoTally {
  /** Every PO closed. */
  closed: number
  early: number
  onTime: number
  delay: number
  inTime: number
  late: number
  noMail: number
  leftOut: number
}

export const emptyServicePoTally = (): ServicePoTally => ({ closed: 0, early: 0, onTime: 0, delay: 0, inTime: 0, late: 0, noMail: 0, leftOut: 0 })

/** Each coordinator's POs added up. */
export function tallyServicePos(outcomes: readonly ServicePoOutcome[]): Map<string, ServicePoTally> {
  const out = new Map<string, ServicePoTally>()
  for (const o of outcomes) {
    let t = out.get(o.coordinatorId)
    if (!t) out.set(o.coordinatorId, (t = emptyServicePoTally()))
    t.closed++
    if (o.status === 'Early') t.early++
    else if (o.status === 'On Time') t.onTime++
    else if (o.status === 'Delay') t.delay++
    if (o.result === 'in_time') t.inTime++
    else if (o.result === 'late') t.late++
    else if (o.result === 'no_mail') t.noMail++
    else t.leftOut++
  }
  return out
}
