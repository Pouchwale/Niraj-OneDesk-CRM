import { describe, expect, it } from 'vitest'

import type { Followup } from '@/lib/types'
import { proofRefusal } from '../../../server/modules/data/operations'
import type { DailyPlan, ResolvedPlan } from './daily-plan'
import { resolvePlan } from './daily-plan'
import { PROOF_MINUTES, pickProofTasks, proofIdFor, proofRequestsDue, proofTasksFor, taskWork } from './proof'

const items = Array.from({ length: 8 }, (_, i) => ({ taskId: `t${i}`, entityType: 'company' as const, entityId: `c${i}`, entityName: `C${i}`, kind: 'stale_contact' as const, message: '' }))
const stored: DailyPlan = { userId: 'coord-1', date: '2026-10-07', items, skipped: [], createdAt: '2026-10-07T03:00:00.000Z', proofTaskIds: ['t2', 't5'] }
const resolved = (done: string[]): ResolvedPlan =>
  ({ ...stored, items: items.map((i) => ({ ...i, status: done.includes(i.taskId) ? 'done' : 'open' })) }) as unknown as ResolvedPlan
const call = (entityId: string, at: string): Followup =>
  ({ id: `fu-${entityId}`, entity_type: 'company', entity_id: entityId, coordinator_id: 'coord-1', created_at: at, followup_date: at }) as Followup

describe("Robi's proof checks", () => {
  it('picks exactly two different tasks', () => {
    const picked = pickProofTasks(items)
    expect(picked).toHaveLength(2)
    expect(new Set(picked).size).toBe(2)
  })

  it('asks only when a picked task is done, with a 10-minute deadline and the follow-up behind it', () => {
    const now = new Date('2026-10-07T06:00:00.000Z')
    const due = proofRequestsDue(stored, resolved(['t1', 't2']), [call('c2', '2026-10-07T05:59:00.000Z')], [], undefined, now)
    expect(due.map((r) => r.taskId)).toEqual(['t2'])
    expect(due[0]).toMatchObject({ followupId: 'fu-c2', status: 'pending', coordinatorId: 'coord-1' })
    expect(Date.parse(due[0].dueAt) - now.getTime()).toBe(PROOF_MINUTES * 60_000)
  })

  it('never asks twice for the same task', () => {
    const due = proofRequestsDue(stored, resolved(['t2']), [], [{ id: proofIdFor('2026-10-07', 't2') }])
    expect(due).toHaveLength(0)
  })

  const withStatus = (s: Record<string, string>): ResolvedPlan =>
    ({ ...stored, items: items.map((i) => ({ ...i, status: s[i.taskId] ?? 'open' })) }) as unknown as ResolvedPlan

  it('moves a check to another task when the picked one ends without a call', () => {
    // t5 was set aside by the team leader: nothing to prove there.
    const open = proofTasksFor(stored, withStatus({ t5: 'closed' }), new Set())
    expect(open.size).toBe(2)
    expect(open.has('t2')).toBe(true)
    expect(open.has('t5')).toBe(false)
    // The same stand-in on every screen, and it holds as the day goes on.
    const standIn = [...open].find((id) => id !== 't2')!
    expect([...proofTasksFor(stored, withStatus({ t5: 'closed' }), new Set())]).toEqual([...open])
    const due = proofRequestsDue(stored, withStatus({ t5: 'closed', [standIn]: 'done' }), [], [{ id: proofIdFor(stored.date, 't2') }])
    expect(due.map((r) => r.taskId)).toEqual([standIn])
  })

  it('keeps two checks a day even when the stand-in was already done', () => {
    const allDone = Object.fromEntries(items.map((i) => [i.taskId, 'done']))
    const plan = withStatus({ ...allDone, t5: 'closed' })
    const due = proofRequestsDue(stored, plan, [], [{ id: proofIdFor(stored.date, 't2') }])
    expect(due).toHaveLength(1)
    expect(due[0].taskId).not.toBe('t5')
    // Nothing to stand in: every other task ended too.
    const none = withStatus(Object.fromEntries(items.map((i) => [i.taskId, i.taskId === 't2' ? 'done' : 'moved'])))
    expect(proofTasksFor(stored, none, new Set())).toEqual(new Set(['t2']))
  })

  describe('a follow-up logged as "Other" (1 Dec 2026)', () => {
    const at = (hour: number, minute = 0) => new Date(2026, 9, 7, hour, minute).toISOString()
    const log = (n: number, mode: Followup['mode'], when: string, more: Partial<Followup> = {}): Followup => ({ ...call(`c${n}`, when), id: `fu-${n}-${mode}-${when}`, mode, ...more })
    /** The day as the browser sees it: every follow-up in turn, each request kept as it is made. */
    const day = (steps: Followup[], plan: DailyPlan = stored, before: string[] = []) => {
      const seen: Followup[] = []
      const asked = before.map((id) => ({ id }))
      const requests: { after: string; taskId: string; followupId: string | null }[] = []
      for (const step of steps) {
        const i = seen.findIndex((f) => f.id === step.id)
        if (i >= 0) seen[i] = step
        else seen.push(step)
        for (const r of proofRequestsDue(plan, resolvePlan(plan, [], seen), seen, asked)) {
          asked.push({ id: r.id })
          requests.push({ after: step.id, taskId: r.taskId, followupId: r.followupId })
        }
      }
      return requests
    }

    it('is never asked for proof, on any task', () => {
      expect(day(items.map((_, n) => log(n, 'other', at(10, n))))).toEqual([])
    })

    it.each(['call', 'whatsapp', 'email', 'in_person'] as const)('still asks for a %s', (mode) => {
      const done = log(2, mode, at(10))
      expect(day([done])).toEqual([{ after: done.id, taskId: 't2', followupId: done.id }])
    })

    it('still asks when only the customer response is Other', () => {
      expect(day([log(2, 'call', at(10), { customer_response: 'Other' })]).map((r) => r.taskId)).toEqual(['t2'])
    })

    it('gives its check to a later task, not to a call already made', () => {
      const early = [0, 1, 3].map((n) => log(n, 'call', at(9, n)))
      const other = log(2, 'other', at(10))
      const late = [4, 5, 6, 7].map((n) => log(n, 'call', at(11, n)))
      const requests = day([...early, other, ...late])
      expect(requests).toHaveLength(2)
      expect(requests.map((r) => r.taskId)).toContain('t5')
      for (const r of requests) expect(late.map((f) => f.id)).toContain(r.after)
      for (const r of requests) expect(r.followupId).toBe(r.after)
    })

    it('moves on again when the stand-in is Other too, and still makes two checks', () => {
      const work = (seen: Followup[]) => taskWork(stored, resolvePlan(stored, [], seen), seen)
      const first = [log(2, 'other', at(10))]
      const standIn = [...proofTasksFor(stored, resolvePlan(stored, [], first), new Set(), work(first))].find((id) => id !== 't5')!
      const n = Number(standIn.slice(1))
      const rest = [0, 1, 3, 4, 5, 6, 7].filter((i) => i !== n).map((i) => log(i, 'call', at(12, i)))
      const requests = day([...first, log(n, 'other', at(11)), ...rest])
      expect(requests).toHaveLength(2)
      expect(requests.map((r) => r.taskId)).not.toContain('t2')
      expect(requests.map((r) => r.taskId)).not.toContain(standIn)
    })

    it('asks about an earlier call only when nothing else is left', () => {
      const calls = [0, 1, 3, 4, 5, 6, 7].map((n) => log(n, 'call', at(9, n)))
      const other = log(2, 'other', at(16))
      const requests = day([...calls, other])
      expect(requests).toHaveLength(2)
      expect(requests[0].taskId).toBe('t5')
      expect(requests[1].after).toBe(other.id)
      expect(calls.map((f) => f.id)).toContain(requests[1].followupId)
    })

    it('asks when a call follows on the same customer, about the call', () => {
      const called = log(2, 'call', at(11))
      expect(day([log(2, 'other', at(10)), called])).toEqual([{ after: called.id, taskId: 't2', followupId: called.id }])
      // An "Other" added after the call does not take its place.
      const early = [called, log(2, 'other', at(12))]
      expect(proofRequestsDue(stored, resolvePlan(stored, [], early), early, [])[0].followupId).toBe(called.id)
    })

    it('counts an Other saved before the plan was made', () => {
      const late = { ...stored, createdAt: at(11, 15) }
      expect(day([log(2, 'other', at(9))], late)).toEqual([])
    })

    it('never makes a third check when an Other is changed to a call later', () => {
      const other = log(2, 'other', at(9))
      const rest = [0, 1, 3, 4, 5, 6, 7].map((n) => log(n, 'call', at(10, n)))
      expect(day([other, ...rest, { ...other, mode: 'call' }])).toHaveLength(2)
      // Changed before its stand-in was asked, it is asked itself.
      expect(day([other, { ...other, mode: 'call' }]).map((r) => r.taskId)).toEqual(['t2'])
    })

    it('matches the customer, not only the record the task names', () => {
      const customerOf = (key: string) => (key === 'company:c2' || key === 'overdue_payment:o2' ? 'C0002' : key)
      const seen = [log(2, 'other', at(10), { entity_type: 'overdue_payment', entity_id: 'o2' })]
      const plan = resolvePlan(stored, [], seen, 'coord-1', undefined, undefined, undefined, customerOf)
      expect(plan.items[2].status).toBe('done')
      expect(proofRequestsDue(stored, plan, seen, [], customerOf)).toEqual([])
    })

    it('leaves out the follow-up that raised the task, and other people’s work', () => {
      const raised = { ...stored, items: items.map((i) => (i.taskId === 't2' ? { ...i, followupId: 'promise' } : i)) }
      const promise = log(2, 'call', at(8), { id: 'promise' })
      const theirs = log(2, 'call', at(9), { coordinator_id: 'coord-2' })
      expect(day([promise, theirs, log(2, 'other', at(10))], raised)).toEqual([])
    })

    it('makes one check on a half day, on another task', () => {
      const half = { ...stored, proofTaskIds: ['t2'] }
      const requests = day([log(2, 'other', at(10)), ...[0, 1, 3].map((n) => log(n, 'call', at(11, n))), ...[4, 5, 6, 7].map((n) => log(n, 'call', at(12, n)))], half)
      expect(requests).toHaveLength(1)
      expect(requests[0].taskId).not.toBe('t2')
    })
  })

  it('lets a coordinator answer only their own requests; the leader reviews', () => {
    const requests = [{ id: 'p1', coordinatorId: 'coord-1' }]
    expect(proofRefusal('coordinator', 'coord-1', 'submitProof', ['p1'], requests)).toBeNull()
    expect(proofRefusal('coordinator', 'coord-2', 'submitProof', ['p1'], requests)).toMatch(/your own/)
    expect(proofRefusal('coordinator', 'coord-2', 'addProofRequest', [{ coordinatorId: 'coord-1' }], requests)).toMatch(/your own/)
    expect(proofRefusal('team_leader', 'admin-1', 'submitProof', ['p1'], requests)).toBeNull()
  })
})
