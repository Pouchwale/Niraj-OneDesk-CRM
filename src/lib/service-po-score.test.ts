/** The Service score by PO (30 Nov 2026): the user's rules, at their edges. */

import { describe, expect, it } from 'vitest'
import { closedServicePos, type ServicePo } from '../../shared/service-otif'
import { poStatus, servicePoOutcomes, tallyServicePos } from './service-po-score'
import { poRuleStart, servicePeriodScores } from './service-records'
import { computePeriod, type ScoreInputs } from './score-history'
import type { ServiceRecord } from './types'

let n = 0
const mail = (po: string | null, informed: string | null, who = 'c1', date = informed ?? '2026-11-20'): ServiceRecord => ({
  id: `r${++n}`,
  date,
  coordinator_id: who,
  coordinator_name: null,
  po_no: po,
  fg_code: null,
  sales_order_no: null,
  customer_name: 'Acme',
  dispatch_status: 'Delay',
  information_date: informed,
  original_dispatch_date: null,
  final_dispatch_date: null,
  remark: null,
  created_at: '2026-11-20T00:00:00.000Z',
  created_by: null,
  updated_at: '2026-11-20T00:00:00.000Z',
  updated_by: null,
})
const po = (poNo: string, closed: string, due: string | null, rfd: string | null = null, who = 'c1'): ServicePo => ({
  poNo,
  coordinatorId: who,
  customer: 'Acme',
  closed,
  due,
  rfd,
})
const resultOf = (p: ServicePo, records: ServiceRecord[]) => servicePoOutcomes(records, [p], null, null)[0].result

describe('one PO', () => {
  it('takes its status from the closed date against the PO due date', () => {
    expect(poStatus(po('1', '2026-11-23', '2026-11-24'))).toBe('Early')
    expect(poStatus(po('1', '2026-11-24', '2026-11-24'))).toBe('On Time')
    expect(poStatus(po('1', '2026-11-25', '2026-11-24'))).toBe('Delay')
    expect(poStatus(po('1', '2026-11-25', null))).toBeNull()
  })

  it('Early and On Time: emailed on or before the closed date, whatever status was typed', () => {
    for (const due of ['2026-11-30', '2026-11-25']) {
      const p = po('1', '2026-11-25', due)
      expect(resultOf(p, [mail('1', '2026-11-25')])).toBe('in_time')
      expect(resultOf(p, [mail('1', '2026-11-10')])).toBe('in_time')
      expect(resultOf(p, [mail('1', '2026-11-26')])).toBe('late')
      expect(resultOf(p, [])).toBe('no_mail')
    }
  })

  it('Delay: emailed strictly before the RFD date; the PO due date is no deadline', () => {
    const p = po('1', '2026-11-28', '2026-11-20', '2026-11-26')
    expect(resultOf(p, [mail('1', '2026-11-25')])).toBe('in_time')
    expect(resultOf(p, [mail('1', '2026-11-26')])).toBe('late')
    expect(resultOf(p, [mail('1', '2026-11-27')])).toBe('late')
    expect(resultOf(p, [])).toBe('no_mail')
  })

  it('a Delay with no RFD date is left out, emailed or not; so is a PO with no due date', () => {
    expect(resultOf(po('1', '2026-11-28', '2026-11-20'), [mail('1', '2026-11-01')])).toBe('left_out')
    expect(resultOf(po('1', '2026-11-28', '2026-11-20'), [])).toBe('left_out')
    expect(resultOf(po('1', '2026-11-28', null), [mail('1', '2026-11-01')])).toBe('left_out')
  })

  it('goes by the first email, and needs an Information Date, the same PO and the same coordinator', () => {
    const p = po('91662', '2026-11-25', '2026-11-25')
    expect(resultOf(p, [mail('91662', '2026-11-27'), mail(' 91662 ', '2026-11-24')])).toBe('in_time')
    expect(resultOf(p, [mail('91662', null)])).toBe('no_mail')
    expect(resultOf(p, [mail('91663', '2026-11-24')])).toBe('no_mail')
    expect(resultOf(p, [mail(null, '2026-11-24')])).toBe('no_mail')
    expect(resultOf(p, [mail('91662', '2026-11-24', 'c2')])).toBe('no_mail')
  })

  it("counts Aniketa's emails from 1 Nov for Disha Acharya, and for nobody else", () => {
    const disha = po('1', '2026-11-10', '2026-11-10', null, 'user-mu6lihq4-pcxcy')
    expect(resultOf(disha, [mail('1', '2026-11-02', 'coord-6')])).toBe('in_time')
    expect(resultOf(disha, [mail('1', '2026-10-30', 'coord-6')])).toBe('no_mail')
    expect(resultOf(po('1', '2026-11-10', '2026-11-10', null, 'coord-7'), [mail('1', '2026-11-02', 'coord-6')])).toBe('no_mail')
  })
})

describe('a period', () => {
  const pos = [
    po('1', '2026-11-20', '2026-11-20'), // Friday before
    po('2', '2026-11-21', '2026-11-25'), // Saturday, first day
    po('3', '2026-11-27', '2026-11-27'), // Friday, last day
    po('4', '2026-11-27', '2026-11-20', '2026-11-26'),
    po('5', '2026-11-27', '2026-11-20'), // Delay, no RFD
    po('6', '2026-11-28', '2026-11-28'), // Saturday after
  ]
  const records = [mail('1', '2026-11-18'), mail('2', '2026-11-12'), mail('4', '2026-11-26'), mail('99', '2026-11-25')]

  it('takes the POs closed in the week, with emails from earlier weeks', () => {
    const out = servicePoOutcomes(records, pos, '2026-11-21', '2026-11-27')
    expect(out.map((o) => [o.poNo, o.result])).toEqual([['2', 'in_time'], ['3', 'no_mail'], ['4', 'late'], ['5', 'left_out']])
    expect(tallyServicePos(out).get('c1')).toEqual({ closed: 4, early: 1, onTime: 1, delay: 2, inTime: 1, late: 1, noMail: 1, leftOut: 1 })
  })

  it('scores in time ÷ counted; extra emails add nothing', () => {
    const [a, b] = servicePeriodScores(records, [], ['c1', 'c2'], '2026-11-21', '2026-11-27', {}, pos)
    expect(a).toMatchObject({ coordinatorId: 'c1', totalCustomers: 3 })
    expect(a.finalScore).toBeCloseTo(100 / 3)
    const more = servicePeriodScores([...records, ...Array.from({ length: 20 }, () => mail('99', '2026-11-25'))], [], ['c1'], '2026-11-21', '2026-11-27', {}, pos)
    expect(more[0].finalScore).toBeCloseTo(100 / 3)
    expect(b).toMatchObject({ coordinatorId: 'c2', totalCustomers: 0, finalScore: null })
  })

  it('has no score when every PO is left out, or the POs could not be read', () => {
    expect(servicePeriodScores(records, [], ['c1'], '2026-11-21', '2026-11-27', {}, [pos[4]])[0].finalScore).toBeNull()
    expect(servicePeriodScores(records, [], ['c1'], '2026-11-21', '2026-11-27', {}, null)[0]).toMatchObject({ finalScore: null, totalCustomers: null })
  })

  it('starts on 1 Nov 2026, and takes the whole week of 31 October', () => {
    expect(poRuleStart('2026-10-31', '2026-11-06')).toBe('2026-10-31')
    expect(poRuleStart('2026-11-01', '2026-11-30')).toBe('2026-11-01')
    expect(poRuleStart('2026-10-24', '2026-10-30')).toBeNull()
    expect(poRuleStart('2026-10-01', '2026-10-31')).toBeNull()
    expect(poRuleStart('2026-01-01', '2026-12-31')).toBe('2026-11-01')
    expect(poRuleStart(null, null)).toBe('2026-11-01')
  })

  it('keeps the older formula before that, and adds both parts for a longer period', () => {
    const october = [mail(null, '2026-10-05'), mail(null, '2026-10-06')]
    const otif = { '2026-10': { c1: 4 } }
    expect(servicePeriodScores(october, [], ['c1'], '2026-10-01', '2026-10-31', otif, pos)[0]).toMatchObject({ totalCustomers: 4, finalScore: 50 })
    // October: 2 of 4. November: PO 1 and 2 in time of 5 counted (5 is left out). 4 of 9.
    const both = servicePeriodScores([...october, ...records], [], ['c1'], '2026-10-01', '2026-11-30', otif, pos)[0]
    expect(both).toMatchObject({ totalCustomers: 9 })
    expect(both.finalScore).toBeCloseTo((4 / 9) * 100)
  })
})

describe('the final score', () => {
  const inputs: ScoreInputs = {
    coordinators: [{ id: 'c1', name: 'One' }],
    robiDays: new Map(),
    kpiWeeks: [],
    quotations: [],
    billingIssues: [],
    serviceRecords: [mail('2', '2026-11-12')],
    serviceTargets: [],
    serviceOtif: { '2026-10': { c1: 1 }, '2026-11': { c1: 99 } },
    serviceOtifWeeks: { '2026-10-24': { c1: 1 }, '2026-11-21': { c1: 99 } },
    servicePos: [po('2', '2026-11-21', '2026-11-25'), po('3', '2026-11-27', '2026-11-27'), po('0', '2026-10-31', '2026-10-31')],
    selfLeads: [],
  }
  const service = (kind: 'week' | 'month', key: string, from: ScoreInputs = inputs) =>
    computePeriod(from, kind, key, '2026-11-30').entries.find((e) => e.module === 'service')

  it('scores a week and the month by PO, with the figures behind it', () => {
    expect(service('week', '2026-11-21')).toMatchObject({ score: 50, detail: { customers: 2, closedPos: 2, inTime: 1, noMail: 1, late: 0, leftOut: 0 } })
    expect(service('month', '2026-11')).toMatchObject({ score: 50, detail: { closedPos: 2 } })
  })

  it('counts 31 October in its week, and not in the November month', () => {
    expect(service('week', '2026-10-31')).toMatchObject({ score: 0, detail: { closedPos: 1 } })
    expect(service('month', '2026-11')!.detail.closedPos).toBe(2)
  })

  it('leaves earlier weeks to the older formula, and gives no score when the POs are not read', () => {
    expect(service('week', '2026-10-24')!.detail.closedPos).toBeUndefined()
    expect(service('week', '2026-11-21', { ...inputs, servicePos: null })).toMatchObject({ score: null, detail: { closedPos: null } })
  })
})

describe('the closed POs from OTIF', () => {
  const row = (poNo: string, poClosedDate: string | null, relationManager: string | null) => ({ poNo, poClosedDate, poDueDate: '2026-11-10', customerName: 'Acme', relationManager })
  it('takes each PO once, from 31 Oct, under a CRM coordinator', () => {
    const match = (name: string | null) => (name === 'One' ? 'c1' : null)
    const out = closedServicePos(
      [row('1', '2026-10-30', 'One'), row('2', '2026-10-31', 'One'), row(' 2', '2026-10-31', 'One'), row('3', null, 'One'), row('4', '2026-11-03', 'Nobody')],
      match
    )
    expect(out).toEqual([{ poNo: '2', coordinatorId: 'c1', customer: 'Acme', closed: '2026-10-31', due: '2026-11-10', rfd: null }])
  })
})
