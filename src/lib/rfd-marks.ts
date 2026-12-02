/**
 * Setting a Ready for Dispatch line aside (19 Nov 2026, the user's request):
 * No physical quantity, Dispute, or Need to destroy - each with a reason.
 *
 * Like the payments set-asides: a coordinator asks and the team leader or the
 * administrator approves (Overview → Approvals); they themselves mark it
 * directly and can put it back. Once marked, the line leaves the RFD list, the
 * pending total and Robi's tasks, and is listed in the RFD page's own register.
 * Per line, and RFD only: the customer's other lines and payments are untouched.
 */

import { demoCompanyStore } from './demo-companies'
import { whenSaved } from './shared-data'
import { applyRfdDecision, isRfdDecision, markFor, rfdMarkKindOf } from './decision-apply'

export { applyRfdDecision, isRfdDecision, rfdMarkKindOf }
import type { DecisionRequest, RfdDecisionKind, RfdMark, RfdMarkKind, RfdRow } from './types'

export const RFD_MARK_LABEL: Record<RfdMarkKind, string> = {
  no_physical_qty: 'No physical quantity',
  dispute: 'Dispute',
  destroy: 'Need to destroy',
}

export const RFD_MARK_KINDS: RfdMarkKind[] = ['no_physical_qty', 'dispute', 'destroy']

export const rfdDecisionKind = (kind: RfdMarkKind): RfdDecisionKind => `rfd_${kind}` as RfdDecisionKind

/** The lines still to work on: everything not set aside. */
export function openRfdRows<T extends Pick<RfdRow, 'id'>>(rows: readonly T[], marks: readonly Pick<RfdMark, 'lineId'>[] = demoCompanyStore.rfdMarks): T[] {
  if (marks.length === 0) return [...rows]
  const held = new Set(marks.map((m) => m.lineId))
  return rows.filter((r) => !held.has(r.id))
}

export function rfdMarkOf(lineId: string): RfdMark | undefined {
  return demoCompanyStore.rfdMarks.find((m) => m.lineId === lineId)
}

export function pendingRfdRequest(lineId: string): DecisionRequest | undefined {
  return demoCompanyStore.decisionRequests.find((r) => r.status === 'pending' && isRfdDecision(r) && r.rfdLineId === lineId)
}

/** The team leader or administrator: marked at once, in their name. */
export async function markRfdLine(line: RfdRow, kind: RfdMarkKind, note: string, by: string): Promise<void> {
  demoCompanyStore.setRfdMark(markFor(line, kind, note, by, null))
  await whenSaved()
}

/** A coordinator: sent for approval; the line stays in the list until then. */
export async function requestRfdMark(line: RfdRow, kind: RfdMarkKind, note: string, requestedBy: string): Promise<void> {
  demoCompanyStore.addDecisionRequest({
    id: `decision-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: rfdDecisionKind(kind),
    entityType: line.anchor_type ?? 'overdue_payment',
    entityId: line.anchor_id ?? line.id,
    bpCode: line.bp_code,
    name: `${line.customer_name}${line.sales_order ? ` · SO ${line.sales_order}` : ''}`,
    amount: line.pending_value,
    reason: note.trim(),
    requestedBy,
    requestedAt: new Date().toISOString(),
    status: 'pending',
    rfdLineId: line.id,
  })
  await whenSaved()
}

/** The team leader or administrator puts the line back into the list. */
export async function clearRfdLineMark(lineId: string): Promise<void> {
  demoCompanyStore.clearRfdMark(lineId)
  await whenSaved()
}
