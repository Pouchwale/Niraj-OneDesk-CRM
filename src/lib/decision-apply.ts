/**
 * What approving a request does to the records, in one place for the browser
 * and the server (2 Dec 2026: master API keys approve on the server).
 *
 * No saving or waiting here: the browser's helpers (no-followup-api.ts,
 * rfd-marks.ts) call these and then wait for the server; the server calls them
 * inside its own data store.
 */

import { demoCompanyStore } from './demo-companies'
import { markNoFollowup, type SetAsideKind } from './no-followup'
import type { DecisionRequest, RfdDecisionKind, RfdMark, RfdMarkKind, RfdRow } from './types'

export type NoFollowupEntity = 'company' | 'overdue_payment'

/** The customer's identity in both books: the row you acted on, and its BP code. */
export interface NoFollowupTarget {
  entityType: NoFollowupEntity
  entityId: string
  bpCode: string | null
}

export const isRfdDecision = (r: Pick<DecisionRequest, 'kind'>): r is DecisionRequest & { kind: RfdDecisionKind } => r.kind.startsWith('rfd_')
export const rfdMarkKindOf = (kind: RfdDecisionKind): RfdMarkKind => kind.slice(4) as RfdMarkKind

export function markFor(line: RfdRow, kind: RfdMarkKind, note: string, by: string, approvedBy: string | null): RfdMark {
  return {
    lineId: line.id,
    kind,
    note: note.trim(),
    by,
    at: new Date().toISOString(),
    approvedBy,
    customer_name: line.customer_name,
    bp_code: line.bp_code,
    sales_order: line.sales_order,
    item_code: line.item_code,
    item_name: line.item_name,
    pending_value: line.pending_value,
    coordinator_id: line.assigned_coordinator_id,
  }
}

/** Approving a coordinator's RFD request: the mark in their name with their reason, and who approved it. */
export function applyRfdDecision(request: DecisionRequest, approverId: string): void {
  if (!isRfdDecision(request) || !request.rfdLineId) return
  const line = demoCompanyStore.rfdRows.find((r) => r.id === request.rfdLineId)
  const kind = rfdMarkKindOf(request.kind)
  const mark: RfdMark = line
    ? markFor(line, kind, request.reason, request.requestedBy, approverId)
    : {
        lineId: request.rfdLineId, kind, note: request.reason, by: request.requestedBy, at: new Date().toISOString(), approvedBy: approverId,
        customer_name: request.name, bp_code: request.bpCode, sales_order: null, item_code: null, item_name: null,
        pending_value: request.amount, coordinator_id: request.requestedBy,
      }
  demoCompanyStore.setRfdMark(mark)
}

/** Stops the follow-up and takes the balance out of what is owed, audited. Returns how many rows moved. */
export function applySetAside(target: NoFollowupTarget, actorId: string, note?: string | null, kind?: SetAsideKind | null): number {
  const fields = markNoFollowup(actorId, note, kind)
  const touched = demoCompanyStore.setNoFollowup(target.bpCode, target.entityId, actorId, note, kind ?? null)
  demoCompanyStore.addAuditEntry({
    id: `audit-${Date.now()}`,
    entity_type: target.entityType,
    entity_id: target.entityId,
    action: kind === 'dispute' ? 'set_dispute' : kind === 'export' ? 'set_export_client' : 'set_no_followup',
    actor_id: actorId,
    before: { no_followup_at: null },
    after: { ...fields, rows: touched },
    created_at: fields.no_followup_at ?? new Date().toISOString(),
  })
  return touched
}

/** Declares the whole customer bankrupt, audited. Returns how many rows moved. */
export function applyBankrupt(target: NoFollowupTarget, actorId: string, note?: string | null): number {
  const touched = demoCompanyStore.declareCustomerBankrupt(target.entityType, target.entityId, actorId, note)
  demoCompanyStore.addAuditEntry({
    id: `audit-${Date.now()}`,
    entity_type: target.entityType,
    entity_id: target.entityId,
    action: 'declare_bankrupt',
    actor_id: actorId,
    before: { bankrupt: false },
    after: { bankrupt_declared_by: actorId, bankrupt_note: note?.trim() || null, rows: touched },
    created_at: new Date().toISOString(),
  })
  return touched
}

/** Applies the request in the coordinator's name, with their reason, and records who approved it. */
export function applyApproval(request: DecisionRequest, approverId: string): void {
  const target: NoFollowupTarget = { entityType: request.entityType, entityId: request.entityId, bpCode: request.bpCode }
  if (isRfdDecision(request)) {
    // One RFD line set aside; the customer's payments are untouched.
    applyRfdDecision(request, approverId)
  } else if (request.kind === 'bankrupt') {
    applyBankrupt(target, request.requestedBy, request.reason)
  } else {
    applySetAside(target, request.requestedBy, request.reason, request.kind === 'dispute' || request.kind === 'export' ? request.kind : null)
  }
  demoCompanyStore.reviewDecisionRequest(request.id, 'approved', approverId, new Date().toISOString())
}

export function applyRejection(request: DecisionRequest, approverId: string, note: string | null): void {
  demoCompanyStore.reviewDecisionRequest(request.id, 'rejected', approverId, new Date().toISOString(), note)
}
