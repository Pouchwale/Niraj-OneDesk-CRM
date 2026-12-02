/**
 * Robi's proof checks: two of each day's tasks, picked at random when the plan
 * is made, ask for a screenshot of the call, email or meeting the moment the
 * coordinator logs it. They have ten minutes; the team leader or the
 * administrator reviews what they send.
 *
 * A follow-up logged with the mode "Other" has nothing to screenshot, so it is
 * never asked about; its check goes to another task that day (1 Dec 2026).
 */

import type { Followup, ProofRequest } from '@/lib/types'
import {
  enteredAt,
  entityKeyOf,
  isExtraItem,
  raisedByFollowup,
  workCountsFrom,
  workLog,
  type CustomerOf,
  type DailyPlan,
  type ResolvedPlan,
} from './daily-plan'

export const PROOFS_PER_DAY = 2
export const PROOF_MINUTES = 10

/** Two of the day's tasks, at random. */
export function pickProofTasks(items: { taskId: string }[], count = PROOFS_PER_DAY): string[] {
  const ids = items.map((i) => i.taskId)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  return ids.slice(0, count)
}

export const proofIdFor = (date: string, taskId: string) => `proof:${date}:${taskId}`

/** A fixed shuffle per day, so every screen picks the same stand-in. */
const shuffleKey = (date: string, taskId: string) => {
  let h = 2166136261
  for (const ch of `${date}|${taskId}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h >>> 0
}

/** A follow-up with something to screenshot: any mode but "Other". */
const canBeProved = (f: Followup) => f.mode !== 'other'

/**
 * The follow-ups that count as each task's work, by task id, oldest first:
 * the same ones that mark it done (resolvePlan).
 */
export function taskWork(
  stored: DailyPlan,
  resolved: ResolvedPlan,
  followups: Followup[],
  customerOf?: CustomerOf
): Map<string, Followup[]> {
  const log = workLog(followups, stored.userId, customerOf)
  const from = workCountsFrom(stored)
  const work = new Map<string, Followup[]>()
  for (const item of resolved.items) {
    const key = entityKeyOf(item)
    if (!key) continue
    const raisedBy = raisedByFollowup(item)
    work.set(item.taskId, (log.get(customerOf?.(key) ?? key) ?? []).filter((f) => f.id !== raisedBy && enteredAt(f) >= from))
  }
  return work
}

/**
 * The tasks that carry today's proof checks. A picked task that ended without
 * a call - set aside, paid, handed to someone else - can never be proved, so
 * another task on the plan stands in for it, chosen by a fixed shuffle of the
 * day: asked when it is done, or at once if it already is. Since
 * 7 Oct 2026; before, such a day simply had one check fewer.
 *
 * Since 1 Dec 2026 a task done only by "Other" follow-ups is replaced the same
 * way. Its stand-in is a task not yet done at that moment, so saving an
 * "Other" does not bring up the proof screen for an earlier call; an earlier
 * one is asked about only when nothing else is left.
 */
export function proofTasksFor(
  stored: DailyPlan,
  resolved: ResolvedPlan,
  asked: Set<string>,
  /** Each task's follow-ups (taskWork); without them no task counts as "Other". */
  work: Map<string, Followup[]> = new Map()
): Set<string> {
  const target = Math.min(PROOFS_PER_DAY, (stored.proofTaskIds ?? []).length)
  const items = resolved.items.filter((i) => !isExtraItem(i))
  const onlyOther = new Set(
    items
      .filter((i) => i.status === 'done' && work.get(i.taskId)?.length && !work.get(i.taskId)!.some(canBeProved))
      .map((i) => i.taskId)
  )
  const ended = (i: { taskId: string; status: string }) =>
    i.status === 'closed' || i.status === 'moved' || onlyOther.has(i.taskId)
  // The latest of them. A task proved before it comes last as a stand-in; one
  // still open then keeps its place once it is done, so the choice holds.
  const otherAt = [...onlyOther].map((id) => enteredAt(work.get(id)![0])).sort().at(-1) ?? ''
  const doneBefore = (taskId: string) => {
    const first = work.get(taskId)?.find(canBeProved)
    return first && enteredAt(first) < otherAt ? 1 : 0
  }
  const chosen = new Set<string>()
  // Whatever was already asked counts, whatever happened since.
  for (const i of items) if (asked.has(proofIdFor(stored.date, i.taskId))) chosen.add(i.taskId)
  for (const id of stored.proofTaskIds ?? []) {
    // An "Other" changed to a call after its stand-in was asked is not a third check.
    if (chosen.size >= target) break
    const item = items.find((i) => i.taskId === id)
    if (item && !ended(item)) chosen.add(id)
  }
  const spare = items
    .filter((i) => !chosen.has(i.taskId) && !ended(i) && !(stored.proofTaskIds ?? []).includes(i.taskId))
    // A fixed order: preferring tasks still to do would move the stand-in the
    // moment it was done, and nothing would ever be asked.
    .sort(
      (a, b) =>
        doneBefore(a.taskId) - doneBefore(b.taskId) || shuffleKey(stored.date, a.taskId) - shuffleKey(stored.date, b.taskId)
    )
  for (const i of spare) {
    if (chosen.size >= target) break
    chosen.add(i.taskId)
  }
  return chosen
}

/**
 * The proof requests a coordinator's plan now owes: a proof task that has
 * been done and has not been asked about yet. The follow-up to prove is the
 * coordinator's latest on that customer that day, leaving out "Other".
 */
export function proofRequestsDue(
  stored: DailyPlan,
  resolved: ResolvedPlan,
  followups: Followup[],
  existing: { id: string }[],
  customerOf?: CustomerOf,
  now: Date = new Date()
): ProofRequest[] {
  if ((stored.proofTaskIds ?? []).length === 0) return []
  const asked = new Set(existing.map((r) => r.id))
  const work = taskWork(stored, resolved, followups, customerOf)
  const picked = proofTasksFor(stored, resolved, asked, work)

  return resolved.items
    .filter((item) => picked.has(item.taskId) && item.status === 'done' && !asked.has(proofIdFor(stored.date, item.taskId)))
    .map((item) => {
      const followup = work.get(item.taskId)?.filter(canBeProved).at(-1)
      return {
        id: proofIdFor(stored.date, item.taskId),
        coordinatorId: stored.userId,
        date: stored.date,
        taskId: item.taskId,
        entityType: item.entityType ?? 'company',
        entityId: item.entityId ?? '',
        entityName: item.entityName ?? 'Account',
        followupId: followup?.id ?? null,
        requestedAt: now.toISOString(),
        dueAt: new Date(now.getTime() + PROOF_MINUTES * 60_000).toISOString(),
        status: 'pending' as const,
      }
    })
}
