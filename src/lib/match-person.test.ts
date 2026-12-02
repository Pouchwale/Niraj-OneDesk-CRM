import { describe, expect, it } from 'vitest'

import { resolveResponsible } from './match-person'
import { pickDate, sheetDateCandidates } from './sheet-dates'

describe('resolveResponsible', () => {
  const people = [
    { id: 'coord-3', full_name: 'Devyani Vaghela' },
    { id: 'coord-4', full_name: 'Pragati Patel' },
    { id: 'coord-9', full_name: 'Pragati Shah' },
  ]

  it('matches a full or first name to the user, any case', () => {
    expect(resolveResponsible('Devyani Vaghela', people)).toBe('coord-3')
    expect(resolveResponsible(' devyani ', people)).toBe('coord-3')
  })

  it('keeps departments and unclear first names as written', () => {
    expect(resolveResponsible('Production side', people)).toBe('Production side')
    expect(resolveResponsible('Pragati', people)).toBe('Pragati')
    expect(resolveResponsible('', people)).toBeNull()
  })

  it('matches "Disha A" and "Disha c" by the start of the surname', () => {
    const dishas = [
      { id: 'disha-a', full_name: 'Disha Acharya' },
      { id: 'disha-c', full_name: 'Disha Chaudhary' },
    ]
    expect(resolveResponsible('Disha A', dishas)).toBe('disha-a')
    expect(resolveResponsible('Disha c', dishas)).toBe('disha-c')
  })
})

describe('dates from a sheet', () => {
  it('reads text as MM/DD/YYYY (DD/MM when the first part is over 12) and offers both ways for an Excel date', () => {
    expect(sheetDateCandidates('07/24/2026')).toEqual(['2026-07-24'])
    expect(sheetDateCandidates('22/05/2026')).toEqual(['2026-05-22'])
    expect(sheetDateCandidates(46298)).toEqual(['2026-10-03', '2026-03-10'])
    expect(sheetDateCandidates(46067)).toEqual(['2026-02-14'])
    expect(sheetDateCandidates('')).toEqual([])
  })

  it('picks the reading nearest the anchor, and not one after today', () => {
    expect(pickDate(['2026-10-03', '2026-03-10'], '2026-03-01', '2026-11-05')).toBe('2026-03-10')
    expect(pickDate(['2026-11-08', '2026-08-11'], '2026-11-01', '2026-11-05')).toBe('2026-08-11')
  })
})
