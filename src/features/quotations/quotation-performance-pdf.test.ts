import { describe, expect, it } from 'vitest'

import { monthlyPerformance, performanceByPerson, performanceOf } from '@/lib/quotation-stats'
import type { Quotation } from '@/lib/types'
import { coordinatorCells, customersByCoordinator, lostReasonOf, lostReasons, renderPerformancePdf, topCustomers } from './quotation-performance-pdf'

const q = (i: number, o: Partial<Quotation>): Quotation =>
  ({
    id: `q${i}`, inquiry_date: '2026-11-02', coordinator_id: i % 2 ? 'c1' : 'c2', coordinator_name: null, customer_name: `Customer ${i}`, concern_person: null, contact_number: null,
    source: 'Label', quotation_date: '2026-11-03', sales_employee: null, quotation_no: `QT-${i}`, followups: [], earlier_followups: 1, closing_date: null, status: 'open',
    customer_type: i % 3 ? 'existing' : 'new', amount: null, lost_remark: null, created_at: '2026-11-03', created_by: null, updated_at: '2026-11-03', updated_by: null, ...o,
  }) as Quotation

const list = Array.from({ length: 300 }, (_, i) =>
  i % 3 === 0 ? q(i, { status: 'closed', closing_date: '2026-11-20', amount: 10000 + i }) : i % 3 === 1 ? q(i, { status: 'lost', closing_date: '2026-11-21', lost_remark: i % 2 ? 'Rates are high' : null }) : q(i, {})
)

const render = (quotes: Quotation[]) =>
  renderPerformancePdf({
    period: '1 Nov 2026 – 28 Nov 2026 · by quotation date',
    who: 'Whole team',
    filters: ['Search: Customer'],
    generatedBy: 'Test',
    today: '2026-11-28',
    performance: { team: performanceOf(quotes), people: performanceByPerson(quotes).map((r) => ({ name: r.personId, performance: r.performance })) },
    months: monthlyPerformance(quotes, 'quotation'),
    won: quotes.filter((x) => x.status === 'closed'),
    lost: quotes.filter((x) => x.status === 'lost'),
    open: quotes.filter((x) => x.status === 'open'),
    nameOf: (x) => x.coordinator_id ?? 'Unassigned',
  })

const textOf = (doc: Awaited<ReturnType<typeof render>>) =>
  Array.from({ length: doc.getNumberOfPages() }, (_, p) => JSON.stringify((doc as unknown as { internal: { pages: unknown[] } }).internal.pages[p + 1])).join(' ')

describe('the Quotation Performance PDF (short, 29 Nov 2026)', () => {
  it('writes each coordinator line: quotations, won, lost, open, win rate, value won', () => {
    expect(coordinatorCells('Team', performanceOf(list))).toEqual(['Team', '300', '100', '100', '100', '50%', expect.stringContaining('Rs')])
  })

  it('puts the free-text lost remarks into a few plain reasons', () => {
    expect(lostReasonOf('The customer feels that the quoted rates are too high.')).toBe('Rates too high')
    expect(lostReasonOf('Last response from the customer - "not required due to higher price"')).toBe('Rates too high')
    expect(lostReasonOf('The client is not willing to pay the plate charges.')).toBe('Rates too high')
    expect(lostReasonOf('Shifted to another vendor based on their team’s decision.')).toBe('Went to another vendor')
    expect(lostReasonOf('The customer got the job done elsewhere.')).toBe('Went to another vendor')
    expect(lostReasonOf('Order cancled by marketing team')).toBe('Cancelled, on hold or not needed')
    expect(lostReasonOf('Bid closed')).toBe('Cancelled, on hold or not needed')
    expect(lostReasonOf("No updates from customer's end")).toBe('No reply from the customer')
    expect(lostReasonOf('Customer is not answering the call.')).toBe('No reply from the customer')
    expect(lostReasonOf('Desing finalation pending')).toBe('Waiting on the customer (design, sample, approval)')
    expect(lostReasonOf('Convert into digital')).toBe('Moved to digital or another product')
    expect(lostReasonOf('Wait for the customer sample')).toBe('Waiting on the customer (design, sample, approval)')
    expect(lostReasonOf('Samples are rejected')).toBe('Other reasons')
    expect(lostReasonOf('Requested delivery within 7 days')).toBe('Other reasons')
    expect(lostReasonOf('  ')).toBe('No remark written')
    expect(lostReasonOf(null)).toBe('No remark written')

    const lost = [q(1, { lost_remark: 'rate is high' }), q(2, { lost_remark: 'due to high rates' }), q(3, { lost_remark: null }), q(4, { lost_remark: 'something else' }), q(5, { lost_remark: 'no update' })]
    expect(lostReasons(lost)).toEqual([
      { reason: 'Rates too high', count: 2, share: 40 },
      { reason: 'No reply from the customer', count: 1, share: 20 },
      { reason: 'Other reasons', count: 1, share: 20 },
      { reason: 'No remark written', count: 1, share: 20 },
    ])
  })

  it('counts each customer once per coordinator: with a win, still open or only lost', () => {
    const name = (x: Quotation) => (x.coordinator_id === 'c1' ? 'Pragati Patel' : 'Diya Prajapati')
    const rows = customersByCoordinator(
      [
        q(1, { coordinator_id: 'c1', customer_name: 'Acme Pvt Ltd', status: 'closed', amount: 5000 }),
        q(2, { coordinator_id: 'c1', customer_name: 'ACME Private Limited', status: 'lost' }),
        q(3, { coordinator_id: 'c1', customer_name: 'Beta Foods', status: 'open' }),
        q(4, { coordinator_id: 'c1', customer_name: 'Beta Foods', status: 'lost' }),
        q(5, { coordinator_id: 'c2', customer_name: 'Gamma', status: 'lost' }),
      ],
      name
    )
    expect(rows).toEqual([
      { name: 'Diya Prajapati', customers: 1, withWin: 0, stillOpen: 0, onlyLost: 1 },
      { name: 'Pragati Patel', customers: 2, withWin: 1, stillOpen: 1, onlyLost: 0 },
    ])
  })

  it('lists the top customers by value won', () => {
    const top = topCustomers(
      [
        q(1, { customer_name: 'Acme Pvt Ltd', status: 'closed', amount: 5000 }),
        q(2, { customer_name: 'ACME Private Limited', status: 'closed', amount: 7000 }),
        q(3, { customer_name: 'Beta', status: 'closed', amount: 9000 }),
        q(4, { customer_name: 'Gamma', status: 'lost' }),
      ],
      (x) => x.coordinator_id ?? '-'
    )
    expect(top.map((c) => [c.customer, c.won, c.valueWon])).toEqual([['Acme Pvt Ltd', 2, 12000], ['Beta', 1, 9000]])
  })

  it('stays short however many quotations there are, with every section and no long lists', async () => {
    const doc = await render(list)
    expect(doc.getNumberOfPages()).toBeLessThanOrEqual(3)
    const text = textOf(doc)
    for (const part of ['By coordinator', 'Why quotations were lost', 'Rates too high', 'No remark written', 'Customers by coordinator', 'With a win', 'Month by month', 'Top 10 customers by value won', 'Win rate']) {
      expect(text).toContain(part)
    }
    // No order-by-order lists and no points any more.
    for (const gone of ['QT-0', 'Customer by customer', 'Avg score', 'Points']) expect(text).not.toContain(gone)
    // An empty report still renders.
    expect((await render([])).getNumberOfPages()).toBeGreaterThanOrEqual(1)
  })
})
