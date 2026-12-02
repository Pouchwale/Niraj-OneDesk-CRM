/**
 * The messages for the other app (shared/score-feed.ts), worked out with the
 * same code as the Final score page: the same module switches, the same people
 * and the same weightage, so a score cannot differ from the one on screen.
 */

import { createHash } from 'node:crypto'
import { scoreModulesOff, type ModuleAccess } from '../../../shared/module-access'
import type { FeedItem, FeedPeriod, FeedPerson } from '../../../shared/score-feed'
import { STAFF_LINKS } from '../../../shared/staff-links'
import { portalCoordinatorName } from '../../../shared/staff-names'
import { minusScore } from '../../../src/lib/minus-score'
import { markSwitchedOff, type PeriodScores } from '../../../src/lib/score-history'
import { weightedFinalOf, weightItemLabel } from '../../../src/lib/weightage'

export interface FeedAccount {
  id: string
  full_name: string
  role: string
  module?: string | null
  disabled?: boolean
}

export interface FeedContent {
  period: FeedPeriod
  people: FeedPerson[]
  revision: string
}

const CODES = new Map(STAFF_LINKS.filter((l) => l.accountId).map((l) => [l.accountId!, l.code]))
const round2 = (n: number) => Math.round(n * 100) / 100
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** The people the Final score page lists: today's coordinators, and anyone in the history who has left since; nobody switched off. */
function peopleOf(period: PeriodScores, roster: readonly FeedAccount[]): { id: string; name: string; team: string | null }[] {
  const out = new Map(roster.filter((u) => u.role === 'coordinator' && !u.disabled).map((u) => [u.id, { id: u.id, name: u.full_name, team: u.module ?? null }]))
  const disabled = new Set(roster.filter((u) => u.disabled).map((u) => u.id))
  for (const e of period.entries) {
    if (!out.has(e.coordinatorId) && !disabled.has(e.coordinatorId)) out.set(e.coordinatorId, { id: e.coordinatorId, name: portalCoordinatorName(e.name), team: null })
  }
  return [...out.values()]
}

/** One period as it is sent, and the coordinators it leaves out for having no plan; null for a period without the weightage. */
export function feedContent(raw: PeriodScores, roster: readonly FeedAccount[], access: readonly ModuleAccess[]): { content: FeedContent; noPlan: string[] } | null {
  if (!raw.weighting) return null
  const [period] = markSwitchedOff([raw], (id) => scoreModulesOff(access, id), [...new Set(access.map((a) => a.coordinatorId))])
  const noPlan: string[] = []
  const people: FeedPerson[] = []
  for (const person of peopleOf(period, roster)) {
    const final = weightedFinalOf(period, person.id)
    if (!final.plan || final.score === null) {
      noPlan.push(person.name)
      continue
    }
    const items = final.parts.map((part): FeedItem => {
      const external = part.item === 'capa' || part.item === 'fms'
      const off = period.entries.some((e) => e.coordinatorId === person.id && e.module === part.item && e.na)
      const counted = external ? null : part.value ?? 0
      return {
        item: part.item,
        label: weightItemLabel(part.item),
        group: part.group,
        weight: part.share,
        status: external ? 'external' : part.value !== null ? 'scored' : off ? 'switched_off' : 'no_score',
        score: part.value,
        minusScore: part.value === null ? null : minusScore(round2(part.value), 2),
        countedScore: counted,
        points: counted === null ? null : (part.share * counted) / 100,
      }
    })
    const weightOf = (external: boolean) => round2(items.filter((i) => (i.status === 'external') === external).reduce((a, i) => a + i.weight, 0))
    people.push({
      employeeCode: CODES.get(person.id) ?? null,
      crmId: person.id,
      name: person.name,
      team: person.team ?? final.plan.team ?? null,
      plan: {
        id: final.plan.id,
        name: portalCoordinatorName(final.plan.name),
        type: final.plan.capaDeduction ? 'capa_deduction' : 'weighted',
        deductionPerCapa: final.plan.capaDeduction ?? null,
      },
      items,
      crmWeight: weightOf(false),
      externalWeight: weightOf(true),
      crmPoints: items.reduce((a, i) => a + (i.points ?? 0), 0),
      checkScore: final.score,
    })
  }
  people.sort((a, b) => byText(a.crmId, b.crmId))
  const about: FeedPeriod = { id: raw.id, kind: raw.kind, key: raw.key, start: raw.start, end: raw.end, status: raw.lockedAt ? 'locked' : 'open', lockedAt: raw.lockedAt }
  const revision = createHash('sha256').update(JSON.stringify([about, people])).digest('hex')
  return { content: { period: about, people, revision }, noPlan: noPlan.sort(byText) }
}
