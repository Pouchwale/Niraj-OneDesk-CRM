/**
 * Robi's lists are made only from records known to match the office copy
 * (2 Dec 2026). The admin's screen had been signed out since the afternoon
 * before; signed in again, it closed every coordinator's list on that old copy,
 * so 16 calls made after 5 pm counted as not done and came back as tasks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ROUTES } from '@shared/api'
import type { Company, Followup, OverduePayment } from '@/lib/types'
import { demoCompanyStore } from '@/lib/demo-companies'
import { dataIsCurrent, stopSharedData, useSharedData } from '@/lib/shared-data'
import { customerLookup, balanceLookup, openAccountKeys } from './daily-plan'
import { ensurePlan, resetPlansForTests } from './plan-store'
import { buildAssistantTasks } from './rules'

const ME = 'coord-1'
const DAY1 = '2026-10-12'
const DAY2 = '2026-10-13'

const ageing = (id: string): OverduePayment =>
  ({
    id, bp_code: `OVD-${id}`, customer_name: `Overdue ${id}`, balance_due: 80000, due_0_30: 0, due_31_60: 0,
    due_61_90: 0, due_91_120: 0, due_121_plus: 80000, assigned_coordinator_id: ME, status: 'critical',
    extra_fields: {},
  }) as unknown as OverduePayment
const companies: Company[] = []
const overdue = 'pqrstuvwxy'.split('').map(ageing)
const evidence = (followups: Followup[] = []) => {
  const open = openAccountKeys(companies, overdue)
  return { followups, open, mine: open, customerOf: customerLookup(companies, overdue), balanceOf: balanceLookup(companies, overdue), overduePayments: overdue, companies }
}
const planFor = (date: string, followups: Followup[] = []) =>
  ensurePlan(ME, date, buildAssistantTasks({ companies, overduePayments: overdue, followups, today: date }), evidence(followups))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let reads = 0
let serverVersion = 1
let versionStatus = 200

beforeEach(() => {
  resetPlansForTests()
  reads = 0
  serverVersion = 1
  versionStatus = 200
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-13T03:40:00.000Z'))
  vi.stubGlobal('window', { setInterval: () => 1, clearInterval: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === ROUTES.data) {
        reads++
        return json({ version: serverVersion, snapshot: demoCompanyStore.getSnapshot(), owedKeys: [] })
      }
      if (url === ROUTES.dataVersion) return json(versionStatus === 200 ? { version: serverVersion } : { error: { message: 'Sign in to continue.' } }, versionStatus)
      throw new Error(`Unexpected request to ${url}`)
    })
  )
})

afterEach(() => {
  stopSharedData()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the copy is known to be current', () => {
  it('right after reading it, and not once 30 seconds pass with no check', async () => {
    await useSharedData()
    expect(dataIsCurrent()).toBe(true)
    expect(dataIsCurrent(Date.now() + 31_000)).toBe(false)
  })

  it('with no server in play (tests, signed out) there is nothing to wait for', () => {
    expect(dataIsCurrent()).toBe(true)
  })

  it('signing in again on an old copy reads everything again before any screen uses it', async () => {
    await useSharedData()
    expect(reads).toBe(1)
    vi.setSystemTime(new Date('2026-10-14T03:40:00.000Z')) // the next morning, the tab asleep all night
    await useSharedData()
    expect(reads).toBe(2)
    expect(dataIsCurrent()).toBe(true)
  })

  it('a copy still current is not read again on every session check', async () => {
    await useSharedData()
    await useSharedData()
    expect(reads).toBe(1)
  })
})

describe("Robi's lists wait for current records", () => {
  it('makes no list and closes nothing on an old copy, then makes it once the records are current', async () => {
    const yesterday = planFor(DAY1)
    expect(yesterday.items.length).toBeGreaterThan(0)

    await useSharedData()
    vi.setSystemTime(new Date('2026-10-13T09:00:00.000Z')) // hours with no check: not known to be current
    const waiting = planFor(DAY2)
    expect(waiting.items).toHaveLength(0)
    expect(demoCompanyStore.getDailyPlan(ME, DAY2)).toBeNull()
    expect(demoCompanyStore.getDailyPlan(ME, DAY1)?.outcome).toBeUndefined()

    await useSharedData() // the fresh records arrive
    const made = planFor(DAY2)
    expect(made.items.length).toBeGreaterThan(0)
    expect(demoCompanyStore.getDailyPlan(ME, DAY2)).not.toBeNull()
    expect(demoCompanyStore.getDailyPlan(ME, DAY1)?.outcome).toBeDefined()
  })

  it('an existing list is still shown while the copy is being checked', async () => {
    planFor(DAY1)
    await useSharedData()
    vi.setSystemTime(new Date('2026-10-13T12:00:00.000Z'))
    expect(dataIsCurrent()).toBe(false)
    expect(planFor(DAY1).items.length).toBeGreaterThan(0)
  })
})
