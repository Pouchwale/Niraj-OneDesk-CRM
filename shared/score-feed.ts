/**
 * The scores sent to the other app (1 Dec 2026, the user's request): that app
 * adds its own CAPA and FMS scores and works out the final score. The CRM is
 * on the office network only, so it sends; nothing is read from that app.
 *
 * One message is one week, month or year, whole: the other app replaces what it
 * holds for that period. Only periods with the weightage (from 28 Nov 2026) are
 * sent. The guide for its developer is docs/SCORES_API.md.
 */

import type { PeriodKind, ScoreModule } from '../src/lib/score-history'

export const SCORE_FEED_ROUTE = '/api/score-feed'
export const SCORE_FEED_VERSION = 1

/**
 * scored       the CRM has a score
 * no_score     nothing to score that period: counts as 0 for its weight
 * switched_off the module is off for this person: counts as 0 for its weight
 * external     CAPA and FMS: the other app has the score, the CRM does not
 */
export type FeedItemStatus = 'scored' | 'no_score' | 'switched_off' | 'external'

export interface FeedItem {
  item: ScoreModule | 'capa' | 'fms'
  label: string
  group: string
  /** Its share of the whole final score, in percent; a person's weights add up to 100. */
  weight: number
  status: FeedItemStatus
  /** 0 to 100 (Quotations can be above 100), not rounded; null unless scored. */
  score: number | null
  /** The same in minus scoring (score less 100, two decimals), to show only. */
  minusScore: number | null
  /** What to count: the score, or 0 for no_score and switched_off; null for external. */
  countedScore: number | null
  /** weight × countedScore / 100, not rounded; null for external. */
  points: number | null
}

export interface FeedPerson {
  /** The same code as in the GPP User Master ("GP3.639"); null when the account is not linked to one. */
  employeeCode: string | null
  crmId: string
  name: string
  team: string | null
  plan: {
    id: string
    name: string
    /** weighted: add up the items. capa_deduction: 100 less `deductionPerCapa` for each CAPA, never below 0; no items. */
    type: 'weighted' | 'capa_deduction'
    deductionPerCapa: number | null
  }
  items: FeedItem[]
  /** The weights the CRM has scores for, and those the other app fills (CAPA, FMS). */
  crmWeight: number
  externalWeight: number
  /** The points of the CRM's items added up, not rounded. */
  crmPoints: number
  /** The CRM's own final score, with CAPA and FMS as 0 (one decimal): to check the figures arrived right, not the final score. */
  checkScore: number
}

export interface FeedPeriod {
  /** "week:2026-11-28" (its Saturday), "month:2026-12", "year:2027". */
  id: string
  kind: PeriodKind
  key: string
  start: string
  end: string
  /** open: still changing, not final. locked: final, unless the administrator works it out again. */
  status: 'open' | 'locked'
  lockedAt: string | null
}

export interface ScoresMessage {
  version: typeof SCORE_FEED_VERSION
  source: 'onedesk-crm'
  type: 'scores'
  /** Always goes up: a message with a lower one is older. */
  sequence: number
  sentAt: string
  /** Changes whenever anything in `period` or `people` changes. */
  revision: string
  period: FeedPeriod
  people: FeedPerson[]
}

/** Checks the address and the key; carries no scores and is never saved. */
export interface TestMessage {
  version: typeof SCORE_FEED_VERSION
  source: 'onedesk-crm'
  type: 'test'
  sequence: number
  sentAt: string
  revision: string
}

/** What the administrator sees: never the key. */
export interface ScoreFeedStatus {
  /** off: no key or no address yet. problem: the saved ones cannot be read. on: sending. */
  state: 'off' | 'problem' | 'on'
  url: string | null
  /** The key's last four characters, and when and by whom it was made. */
  key: { end: string; madeAt: string; madeBy: string } | null
  /** The other app took this key and refused a wrong one, since the server started. */
  connected: boolean
  running: boolean
  lastTriedAt: string | null
  /** The last time every period was up to date there. */
  lastOkAt: string | null
  /** Why the last try failed, to show; null when it worked. */
  error: string | null
  accepted: number
  waiting: number
  /** People with a plan but no employee code: the other app cannot match them. */
  notLinked: string[]
  /** Coordinators with no weightage plan: not sent. */
  noPlan: string[]
}

/** The answer to making a key: the only time the key itself is sent to the browser. */
export interface ScoreFeedKey {
  key: string
  status: ScoreFeedStatus
}
