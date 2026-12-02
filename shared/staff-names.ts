/**
 * Staff names as the GPP User Master portal writes them (30 Nov 2026, the
 * user's request), on every screen and in what the CRM saves.
 *
 * Showing and matching are kept apart on purpose. The portal's name is what is
 * shown and saved ("Pragati Rajeshkumar Patel"). The files the CRM reads (OTIF,
 * the payments workbook, Pre Sales, the inventory app) still write the old
 * names, so people are FOUND exactly as before, by the account's old name
 * (accountMatchName) or by the portal's full name (accountIdByPortalName).
 * Owners and scores therefore do not move when a shown name changes.
 *
 * The links are in staff-links.ts, by employee code. The server reads the
 * portal (server/modules/staff-names) and passes the names on with the session;
 * without it the names of 30 Nov 2026 are used. Pure; shared by the server and
 * the browser.
 */

import { STAFF_LINKS, type StaffLink } from './staff-links'

/** A linked person's name in the portal now, and the names it had before. */
export interface StaffName {
  code: string
  name: string
  was?: readonly string[]
}

/** A name as compared: case and spacing aside. */
export const staffNameKey = (name: string | null | undefined) => (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

interface Person {
  link: StaffLink
  name: string
  /** Every full name the portal has given them. */
  portal: Set<string>
}

interface Directory {
  byAccount: Map<string, Person>
  byPortalName: Map<string, Person>
  coordinators: Map<string, Person>
  sales: Map<string, Person>
}

function build(names: readonly StaffName[]): Directory {
  const now = new Map(names.map((n) => [n.code, n]))
  const people = STAFF_LINKS.map((link): Person => {
    const fresh = now.get(link.code)
    const name = fresh?.name.trim() || link.name
    return { link, name, portal: new Set([link.name, name, ...(fresh?.was ?? [])].map(staffNameKey)) }
  })
  /** Each spelling to its person; one that would mean two people means nobody. */
  const index = (spellings: (p: Person) => Iterable<string>) => {
    const out = new Map<string, Person | null>()
    for (const p of people) {
      for (const s of spellings(p)) {
        const key = staffNameKey(s)
        if (key) out.set(key, out.has(key) && out.get(key) !== p ? null : p)
      }
    }
    return new Map([...out].filter((e): e is [string, Person] => e[1] !== null))
  }
  const own = (p: Person) => (p.link.crmName ? [p.link.crmName] : [])
  return {
    byAccount: new Map(people.filter((p) => p.link.accountId).map((p) => [p.link.accountId!, p])),
    byPortalName: index((p) => p.portal),
    coordinators: index((p) => [...p.portal, ...own(p), ...(p.link.coordinatorAs ?? [])]),
    sales: index((p) => [...p.portal, ...own(p), ...(p.link.salesAs ?? [])]),
  }
}

let given: readonly StaffName[] = []
let directory = build(given)

/** Takes the portal's names as they are now; a person left out keeps the name of 30 Nov 2026. */
export function setStaffNames(names: readonly StaffName[] | null | undefined): void {
  given = names ?? []
  directory = build(given)
}

/** The portal's names last taken, for passing on to the browser. */
export const currentStaffNames = (): readonly StaffName[] => given

/* ===================== Shown and saved ===================== */

/**
 * The name to show for an account. A name the administrator typed that is
 * neither its old one nor one of the portal's is kept as typed.
 */
export function accountDisplayName(accountId: string, stored: string): string {
  const p = directory.byAccount.get(accountId)
  if (!p) return stored
  const key = staffNameKey(stored)
  return key === staffNameKey(p.link.crmName) || p.portal.has(key) ? p.name : stored
}

/** A coordinator's name as the portal writes it; any other name as it is. */
export function portalCoordinatorName<T extends string | null | undefined>(name: T): T {
  return (name ? ((directory.coordinators.get(staffNameKey(name))?.name ?? name) as T) : name)
}

/** A sales person's name as the portal writes it; any other name as it is. */
export function portalSalesName<T extends string | null | undefined>(name: T): T {
  return (name ? ((directory.sales.get(staffNameKey(name))?.name ?? name) as T) : name)
}

/** The fields of the CRM's records that hold a staff name. A quotation's concern_person is the customer's own, so it is not one. */
export interface StaffNamedRecord {
  coordinator_name?: string | null
  sales_person_name?: string | null
  sales_employee?: string | null
}

/** A record with its staff names as the portal writes them; the same object when nothing changes. */
export function withPortalNames<T extends object>(record: T): T {
  const r = record as T & StaffNamedRecord
  const next: StaffNamedRecord = {}
  const take = (field: keyof StaffNamedRecord, name: (v: string) => string) => {
    const value = r[field]
    if (typeof value === 'string' && name(value) !== value) next[field] = name(value)
  }
  take('coordinator_name', portalCoordinatorName)
  take('sales_person_name', portalSalesName)
  take('sales_employee', portalSalesName)
  return Object.keys(next).length ? { ...record, ...next } : record
}

/* ===================== Matched ===================== */

/** The name an account is matched by: its old CRM name, whatever is shown. */
export function accountMatchName(accountId: string, shown: string): string {
  const p = directory.byAccount.get(accountId)
  return p?.link.crmName && accountDisplayName(accountId, shown) === p.name ? p.link.crmName : shown
}

/** The account a full portal name belongs to; null for any other name. */
export function accountIdByPortalName(name: string | null | undefined): string | null {
  return directory.byPortalName.get(staffNameKey(name))?.link.accountId ?? null
}

/** Coordinator names as compared: every spelling of one linked person is the same. */
export function coordinatorNameKey(name: string | null | undefined): string {
  return staffNameKey(portalCoordinatorName(name ?? ''))
}
