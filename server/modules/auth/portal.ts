/**
 * Signing in with a GPP User Master portal login (30 Nov 2026).
 *
 * Only the accounts linked by employee code in shared/staff-links.ts. The
 * portal checks its own passwords: none is copied, saved or logged here, and
 * the token it sends back is dropped. Roles and access stay the CRM's.
 *
 * The staff list is read every few minutes for each linked person's portal
 * username and status, kept in AUTH_DIR and never sent to a browser. Somebody
 * suspended there can use neither login. While the portal is down, the last
 * status read counts and CRM passwords go on working.
 *
 * The portal's setup example shows only { token, employee } or
 * { error: { code } }. Anything that is not plainly the right, active person
 * is therefore a refusal.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STAFF_LINKS } from '../../../shared/staff-links'
import type { MasterApiConfig } from '../../config'
import type { Logger } from '../../logger'

export const PORTAL_PEOPLE_FILE = 'portal-people.json'
export const PORTAL_READ_MS = 5 * 60_000
/**
 * Portal checks per account, from every address together. The portal may lock
 * an account after wrong passwords (its limit is not known), so guessing here
 * must run out first.
 */
export const MAX_PORTAL_CHECKS = 3
export const PORTAL_CHECK_WINDOW_MS = 30 * 60_000
const READ_TIMEOUT_MS = 30_000
const LOGIN_TIMEOUT_MS = 10_000
const MAX_PASSWORD = 200

export interface PortalPerson {
  code: string
  /** Null when the portal gives none, or gives the same one to two people. */
  username: string | null
  /** Lower case, as the portal says it: active, suspended. */
  status: string
}

export interface PortalSignIn {
  /** The CRM account a portal username belongs to, or null. */
  accountIdFor(login: string): string | null
  /** Suspended in the portal, as last read. */
  isBlocked(accountId: string): boolean
  /** Whether the portal accepts this password for the account. Never throws. */
  check(accountId: string, password: string): Promise<boolean>
  /** Reads usernames and statuses; true when they were read well. Never throws. */
  refresh(): Promise<boolean>
}

interface Deps {
  config: MasterApiConfig
  dir: string
  logger: Logger
  fetch?: typeof fetch
  now?: () => number
}

const LINKED = STAFF_LINKS.filter((l) => l.accountId)
const codeOf = new Map(LINKED.map((l) => [l.accountId!, l.code]))
const accountOf = new Map(LINKED.map((l) => [l.code, l.accountId!]))

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The linked people in the portal's staff list. Throws when it is not a usable list. */
export function linkedPeople(body: unknown, held: readonly PortalPerson[] = []): PortalPerson[] {
  if (!Array.isArray(body)) throw new Error('not a staff list')
  const rows = body.filter(isObject)
  const uses = new Map<string, number>()
  for (const row of rows) {
    const name = text(row.username).toLowerCase()
    if (name) uses.set(name, (uses.get(name) ?? 0) + 1)
  }

  const before = new Map(held.map((p) => [p.code, p]))
  const found = new Map<string, PortalPerson>()
  for (const row of rows) {
    const code = text(row.employeeCode)
    if (!accountOf.has(code)) continue
    if (found.has(code)) throw new Error('a linked employee code is listed more than once')
    const username = text(row.username)
    found.set(code, {
      code,
      username: username && uses.get(username.toLowerCase()) === 1 ? username : null,
      // A row without a status says nothing new, so it must not lift a suspension.
      status: text(row.status).toLowerCase() || before.get(code)?.status || '',
    })
  }
  if (found.size < LINKED.length / 2) throw new Error(`only ${found.size} of ${LINKED.length} linked people are listed`)

  // Somebody missing from the list keeps what was last read about them.
  return LINKED.flatMap((l) => found.get(l.code) ?? before.get(l.code) ?? [])
}

/** Why a login answer does not let this person in, or null when it does. Never holds a value from the answer. */
export function loginRefusal(body: unknown, code: string): string | null {
  if (!isObject(body)) return 'not an object'
  if (body.error) return 'it carries an error'
  if (!text(body.token)) return 'no token'
  if (!isObject(body.employee)) return 'no employee'
  const { employee } = body
  if (!text(employee.employeeCode)) return 'no employee code'
  if (employee.employeeCode !== code) return 'a different employee code'
  if (!text(employee.status)) return 'no employee status'
  if (text(employee.status).toLowerCase() !== 'active') return 'not active'
  if (body.mustChangePassword || employee.mustChangePassword) return 'the password must be changed in the portal first'
  return null
}

const isPerson = (p: unknown): p is PortalPerson =>
  isObject(p) &&
  typeof p.code === 'string' &&
  accountOf.has(p.code) &&
  typeof p.status === 'string' &&
  (p.username === null || typeof p.username === 'string')

export function createPortalSignIn(deps: Deps): PortalSignIn {
  const { config, logger } = deps
  // Passwords travel to this address, so it has to be encrypted.
  if (!config.url.startsWith('https://')) throw new Error('Portal sign-in needs an https:// MASTER_API_URL.')

  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const path = join(deps.dir, PORTAL_PEOPLE_FILE)
  const headers = { 'X-API-Key': config.key, 'X-App-Code': config.appCode, Accept: 'application/json' }
  const checks = new Map<string, { count: number; firstAt: number }>()

  let people = new Map<string, PortalPerson>()
  if (existsSync(path)) {
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as { people?: unknown }
      people = new Map((Array.isArray(saved?.people) ? saved.people : []).filter(isPerson).map((p) => [p.code, p]))
    } catch {
      logger.warn('portal sign-in: the saved statuses could not be read')
    }
  }

  const personFor = (accountId: string) => people.get(codeOf.get(accountId) ?? '')

  /** Counted before the portal is asked, so checks sent together cannot slip past the limit. */
  const takeCheck = (accountId: string): boolean => {
    const at = now()
    const used = checks.get(accountId)
    if (!used || at - used.firstAt > PORTAL_CHECK_WINDOW_MS) {
      checks.set(accountId, { count: 1, firstAt: at })
      return true
    }
    if (used.count >= MAX_PORTAL_CHECKS) return false
    used.count++
    return true
  }

  return {
    accountIdFor(login) {
      const wanted = login.trim().toLowerCase()
      if (!wanted) return null
      for (const person of people.values()) {
        if (person.username?.toLowerCase() === wanted) return accountOf.get(person.code) ?? null
      }
      return null
    },

    isBlocked: (accountId) => personFor(accountId)?.status === 'suspended',

    async check(accountId, password) {
      const person = personFor(accountId)
      if (!person?.username || person.status !== 'active' || !password || password.length > MAX_PASSWORD) return false
      if (!takeCheck(accountId)) {
        logger.warn('portal sign-in: too many checks, the portal was not asked', { user: accountId })
        return false
      }
      try {
        const response = await doFetch(`${config.url}/api/v1/auth/login`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: person.username, password }),
          // The password and the key go to the portal and nowhere it might point to.
          redirect: 'error',
          signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
        })
        if (!response.ok) {
          logger.warn('portal sign-in: refused by the portal', { user: accountId, status: response.status })
          return false
        }
        const refusal = loginRefusal(await response.json(), person.code)
        if (refusal) {
          logger.warn('portal sign-in: answer not accepted', { user: accountId, reason: refusal })
          return false
        }
        checks.delete(accountId)
        return true
      } catch {
        // Nothing from the error: it could quote what was sent or what came back.
        logger.warn('portal sign-in: no usable answer', { user: accountId })
        return false
      }
    },

    async refresh() {
      try {
        const response = await doFetch(`${config.url}/api/v1/employees`, {
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const next = linkedPeople(await response.json(), [...people.values()])
        // In force at once: a disk that cannot be written must not hold up a suspension.
        people = new Map(next.map((p) => [p.code, p]))
        mkdirSync(deps.dir, { recursive: true })
        writeFileSync(`${path}.tmp`, JSON.stringify({ version: 1, readAt: new Date(now()).toISOString(), people: next }))
        renameSync(`${path}.tmp`, path)
        return true
      } catch (err) {
        logger.warn('portal sign-in: statuses not updated', { error: err instanceof Error ? err.message : String(err) })
        return false
      }
    },
  }
}

/** Reads the portal as the server starts, then every PORTAL_READ_MS. */
export function startPortalReads(portal: PortalSignIn): () => void {
  void portal.refresh()
  const timer = setInterval(() => void portal.refresh(), PORTAL_READ_MS)
  timer.unref?.()
  return () => clearInterval(timer)
}
