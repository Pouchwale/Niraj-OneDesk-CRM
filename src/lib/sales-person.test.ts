/** Filtering payments by one or several sales persons (30 Nov 2026). */

import { describe, expect, it } from 'vitest'
import { SALES_NONE_KEY, matchesSalesPerson, salesPersonFinder, salesPersonOf, salesPersonOptions, withSalesPersons } from './sales-person'

const row = (bp_code: string, sales_person_name: string | null, status: 'overdue' | 'critical' | 'settled' = 'overdue') => ({ bp_code, sales_person_name, status })

describe('a sales person', () => {
  it('is the same however the name is capitalised or spaced, and blank is nobody', () => {
    expect(salesPersonOf('  Atul   GUPTA ').key).toBe(salesPersonOf('Atul Gupta').key)
    for (const blank of [null, undefined, '', '   ']) expect(salesPersonOf(blank)).toEqual({ key: SALES_NONE_KEY, name: 'No sales person' })
    // Somebody called "none" is still a person.
    expect(salesPersonOf('none').key).not.toBe(SALES_NONE_KEY)
  })
})

describe('an Active Payments customer', () => {
  it('gets the name by BP code, the balance listed now before a settled one, whatever the order', () => {
    const rows = [row('C1', 'Old Name', 'settled'), row('c1 ', 'New Name'), row('C2', 'Last Known', 'settled')]
    for (const list of [rows, [...rows].reverse()]) {
      const find = salesPersonFinder(list)
      expect(find(' C1').name).toBe('New Name')
      expect(find('C2').name).toBe('Last Known')
    }
  })

  it('keeps the last known name when the balance listed now has none', () => {
    expect(salesPersonFinder([row('C1', ' '), row('C1', 'Last Known', 'settled')])('C1').name).toBe('Last Known')
  })

  it('has nobody when the sheet never listed them, or there is no code to find them by', () => {
    const find = salesPersonFinder([row('C1', 'Atul Gupta'), row('', 'No Code')])
    for (const code of ['C9', '', null, undefined]) expect(find(code).key).toBe(SALES_NONE_KEY)
  })
})

describe('choosing', () => {
  const a = salesPersonOf('Atul Gupta')
  const b = salesPersonOf('Shail Patel')
  const none = salesPersonOf(null)

  it('nobody shows everybody; several show the rows of each of them', () => {
    const shown = (chosen: string[]) => [a, b, none].filter((p) => matchesSalesPerson(p, chosen))
    expect(shown([])).toEqual([a, b, none])
    expect(shown([a.key])).toEqual([a])
    expect(shown([a.key, none.key])).toEqual([a, none])
    expect(shown(['name:somebody else'])).toEqual([])
  })

  it('offers each person once, by name, with their rows and exact money, and nobody last', () => {
    const rows = [
      { who: 'Shail Patel', money: 0.1 },
      { who: null, money: 5 },
      { who: 'shail  patel', money: 0.2 },
      { who: 'Atul Gupta', money: 10 },
    ]
    const options = salesPersonOptions(rows, (r) => salesPersonOf(r.who), (r) => r.money)
    expect(options.map((o) => [o.name, o.rows, o.amount])).toEqual([['Atul Gupta', 1, 10], ['Shail Patel', 2, 0.3], ['No sales person', 1, 5]])
  })

  it('is kept in the address beside the other filters, names with odd characters too', () => {
    const odd = salesPersonOf('R & D, Team + Co').key
    const params = withSalesPersons(new URLSearchParams('status=critical&sales=old'), [a.key, odd])
    const reread = new URLSearchParams(params.toString())
    expect(reread.getAll('sales')).toEqual([a.key, odd])
    expect(reread.get('status')).toBe('critical')
    expect(withSalesPersons(reread, []).toString()).toBe('status=critical')
  })
})
