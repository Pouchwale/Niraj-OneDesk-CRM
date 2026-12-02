/** Staff names from the master portal (30 Nov 2026): shown and saved under the portal's name, matched exactly as before. */

import { afterEach, describe, expect, it } from 'vitest'
import { STAFF_LINKS } from '../../shared/staff-links'
import {
  accountDisplayName,
  accountIdByPortalName,
  accountMatchName,
  coordinatorNameKey,
  portalCoordinatorName,
  portalSalesName,
  setStaffNames,
  staffNameKey,
  withPortalNames,
} from '../../shared/staff-names'
import { coordinatorMatcher } from '../../server/modules/presales/match'
import { matchCoordinator } from './coordinator-aliases'
import { resolveResponsible } from './match-person'
import { keptOwner } from './demo-companies'
import { scoreTwoDays } from '@/features/snapshots/transform'
import type { SnapshotTableRow } from '../../shared/snapshots'

afterEach(() => setStaffNames(null))

const accounts = STAFF_LINKS.filter((l) => l.accountId && l.crmName)

describe('the links', () => {
  it('have one entry per employee code and account', () => {
    expect(new Set(STAFF_LINKS.map((l) => l.code)).size).toBe(STAFF_LINKS.length)
    expect(new Set(accounts.map((l) => l.accountId)).size).toBe(accounts.length)
    expect(accounts).toHaveLength(12)
  })

  it('give every spelling one person', () => {
    for (const l of STAFF_LINKS) {
      for (const s of [l.name, l.crmName ?? l.name, ...(l.coordinatorAs ?? [])]) expect(portalCoordinatorName(s)).toBe(l.name)
      for (const s of [l.name, l.crmName ?? l.name, ...(l.salesAs ?? [])]) expect(portalSalesName(s)).toBe(l.name)
    }
  })
})

describe('what is shown and saved', () => {
  it('is the portal name, whatever the case and spacing', () => {
    expect(portalCoordinatorName('  pragati ')).toBe('Pragati Rajeshkumar Patel')
    expect(portalCoordinatorName('Vishwa Vyas')).toBe('Vishva Shaileshkumar Vyas')
    expect(portalCoordinatorName('Avani Patel')).toBe('Avani Hitendrakumar Bhavsar')
    expect(portalSalesName('Swarup Sir')).toBe('Swarup Rajgor')
    expect(portalSalesName('SHAIL SIR')).toBe('Shail Patel')
  })

  it('leaves alone a name nobody approved, or that could be several people', () => {
    for (const n of ['Pragati / Devyani', 'other', 'Jay Vyas', 'Jyoti Bind', 'Akash Patel', 'Bhakti', '', null, undefined]) expect(portalCoordinatorName(n)).toBe(n)
    for (const n of ['Diya', 'Chetan bhai', 'Jay bhai', 'N/A', 'Prismtec']) expect(portalSalesName(n)).toBe(n)
  })

  it('changes only the staff fields of a record, never the customer contact', () => {
    const quotation = { id: 'q', coordinator_name: 'Diya', sales_employee: 'Shail sir', concern_person: 'Pragati', customer_name: 'Krina Shah' }
    expect(withPortalNames(quotation)).toEqual({
      ...quotation,
      coordinator_name: 'Diyaben Mukeshkumar Prajapati',
      sales_employee: 'Shail Patel',
    })
    const done = withPortalNames(quotation)
    expect(withPortalNames(done)).toBe(done)
  })

  it('shows accounts under the portal name, unless the administrator typed another', () => {
    for (const l of accounts) {
      expect(accountDisplayName(l.accountId!, l.crmName!)).toBe(l.name)
      expect(accountDisplayName(l.accountId!, l.name)).toBe(l.name)
      expect(accountDisplayName(l.accountId!, 'Somebody Else')).toBe('Somebody Else')
    }
    expect(accountDisplayName('user-new', 'Pragati Patel')).toBe('Pragati Patel')
  })
})

describe('a name the portal changes', () => {
  it('is followed by employee code, and the names before it still count', () => {
    setStaffNames([{ code: 'GP3.639', name: 'Pragati R. Mehta', was: ['Pragati Interim'] }])
    for (const n of ['Pragati', 'Pragati Patel', 'Pragati Rajeshkumar Patel', 'Pragati Interim', 'pragati r. mehta']) expect(portalCoordinatorName(n)).toBe('Pragati R. Mehta')
    expect(accountDisplayName('coord-1', 'Pragati Rajeshkumar Patel')).toBe('Pragati R. Mehta')
    expect(accountMatchName('coord-1', 'Pragati R. Mehta')).toBe('Pragati Patel')
    expect(accountIdByPortalName('Pragati Interim')).toBe('coord-1')
    // Everybody else keeps theirs.
    expect(portalCoordinatorName('Devyani')).toBe('Devyani Chandrasingh Vaghela')
  })

  it('never makes one spelling mean two people', () => {
    setStaffNames([{ code: 'GP3.711', name: 'Pragati Rajeshkumar Patel' }])
    expect(accountIdByPortalName('Pragati Rajeshkumar Patel')).toBeNull()
    expect(portalCoordinatorName('Pragati Rajeshkumar Patel')).toBe('Pragati Rajeshkumar Patel')
  })
})

describe('matching', () => {
  const before = accounts.map((l) => ({ id: l.accountId!, name: l.crmName!, full_name: l.crmName!, email: `${l.accountId}@x.test`, username: l.accountId! }))
  const after = before.map((p) => ({ ...p, name: accountDisplayName(p.id, p.name), full_name: accountDisplayName(p.id, p.name) }))
  // Everything a file might write: full names, first names, surnames, initials, reversed, near misses, strangers.
  const written = [
    ...new Set([
      ...accounts.flatMap((l) => {
        const [first, last] = l.crmName!.split(' ')
        return [l.crmName!, l.crmName!.toUpperCase(), first, last, `${last} ${first}`, `${first} ${last[0]}`, `${first[0]} ${last}`, `${last}, ${first}`, `${first} ${last}a`, `${l.crmName} (GP3)`, ...(l.coordinatorAs ?? [])]
      }),
      'Diya Chawla', 'Aniketa Parmar', 'Avani Bhavsar', 'Jay Vyas', 'Nehal Shah', 'Patel', 'Mukeshkumar', 'other', '', '-', 'Pragati / Devyani',
    ]),
  ]

  it('finds the same person as before for everything the files write', () => {
    const [old, now] = [coordinatorMatcher(before), coordinatorMatcher(after)]
    for (const w of written) {
      expect([w, now(w)]).toEqual([w, old(w)])
      const a = matchCoordinator(w, new Map(), before)
      const b = matchCoordinator(w, new Map(), after)
      expect([w, b?.coordinatorId, b?.confidence, b?.method]).toEqual([w, a?.coordinatorId, a?.confidence, a?.method])
      expect([w, resolveResponsible(w, after)]).toEqual([w, resolveResponsible(w, before)])
    }
  })

  it('also finds the portal names, with full confidence', () => {
    const now = coordinatorMatcher(after)
    for (const l of accounts) {
      expect(now(l.name)).toBe(l.accountId)
      expect(now(l.name.toUpperCase())).toBe(l.accountId)
      expect(matchCoordinator(l.name, new Map(), after)).toMatchObject({ coordinatorId: l.accountId, confidence: 0.98 })
      expect(resolveResponsible(l.name, after)).toBe(l.accountId)
    }
  })

  it('never gives a portal name to an account that is not there', () => {
    const someoneElse = [{ id: 'c9', name: 'Someone Else' }]
    expect(coordinatorMatcher(someoneElse)('Pragati Rajeshkumar Patel')).toBeNull()
  })

  it('treats the old and the new name as the same when the file is read again', () => {
    expect(coordinatorNameKey('Pragati')).toBe(coordinatorNameKey('Pragati Rajeshkumar Patel'))
    const held = { assigned_coordinator_id: 'coord-4', coordinator_name: 'Vishva Shaileshkumar Vyas' }
    expect(keptOwner(held, { assigned_coordinator_id: null, coordinator_name: 'Vishwa Vyas' })).toBe('coord-4')
    expect(keptOwner(held, { assigned_coordinator_id: null, coordinator_name: 'Jay Vyas' })).toBeNull()
    expect(staffNameKey('  A   b ')).toBe('a b')
  })
})

describe('Overdue Scoring across the change', () => {
  const day = (name: string, due: number): SnapshotTableRow[] => [
    { coordinatorId: 'coord-1', coordinatorName: name, balanceDue: due, due0to30: 0, due31to60: due, due61to90: 0, due91to120: 0, due121Plus: 1000, target0to120: due * 0.1, target121Plus: 100 },
  ]

  it('gives the same score when the name changed between the two Saturdays', () => {
    const same = scoreTwoDays(day('Pragati Patel', 5000), day('Pragati Patel', 4000))
    const changed = scoreTwoDays(day('Pragati Patel', 5000), day('Pragati Rajeshkumar Patel', 4000))
    expect(same.rows).toHaveLength(1)
    expect(changed.rows).toEqual([{ ...same.rows[0], coordinatorName: 'Pragati Rajeshkumar Patel' }])
    expect(changed.flags).toEqual(same.flags)
  })
})
