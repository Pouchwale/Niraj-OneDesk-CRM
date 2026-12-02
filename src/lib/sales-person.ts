/**
 * Filtering payments by sales person, one or several at a time (30 Nov 2026).
 *
 * Only the "CRM OverDue" sheet names a sales person. An Active Payments
 * customer gets theirs from it by BP code: the balance listed there now, else
 * the last one it listed (a settled row). A customer it never listed has none;
 * nothing is guessed.
 */

import { normalizeBpCode } from './bp-code'
import type { OverduePayment } from './types'

export const SALES_NONE_KEY = 'none'

export interface SalesPerson {
  /** `name:<lower case>`, or SALES_NONE_KEY. */
  key: string
  name: string
}

export interface SalesPersonOption extends SalesPerson {
  rows: number
  amount: number
}

const NONE: SalesPerson = { key: SALES_NONE_KEY, name: 'No sales person' }

/** The same person however the file capitalised or spaced them. */
export function salesPersonOf(name: string | null | undefined): SalesPerson {
  const clean = (name ?? '').trim().replace(/\s+/g, ' ')
  return clean ? { key: `name:${clean.toLowerCase()}`, name: clean } : NONE
}

type Listed = Pick<OverduePayment, 'bp_code' | 'sales_person_name' | 'status'>

/** Finds an Active Payments customer's sales person by BP code. */
export function salesPersonFinder(payments: readonly Listed[]): (bpCode: string | null | undefined) => SalesPerson {
  const found = new Map<string, { person: SalesPerson; current: boolean }>()
  for (const p of payments) {
    const code = normalizeBpCode(p.bp_code)
    const person = salesPersonOf(p.sales_person_name)
    if (!code || person.key === SALES_NONE_KEY) continue
    const current = p.status !== 'settled'
    const held = found.get(code)
    if (!held || (current && !held.current)) found.set(code, { person, current })
  }
  return (bpCode) => found.get(normalizeBpCode(bpCode) ?? '')?.person ?? NONE
}

/** Nobody chosen means everybody. */
export function matchesSalesPerson(person: SalesPerson, chosen: readonly string[]): boolean {
  return chosen.length === 0 || chosen.includes(person.key)
}

/** One option per sales person in the rows, by name, with "No sales person" last. */
export function salesPersonOptions<T>(
  rows: readonly T[],
  personOf: (row: T) => SalesPerson,
  amountOf: (row: T) => number
): SalesPersonOption[] {
  // Added in paise, so a long list totals exactly.
  const byKey = new Map<string, { person: SalesPerson; rows: number; paise: number }>()
  for (const row of rows) {
    const person = personOf(row)
    const entry = byKey.get(person.key) ?? { person, rows: 0, paise: 0 }
    entry.rows++
    entry.paise += Math.round((amountOf(row) || 0) * 100)
    byKey.set(person.key, entry)
  }
  return [...byKey.values()]
    .map(({ person, rows: count, paise }) => ({ ...person, rows: count, amount: paise / 100 }))
    .sort(
      (a, b) =>
        Number(a.key === SALES_NONE_KEY) - Number(b.key === SALES_NONE_KEY) ||
        a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
    )
}

/** Kept in the address as `?sales=…&sales=…`, so a reload keeps the choice. */
export const SALES_PARAM = 'sales'

export function withSalesPersons(params: URLSearchParams, chosen: readonly string[]): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete(SALES_PARAM)
  for (const key of chosen) next.append(SALES_PARAM, key)
  return next
}
