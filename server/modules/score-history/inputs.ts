/**
 * The records the score history is worked out from, gathered on the server:
 * the shared store, the saved Weekly KPI scores and today's coordinators.
 */

import type { AuthUser } from '../../../shared/auth'
import { teamDayScores } from '../../../src/features/assistant/scores'
import { attendanceLookup, kpiWeekOf, type KpiWeek, type ScoreInputs } from '../../../src/lib/score-history'
import { toLocalISODate } from '../../../src/lib/utils'
import { accountIdByPortalName, accountMatchName } from '../../../shared/staff-names'
import type { OtifCustomerCounts, ServicePo } from '../../../shared/service-otif'
import type { DataStore } from '../data/store'
import type { SnapshotStore } from '../snapshots/store'

const clean = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export function scoreInputs(
  data: DataStore,
  snapshots: SnapshotStore,
  roster: () => AuthUser[],
  now: () => Date = () => new Date(),
  /** The Service score's OTIF figures: counts by month and week, and the closed POs; null when the file is not read. */
  serviceOtif: () => { months: OtifCustomerCounts; weeks: OtifCustomerCounts; pos: ServicePo[] | null } | null = () => null
): ScoreInputs {
  const snap = data.snapshot()
  const coordinators = roster()
    .filter((u) => u.role === 'coordinator')
    .map((u) => ({ id: u.id, name: u.full_name }))
  const ids = coordinators.map((c) => c.id)

  const { scores } = teamDayScores({
    companies: snap.companies,
    overduePayments: snap.overduePayments,
    dailyPlans: snap.dailyPlans ?? [],
    followups: snap.followups,
    coordinatorIds: ids,
    today: toLocalISODate(now()),
    attendanceOf: attendanceLookup(snap.attendance ?? [], snap.robiOffDays ?? []),
  })

  // A saved KPI names people as written in the sheet: matched to today's coordinators by name
  // (the team leader's own line in the sheet is not a coordinator's score).
  // Scores saved before 30 Nov 2026 hold the old names, later ones the portal's (shared/staff-names.ts).
  const byName = new Map(coordinators.flatMap((c) => [[clean(c.name), c.id], [clean(accountMatchName(c.id, c.name)), c.id]] as [string, string][]))
  const idOf = (name: string) => {
    const portal = accountIdByPortalName(name)
    return byName.get(clean(name)) ?? (portal && ids.includes(portal) ? portal : null)
  }
  const kpiWeeks: KpiWeek[] = []
  for (const meta of snapshots.listResults()) {
    const result = snapshots.getResult(meta.id)
    if (!result) continue
    kpiWeeks.push({
      book: result.book === 'dispute' ? 'dispute' : 'regular',
      weekStart: kpiWeekOf(result.oldSavedAt, result.newSavedAt),
      generatedAt: result.generatedAt,
      rows: result.rows.map((r) => ({ coordinatorId: idOf(r.coordinatorName), kpiScore: r.kpiScore })),
    })
  }

  return {
    coordinators,
    robiDays: scores,
    kpiWeeks,
    quotations: snap.quotations ?? [],
    serviceRecords: snap.serviceRecords ?? [],
    serviceTargets: snap.serviceTargets ?? [],
    ...(() => {
      const otif = serviceOtif()
      return { serviceOtif: otif?.months ?? null, serviceOtifWeeks: otif?.weeks ?? null, servicePos: otif?.pos ?? null }
    })(),
    selfLeads: snap.selfLeads ?? [],
  }
}
