/**
 * Master API keys (2 Dec 2026, the user: "make the master api key where i can
 * select the multiple modules submodules like dispute approval ... and make the
 * api key accordingly by just selecting").
 *
 * The administrator makes a key in the Admin Panel by ticking submodules. Each
 * one is "read", and the approvals can also be "act" (approve or reject a
 * pending request, as the team leader does). Apps on the office network use it
 * with the X-API-Key header on /api/v1/... The user's choices: office apps only
 * (the CRM is not opened to the internet), read or act per submodule, the
 * administrator picks how long it lasts, and only approvals can be acted on.
 */

import type { DecisionRequest } from '../src/lib/types'
import type { ScoreFeedStatus } from './score-feed'

export const API_KEYS_ROUTE = '/api/api-keys'
export const API_V1_PREFIX = '/api/v1'
export const API_KEY_HEADER = 'X-API-Key'

export type ScopeAccess = 'read' | 'act'

export interface ApiScope {
  id: string
  module: string
  label: string
  /** The path it is read from, under /api/v1. */
  path: string
  /** Approvals: a pending request can be approved or rejected with "act". */
  canAct: boolean
}

export const API_SCOPES: readonly ApiScope[] = [
  { id: 'active.invoices', module: 'Active Payments', label: 'Invoices', path: '/active-payments/invoices', canAct: false },
  { id: 'active.followups', module: 'Active Payments', label: 'Follow-ups', path: '/active-payments/followups', canAct: false },
  { id: 'overdue.customers', module: 'Overdue Payments', label: 'Customers', path: '/overdue/customers', canAct: false },
  { id: 'overdue.followups', module: 'Overdue Payments', label: 'Follow-ups', path: '/overdue/followups', canAct: false },
  { id: 'overdue.dispute', module: 'Overdue Payments', label: 'Dispute approval', path: '/approvals?kind=dispute', canAct: true },
  { id: 'overdue.no_followup', module: 'Overdue Payments', label: 'No follow-up approval', path: '/approvals?kind=no_followup', canAct: true },
  { id: 'overdue.export', module: 'Overdue Payments', label: 'Export client approval', path: '/approvals?kind=export', canAct: true },
  { id: 'overdue.bankrupt', module: 'Overdue Payments', label: 'Bankrupt approval', path: '/approvals?kind=bankrupt', canAct: true },
  { id: 'rfd.lines', module: 'Ready for Dispatch', label: 'Lines', path: '/rfd/lines', canAct: false },
  { id: 'rfd.set_aside', module: 'Ready for Dispatch', label: 'Set-aside approval', path: '/approvals?kind=rfd', canAct: true },
  { id: 'quotations', module: 'Quotation Follow-up', label: 'Quotations and their follow-ups', path: '/quotations', canAct: false },
  { id: 'flexo', module: 'Flexo Quotation', label: 'Rate sheets and rates', path: '/flexo', canAct: false },
  { id: 'pre_sales', module: 'Pre Sales Analysis', label: 'Customers, orders and follow-ups', path: '/pre-sales', canAct: false },
  { id: 'service.records', module: 'Service', label: 'Records', path: '/service/records', canAct: false },
  { id: 'service.customer_updates', module: 'Service', label: 'Customer updates (open jobs)', path: '/service/customer-updates', canAct: false },
  { id: 'self_leads', module: 'Self Leads', label: 'Leads', path: '/self-leads', canAct: false },
  { id: 'robi.plans', module: 'Robi tasks', label: 'Daily plans', path: '/robi/plans', canAct: false },
  { id: 'robi.proofs', module: 'Robi tasks', label: 'Proof checks (no pictures)', path: '/robi/proofs', canAct: false },
  { id: 'scores', module: 'Scores', label: 'Final score and weightage', path: '/scores?kind=week', canAct: false },
  { id: 'staff', module: 'Staff', label: 'Staff list', path: '/staff', canAct: false },
]

export const scopeById = (id: string) => API_SCOPES.find((s) => s.id === id)

/** Which submodule a pending request belongs to. */
export function approvalScope(kind: DecisionRequest['kind']): string {
  if (kind === 'dispute') return 'overdue.dispute'
  if (kind === 'no_followup') return 'overdue.no_followup'
  if (kind === 'export') return 'overdue.export'
  if (kind === 'bankrupt') return 'overdue.bankrupt'
  return 'rfd.set_aside'
}

/** How long a key lasts: days, or null until it is removed. */
export const KEY_LIFETIMES: readonly (number | null)[] = [30, 90, 365, null]

export interface ApiKeyView {
  id: string
  name: string
  /** The key's last four characters, so it can be told apart. */
  end: string
  /** Where the CRM sends the ticked submodules; null when the app only asks. */
  url: string | null
  scopes: Record<string, ScopeAccess>
  createdAt: string
  createdBy: string
  expiresAt: string | null
  removedAt: string | null
  removedBy: string | null
  lastUsedAt: string | null
  state: 'active' | 'expired' | 'removed'
}

export interface ApiKeyRequest {
  name: string
  scopes: Record<string, ScopeAccess>
  days: number | null
  /** The other app's address; empty when it only asks. */
  url?: string | null
}

export interface ApiKeyMade {
  /** Shown this once; only its hash is kept. */
  key: string
  keys: ApiKeyView[]
}

/** How the sending to one key's app is going. */
export interface KeyFeedStatus {
  running: boolean
  lastTriedAt: string | null
  lastOkAt: string | null
  error: string | null
  /** Submodules the app has as they are now, and those still to send (scores counted apart). */
  accepted: number
  waiting: number
  /** The scores' own sending, when Scores is ticked. */
  scores: ScoreFeedStatus | null
}

export interface ApiKeyList {
  keys: ApiKeyView[]
  problem: string | null
  /** By key id, for the keys with an address. */
  feeds: Record<string, KeyFeedStatus>
}
