/**
 * Score history: weeks run Monday to Sunday, a period locks two days after it
 * ends, and each module is scored the way its own screen scores it.
 */

import { describe, expect, it } from 'vitest'

import {
  attendanceLookup,
  checkFinalRatio,
  checkLeadTarget,
  DEFAULT_LEAD_TARGET,
  selfLeadWeekScore,
  checkFinalWeights,
  ratioEnd,
  ratioOn,
  computePeriod,
  earliestDay,
  finalScoreOf,
  keysBetween,
  lockable,
  lockGraceDays,
  periodLabel,
  periodRange,
  recentKeys,
  weekOf,
  kpiWeekOf,
  type RobiDay,
  type ScoreEntry,
  type ScoreInputs,
  groupFinalOf,
  withoutRemovedModules,
  type PeriodScores,
} from './score-history'
import type { Quotation, SelfLead, ServiceRecord } from './types'

const robi = (score: number, done = 8, given = 8): RobiDay => ({ score, done, given, extra: 0, credited: 0 })
const quote = (id: string, coordinator: string, inquiry: string, status: Quotation['status'], type: Quotation['customer_type'], customer: string, amount: number | null = null) =>
  ({ id, coordinator_id: coordinator, inquiry_date: inquiry, quotation_date: inquiry, closing_date: null, created_at: `${inquiry}T09:00:00.000Z`, status, customer_type: type, customer_name: customer, amount }) as unknown as Quotation
const mail = (date: string, who: string, informed: boolean) => ({ id: `s-${date}-${who}`, date, coordinator_id: who, information_date: informed ? date : null }) as unknown as ServiceRecord
const lead = (date: string, who: string, connected: boolean, status: SelfLead['status']) =>
  ({ id: `l-${date}-${status}`, date, coordinator_id: who, connected, status, value: null, referred_by_name: null }) as unknown as SelfLead

const inputs: ScoreInputs = {
  coordinators: [
    { id: 'c1', name: 'Asha' },
    { id: 'c2', name: 'Bina' },
  ],
  robiDays: new Map([
    ['c1|2026-10-26', robi(-25, 6)],
    ['c1|2026-10-27', robi(0)],
    ['c2|2026-10-28', robi(-50, 4)],
    ['c1|2026-11-03', robi(-10)],
  ]),
  kpiWeeks: [
    { book: 'regular', weekStart: '2026-10-26', generatedAt: '2026-11-02T10:00:00.000Z', rows: [{ coordinatorId: 'c1', kpiScore: 80 }] },
    // Generated again later the same week: the later one counts.
    { book: 'regular', weekStart: '2026-10-26', generatedAt: '2026-11-02T12:00:00.000Z', rows: [{ coordinatorId: 'c1', kpiScore: 90 }] },
    { book: 'regular', weekStart: '2026-10-19', generatedAt: '2026-10-26T12:00:00.000Z', rows: [{ coordinatorId: 'c1', kpiScore: 70 }] },
    { book: 'dispute', weekStart: '2026-10-26', generatedAt: '2026-11-02T12:00:00.000Z', rows: [{ coordinatorId: 'c2', kpiScore: 50 }, { coordinatorId: null, kpiScore: 10 }] },
  ],
  quotations: [quote('q1', 'c1', '2026-10-27', 'closed', 'new', 'Alpha Foods', 50000), quote('q2', 'c1', '2026-10-28', 'open', 'existing', 'Beta Ltd')],
  serviceRecords: [mail('2026-10-27', 'c1', true), mail('2026-10-28', 'c1', false)],
  serviceTargets: [{ coordinatorId: 'c1', month: '2026-10', customers: 2, updatedBy: 'admin-0', updatedAt: '2026-10-01T00:00:00.000Z' }],
  selfLeads: [lead('2026-10-27', 'c1', true, 'closed'), lead('2026-10-28', 'c1', true, 'open'), lead('2026-10-29', 'c1', false, 'open')],
}

const pick = (entries: ScoreEntry[], module: ScoreEntry['module'], who: string) => entries.find((e) => e.module === module && e.coordinatorId === who)

describe('periods', () => {
  it('runs weeks Saturday to Friday (the company week) and months to their last day', () => {
    expect(weekOf('2026-11-06')).toBe('2026-10-31') // Friday: the week that began the Saturday before
    expect(weekOf('2026-11-07')).toBe('2026-11-07') // Saturday starts a week
    expect(weekOf('2026-11-08')).toBe('2026-11-07') // Sunday
    expect(weekOf('2026-11-09')).toBe('2026-11-07') // Monday
    expect(weekOf('2026-11-13')).toBe('2026-11-07') // Friday ends it
    expect(weekOf('2027-01-01')).toBe('2026-12-26') // across the new year
    // A Weekly KPI score belongs to the week in the middle of its two days.
    const local = (m: number, d: number, h: number, min = 0) => new Date(2026, m - 1, d, h, min).toISOString()
    expect(kpiWeekOf(local(10, 31, 10), local(11, 7, 10))).toBe('2026-10-31') // Saturday to Saturday: the week it measured, 31 Oct – 6 Nov
    expect(kpiWeekOf(local(11, 7, 10), local(11, 14, 10))).toBe('2026-11-07')
    expect(kpiWeekOf(local(10, 19, 13, 1), local(10, 26, 9, 38))).toBe('2026-10-17') // an old Monday pair: the week holding its Thursday
    expect(kpiWeekOf(local(9, 29, 10, 48), local(10, 6, 10, 32))).toBe('2026-09-26') // an old Tuesday pair: the week holding its Friday
    expect(periodRange('week', '2026-10-31')).toEqual({ start: '2026-10-31', end: '2026-11-06' })
    expect(periodRange('month', '2026-02').end).toBe('2026-02-28')
    expect(periodRange('month', '2028-02').end).toBe('2028-02-29')
    expect(periodRange('year', '2026')).toEqual({ start: '2026-01-01', end: '2026-12-31' })
  })

  it('lists recent periods and every period between two days', () => {
    expect(recentKeys('week', '2026-11-06', 3)).toEqual(['2026-10-17', '2026-10-24', '2026-10-31'])
    expect(recentKeys('week', '2026-11-07', 2)).toEqual(['2026-10-31', '2026-11-07'])
    expect(keysBetween('week', '2026-10-30', '2026-11-09')).toEqual(['2026-10-24', '2026-10-31', '2026-11-07'])
    expect(recentKeys('month', '2026-01-15', 2)).toEqual(['2025-12', '2026-01'])
    expect(keysBetween('month', '2026-10-30', '2027-01-02')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01'])
    expect(keysBetween('year', '2025-03-01', '2026-11-06')).toEqual(['2025', '2026'])
  })

  it('locks a week on the Tuesday after it ends, a month or year two days after', () => {
    expect(lockGraceDays('week')).toBe(3)
    expect(lockGraceDays('month')).toBe(2)
    expect(lockGraceDays('year')).toBe(2)
    // The week of 31 Oct ends on Friday 6 Nov: Saturday 7 and Monday 9 stay open, Tuesday 10 locks it.
    expect(lockable('week', '2026-10-31', '2026-11-07')).toBe(false)
    expect(lockable('week', '2026-10-31', '2026-11-09')).toBe(false)
    expect(lockable('week', '2026-10-31', '2026-11-10')).toBe(true)
    expect(lockable('month', '2026-10', '2026-11-02')).toBe(false)
    expect(lockable('month', '2026-10', '2026-11-03')).toBe(true)
    expect(lockable('year', '2026', '2026-12-31')).toBe(false)
  })

  it('names periods for the screen', () => {
    expect(periodLabel('week', '2026-10-31')).toBe('31 Oct – 6 Nov 2026')
    expect(periodLabel('week', '2026-10-31', true)).toBe('31 Oct')
    expect(periodLabel('week', '2026-12-26')).toBe('26 Dec – 1 Jan 2027')
    expect(periodLabel('month', '2026-10')).toBe('Oct 2026')
  })
})

describe('scoring a week', () => {
  const week = computePeriod(inputs, 'week', '2026-10-26', '2026-11-06')

  it('averages Robi’s day scores, halves away from zero', () => {
    expect(pick(week.entries, 'robi', 'c1')).toMatchObject({ score: -13, name: 'Asha', detail: { days: 2, done: 14, given: 16 } })
    expect(pick(week.entries, 'robi', 'c2')?.score).toBe(-50)
  })

  it('leaves a Sunday plan out of Robi’s scores, as Overview → Scores does', () => {
    const withSunday = { ...inputs, robiDays: new Map([...inputs.robiDays, ['c2|2026-11-01', robi(-100, 0, 1)]]) }
    expect(pick(computePeriod(withSunday, 'week', '2026-10-26', '2026-11-06').entries, 'robi', 'c2')?.score).toBe(-50)
  })

  it('takes the latest Weekly KPI generated for the week, each book apart', () => {
    expect(pick(week.entries, 'kpi', 'c1')).toMatchObject({ score: 90, detail: { weeks: 1 } })
    expect(pick(week.entries, 'kpi_dispute', 'c2')?.score).toBe(50)
    expect(week.entries.filter((e) => e.module === 'kpi_dispute')).toHaveLength(1)
  })

  it('scores quotations as the sheet does: score ÷ customers, by enquiry date', () => {
    expect(pick(week.entries, 'quotations', 'c1')).toMatchObject({ score: 50, detail: { quotations: 2, conversions: 1, totalScore: 100, customers: 2, amount: 50000 } })
    expect(pick(week.entries, 'quotations', 'c2')).toBeUndefined()
  })

  it('shows service mails for a week, the score itself being monthly', () => {
    expect(pick(week.entries, 'service', 'c1')).toMatchObject({ score: null, detail: { mails: 2, points: 10 } })
  })

  it('scores self leads on the week’s new leads against the target (16 Nov 2026)', () => {
    // Asha logged 3 leads that week: the default target, so 100%.
    expect(pick(week.entries, 'self_leads', 'c1')).toMatchObject({ score: 100, detail: { leads: 3, target: 3, partial: 30 } })
    // Nobody else logged one: 0% (-100), counted.
    expect(pick(week.entries, 'self_leads', 'c2')).toMatchObject({ score: 0, detail: { leads: 0 } })
    // The administrator's target: 4 for full marks, 40% for fewer.
    const target = [{ id: 't', from: '2026-10-01', to: null, full: 4, partial: 40, updatedAt: '', updatedBy: '' }]
    const raised = computePeriod({ ...inputs, selfLeadTargets: target }, 'week', '2026-10-26', '2026-11-06')
    expect(pick(raised.entries, 'self_leads', 'c1')).toMatchObject({ score: 40, detail: { leads: 3, target: 4, partial: 40 } })
    // A month is the average of the weeks starting in it (begun by today), none before the first lead.
    const month = computePeriod(inputs, 'month', '2026-10', '2026-11-06')
    expect(pick(month.entries, 'self_leads', 'c1')).toMatchObject({ score: 50, detail: { leads: 3, weeks: 2 } })
  })

  it('gives a Service week its own score from the week’s OTIF customers (16 Nov 2026)', () => {
    // 1 informed mail = 10 points; 10 ÷ 1 customer that week × 10 = 100.
    const withOtif = computePeriod({ ...inputs, serviceOtifWeeks: { '2026-10-24': { c1: 1 } } }, 'week', '2026-10-24', '2026-11-06')
    expect(pick(withOtif.entries, 'service', 'c1')).toMatchObject({ score: 100, detail: { mails: 2, points: 10, customers: 1 } })
    // No OTIF customers that week: no score; the file not read: no score either.
    expect(pick(withOtif.entries, 'service', 'c2')).toMatchObject({ score: null, detail: { customers: 0 } })
    const unread = computePeriod({ ...inputs, serviceOtifWeeks: null }, 'week', '2026-10-24', '2026-11-06')
    expect(pick(unread.entries, 'service', 'c1')).toMatchObject({ score: null, detail: { customers: null } })
  })

  it('gives 1 or 2 leads the partial score', () => {
    expect(selfLeadWeekScore(0, DEFAULT_LEAD_TARGET)).toBe(0)
    expect(selfLeadWeekScore(1, DEFAULT_LEAD_TARGET)).toBe(30)
    expect(selfLeadWeekScore(2, DEFAULT_LEAD_TARGET)).toBe(30)
    expect(selfLeadWeekScore(3, DEFAULT_LEAD_TARGET)).toBe(100)
    expect(selfLeadWeekScore(7, DEFAULT_LEAD_TARGET)).toBe(100)
    expect(() => checkLeadTarget({ from: '2026-11-16', full: 0, partial: 30 })).toThrow(/whole number/)
    expect(checkLeadTarget({ from: '2026-11-16', full: '3', partial: '30' })).toEqual({ from: '2026-11-16', to: null, full: 3, partial: 30 })
  })

  it('keeps coordinators’ scores only', () => {
    const withLeader = { ...inputs, quotations: [...inputs.quotations, quote('q9', 'leader-1', '2026-10-27', 'closed', 'new', 'Gamma Co')] }
    expect(computePeriod(withLeader, 'week', '2026-10-26', '2026-11-06').entries.some((e) => e.coordinatorId === 'leader-1')).toBe(false)
  })
})

describe('scoring a month and a year', () => {
  it('gives the month’s service Final score from Total Customers', () => {
    const month = computePeriod(inputs, 'month', '2026-10', '2026-11-06')
    // 1 informed mail = 10 points; 10 ÷ 2 customers × 10 = 50.
    expect(pick(month.entries, 'service', 'c1')).toMatchObject({ score: 50, detail: { mails: 2, points: 10, customers: 2 } })
    expect(pick(month.entries, 'kpi', 'c1')).toMatchObject({ score: 80, detail: { weeks: 2 } })
  })

  it('averages a year’s monthly scores, months so far only', () => {
    const year = computePeriod(inputs, 'year', '2026', '2026-11-06')
    expect(pick(year.entries, 'service', 'c1')).toMatchObject({ score: 50, detail: { months: 1 } })
    expect(pick(year.entries, 'robi', 'c1')?.score).toBe(-12)
  })
})

describe('the final score', () => {
  it('averages the modules that have a score on a 0-100 scale: Robi as tasks done, the others as they are', () => {
    const final = finalScoreOf([
      { module: 'robi', score: -25 },
      { module: 'kpi', score: 60 },
      { module: 'quotations', score: 50 },
      { module: 'self_leads', score: 25 },
      { module: 'service', score: null },
    ])
    // (75 + 60 + 50 + 25) / 4 = 52.5; the service week without a score is left out.
    expect(final.score).toBe(52.5)
    expect(final.parts.map((p) => p.module)).toEqual(['robi', 'kpi', 'quotations', 'self_leads'])
  })

  it('has no final score when no module has one', () => {
    expect(finalScoreOf([{ module: 'service', score: null }]).score).toBeNull()
    expect(finalScoreOf([]).score).toBeNull()
  })

  it('uses the administrator’s ratio, a module with no score counting as -100 for its share', () => {
    const entries = [
      { module: 'robi' as const, score: -25 }, // 75
      { module: 'kpi' as const, score: 60 },
      { module: 'self_leads' as const, score: 25 },
      { module: 'service' as const, score: null },
    ]
    // Robi 40% x 75 + KPI 30% x 60 + Quotations 20% x 0 (no score) + Self Leads 10% x 25 = 30 + 18 + 0 + 2.5 = 50.5.
    const final = finalScoreOf(entries, { robi: 40, kpi: 30, quotations: 20, self_leads: 10 })
    expect(final.score).toBe(50.5)
    expect(final.weights).toEqual({ robi: 40, kpi: 30, quotations: 20, self_leads: 10 })
    // A module at 0% does not count, whatever it scored; the plain average is unchanged without a ratio.
    expect(finalScoreOf(entries, { robi: 50, kpi: 50 }).score).toBe(67.5)
    expect(finalScoreOf(entries).score).toBe(53.3)
    expect(finalScoreOf(entries, null).weights).toBeUndefined()
    // Nobody with no score at all has a final score, ratio or not.
    expect(finalScoreOf([{ module: 'service', score: null }], { robi: 100 }).score).toBeNull()
  })

  it('checks a ratio: known modules, 0-100 each, adding up to 100', () => {
    expect(checkFinalWeights({ robi: 50, kpi: '30', quotations: 20, service: 0 })).toEqual({ robi: 50, kpi: 30, quotations: 20 })
    expect(checkFinalWeights({ robi: 33.33, kpi: 33.33, quotations: 33.34 })).toEqual({ robi: 33.33, kpi: 33.33, quotations: 33.34 })
    expect(() => checkFinalWeights({ robi: 50, kpi: 40 })).toThrow(/add up to 90%/)
    expect(() => checkFinalWeights({ robi: 150 })).toThrow(/0 to 100/)
    expect(() => checkFinalWeights({ robi: -10, kpi: 110 })).toThrow(/0 to 100/)
    expect(() => checkFinalWeights({ otif: 100 })).toThrow(/no module/)
    expect(() => checkFinalWeights(null)).toThrow()
    expect(() => checkFinalWeights([100])).toThrow()
  })

  it('finds the ratio in force on a day: covering it, else the nearest earlier, else none', () => {
    const r = (id: string, from: string, to: string | null) => ({ id, from, to })
    const ratios = [r('oct', '2026-10-01', '2026-10-31'), r('nov', '2026-11-01', null), r('dec', '2026-12-01', '2026-12-31')]
    expect(ratioOn(ratios, '2026-09-30')).toBeNull()
    expect(ratioOn(ratios, '2026-10-15')?.id).toBe('oct')
    expect(ratioOn(ratios, '2026-11-30')?.id).toBe('nov') // open-ended: until December's starts
    expect(ratioEnd(ratios[1], ratios)).toBe('2026-11-30')
    expect(ratioOn(ratios, '2026-12-01')?.id).toBe('dec')
    expect(ratioOn(ratios, '2027-01-05')?.id).toBe('dec') // after every ratio: the nearest earlier
    // A gap between two ratios takes the one before it.
    expect(ratioOn([r('a', '2026-01-01', '2026-01-31'), r('b', '2026-03-01', null)], '2026-02-10')?.id).toBe('a')
    expect(ratioEnd(r('only', '2026-01-01', null), [r('only', '2026-01-01', null)])).toBeNull()
  })

  it('checks a dated ratio', () => {
    expect(checkFinalRatio({ from: '2026-11-01', to: '', weights: { robi: 100 } })).toEqual({ from: '2026-11-01', to: null, weights: { robi: 100 } })
    expect(() => checkFinalRatio({ to: '2026-11-30', weights: { robi: 100 } })).toThrow(/starts from/)
    expect(() => checkFinalRatio({ from: '2026-11-01', to: '30-11-2026', weights: { robi: 100 } })).toThrow(/not a date/)
    expect(() => checkFinalRatio({ from: '2026-11-01', to: '2026-10-01', weights: { robi: 100 } })).toThrow(/before the From date/)
  })

  it('works on a whole period for one coordinator', () => {
    const week = computePeriod(inputs, 'week', '2026-10-26', '2026-11-06')
    // Asha: Robi -13 → 87, KPI 90, quotations 50, self leads 100 (3 new leads) → 327 / 4 = 81.75.
    expect(finalScoreOf(week.entries.filter((e) => e.coordinatorId === 'c1')).score).toBe(81.8)
  })
})

describe('inputs', () => {
  it('counts a Robi day off as leave for everyone', () => {
    const away = attendanceLookup([{ userId: 'c1', date: '2026-11-05', status: 'half_day', by: 'x', at: 'x' }], [{ date: '2026-11-06', by: 'admin-0', at: 'x', note: 'Dhanteras' }])
    expect(away('c2', '2026-11-06')).toBe('leave')
    expect(away('c1', '2026-11-05')).toBe('half_day')
    expect(away('c1', '2026-11-04')).toBeNull()
  })

  it('finds the first day any module has data for', () => {
    expect(earliestDay(inputs)).toBe('2026-10-19')
    expect(earliestDay({ ...inputs, robiDays: new Map(), kpiWeeks: [], quotations: [], serviceRecords: [], selfLeads: [] })).toBeNull()
  })
})

describe('a ratio of their own', () => {
  it('replaces the team ratio for that coordinator only', async () => {
    const { weightsFor, personWeightsOf, finalScoreOf } = await import('./score-history')
    const period = { finalWeights: { robi: 50, quotations: 50 }, personWeights: personWeightsOf([{ coordinatorIds: ['c1'], weights: { quotations: 100 } }]) }
    expect(weightsFor(period, 'c1')).toEqual({ quotations: 100 })
    expect(weightsFor(period, 'c2')).toEqual({ robi: 50, quotations: 50 })
    expect(weightsFor({ finalWeights: null }, 'c1')).toBeNull()
    expect(weightsFor({ finalWeights: null, personWeights: { c1: { robi: 100 } } }, 'c1')).toEqual({ robi: 100 })
    const entries = [
      { module: 'robi' as const, score: -40 },
      { module: 'quotations' as const, score: 80 },
    ]
    // Robi -40 is 60 of 100; quotations 80. Team: (60 + 80) / 2 = 70; c1's own: 80.
    expect(finalScoreOf(entries, weightsFor(period, 'c2')).score).toBe(70)
    expect(finalScoreOf(entries, weightsFor(period, 'c1')).score).toBe(80)
  })

  it('is checked: at least one coordinator, shares adding up to 100', async () => {
    const { checkPersonRatio } = await import('./score-history')
    expect(checkPersonRatio({ coordinatorIds: ['a', ' a ', 'b'], weights: { robi: 100 } })).toEqual({ coordinatorIds: ['a', 'b'], weights: { robi: 100 } })
    expect(() => checkPersonRatio({ coordinatorIds: [], weights: { robi: 100 } })).toThrow(/at least one/)
    expect(() => checkPersonRatio({ coordinatorIds: ['a'], weights: { robi: 40 } })).toThrow()
  })
})

describe('the two scores, Payments and Operations', () => {
  const entries = [
    { coordinatorId: 'c1', name: 'A', module: 'robi' as const, score: -40, detail: {} },
    { coordinatorId: 'c1', name: 'A', module: 'kpi' as const, score: 80, detail: {} },
    { coordinatorId: 'c1', name: 'A', module: 'quotations' as const, score: 50, detail: {} },
    { coordinatorId: 'c1', name: 'A', module: 'service' as const, score: 100, detail: {} },
  ]
  const period = (extra = {}) => ({ id: 'week:2026-11-21', kind: 'week' as const, key: '2026-11-21', start: '2026-11-21', end: '2026-11-27', lockedAt: null, lockedBy: null, entries, ...extra })

  it('scales the all-module ratio to 100% within each score until it has its own', async () => {
    const { groupFinalOf } = await import('./score-history')
    const p = period({ finalWeights: { robi: 10, kpi: 30, quotations: 20, service: 40 } })
    // Robi 60 × 25% + Regular 80 × 75%.
    expect(groupFinalOf(p, 'c1', 'payments').score).toBe(75)
    // Quotations 50 × 33.33% + Service 100 × 66.67%.
    expect(groupFinalOf(p, 'c1', 'operations').score).toBeCloseTo(83.3, 1)
  })

  it("uses a score's own ratio, then a person's own for that score, and leaves the other score alone", async () => {
    const { groupFinalOf } = await import('./score-history')
    const p = period({
      finalWeights: { robi: 10, kpi: 30, quotations: 20, service: 40 },
      groupWeights: { payments: { robi: 50, kpi: 50 } },
      personGroupWeights: { operations: { c1: { quotations: 100 } } },
    })
    expect(groupFinalOf(p, 'c1', 'payments').score).toBe(70)
    expect(groupFinalOf(p, 'c1', 'operations').score).toBe(50)
    expect(groupFinalOf(p, 'c2', 'operations').score).toBeNull()
  })

  it('is the plain average of its own modules without a ratio, and follows the groups the period holds', async () => {
    const { DEFAULT_SCORE_GROUPS, groupFinalOf } = await import('./score-history')
    expect(groupFinalOf(period(), 'c1', 'payments').score).toBe(70)
    expect(groupFinalOf(period(), 'c1', 'operations').score).toBe(75)
    const moved = period({ scoreGroups: { ...DEFAULT_SCORE_GROUPS, service: 'payments' } })
    expect(groupFinalOf(moved, 'c1', 'payments').score).toBe(80)
    expect(groupFinalOf(moved, 'c1', 'operations').score).toBe(50)
  })

  it('leaves a module switched off out of its score only', async () => {
    const { groupFinalOf } = await import('./score-history')
    const off = entries.map((e) => (e.module === 'quotations' ? { ...e, score: null, na: true } : e))
    const p = period({ entries: off, finalWeights: { robi: 10, kpi: 30, quotations: 20, service: 40 } })
    expect(groupFinalOf(p, 'c1', 'operations').score).toBe(100)
    expect(groupFinalOf(p, 'c1', 'payments').score).toBe(75)
  })

  it('scales shares to exactly 100, and checks the groups and shares', async () => {
    const { checkGroupShares, checkScoreGroups, DEFAULT_SCORE_GROUPS, SCORE_MODULES, sharesWithin } = await import('./score-history')
    const operations = SCORE_MODULES.filter((m) => DEFAULT_SCORE_GROUPS[m.id] === 'operations')
    const shares = sharesWithin({ robi: 10, kpi: 25, kpi_dispute: 10, quotations: 15, service: 30, self_leads: 10 }, operations)
    expect(Object.values(shares).reduce((a, n) => a + (n ?? 0), 0)).toBeCloseTo(100, 6)
    expect(sharesWithin({ robi: 100 }, operations)).toEqual({})
    expect(checkScoreGroups(DEFAULT_SCORE_GROUPS)).toEqual(DEFAULT_SCORE_GROUPS)
    expect(() => checkScoreGroups({ ...DEFAULT_SCORE_GROUPS, robi: 'other' })).toThrow(/Robi tasks/)
    const allPayments = Object.fromEntries(SCORE_MODULES.map((m) => [m.id, 'payments']))
    expect(() => checkScoreGroups(allPayments)).toThrow(/Operations needs at least one/)
    expect(() => checkGroupShares({ robi: 50, service: 50 }, 'payments', DEFAULT_SCORE_GROUPS)).toThrow(/Service is not in the Payments score/)
  })
})

describe('Billing Issues, removed on 1 Dec 2026', () => {
  // As a period locked before the removal holds it: a billing score, and a ratio with a share for it.
  const locked = {
    id: 'week:2026-11-14',
    kind: 'week',
    key: '2026-11-14',
    start: '2026-11-14',
    end: '2026-11-20',
    lockedAt: '2026-11-24T00:00:00.000Z',
    lockedBy: 'auto',
    entries: [
      { coordinatorId: 'c1', name: 'Asha', module: 'quotations', score: 50, detail: {} },
      { coordinatorId: 'c1', name: 'Asha', module: 'billing', score: -100, detail: { issues: 12 } },
      { coordinatorId: 'c1', name: 'Asha', module: 'service', score: 100, detail: {} },
    ],
    finalWeights: { robi: 40, quotations: 20, billing: 20, service: 20 },
  } as unknown as PeriodScores

  it('counts in no final score of a locked period, with a ratio or without', () => {
    expect(groupFinalOf(locked, 'c1', 'operations').score).toBe(75)
    expect(groupFinalOf({ ...locked, finalWeights: null }, 'c1', 'operations').score).toBe(75)
  })

  it('is left out of what a locked period shows, its other scores untouched', () => {
    const shown = withoutRemovedModules(locked)
    expect(shown.entries.map((e) => e.module)).toEqual(['quotations', 'service'])
    expect(locked.entries).toHaveLength(3)
    expect(withoutRemovedModules(shown)).toBe(shown)
  })

  it('is refused as a module of a new ratio', () => {
    expect(() => checkFinalWeights({ robi: 90, billing: 10 })).toThrow(/no module/)
  })
})
