/**
 * The staff names from the GPP User Master portal (30 Nov 2026).
 *
 * The server alone holds the portal's key (MASTER_API_KEY, with the app code
 * MASTER_APP_CODE) and only ever reads GET /api/v1/employees. Of what comes
 * back it uses the employee code and full name of the people in
 * shared/staff-links.ts, and keeps just those (staff-names.json beside the
 * Weekly KPI saves): no phone, email, username or anybody else. A name that
 * changes keeps the ones before it, so records saved under them still match.
 * A read that fails, or looks wrong, leaves the names as they were.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STAFF_LINKS } from '../../../shared/staff-links'
import { setStaffNames, staffNameKey, type StaffName } from '../../../shared/staff-names'
import type { MasterApiConfig } from '../../config'
import type { Logger } from '../../logger'

export const STAFF_NAMES_FILE = 'staff-names.json'
export const STAFF_NAMES_READ_MS = 6 * 60 * 60 * 1000
const TIMEOUT_MS = 30_000
const MAX_NAME = 120

interface NamesFile {
  version: 1
  /** When the portal was last read well (ISO). */
  readAt: string
  names: StaffName[]
}

interface Deps {
  config: MasterApiConfig | undefined
  dir: string
  logger: Logger
  fetch?: typeof fetch
  now?: () => Date
}

export interface StaffNamesSource {
  /** Reads the portal; true when it was read well. Never throws. */
  refresh(): Promise<boolean>
}

const isName = (n: unknown): n is StaffName =>
  Boolean(n) && typeof (n as StaffName).code === 'string' && typeof (n as StaffName).name === 'string'

/** The linked people's full names in the portal's answer, by employee code. Throws when it is not a usable list. */
export function linkedNames(body: unknown): Map<string, string> {
  if (!Array.isArray(body)) throw new Error('The master portal sent something that is not a staff list.')
  const wanted = new Set(STAFF_LINKS.map((l) => l.code))
  const out = new Map<string, string>()
  for (const row of body as { employeeCode?: unknown; fullName?: unknown }[]) {
    const code = typeof row?.employeeCode === 'string' ? row.employeeCode.trim() : ''
    if (!wanted.has(code)) continue
    const name = typeof row.fullName === 'string' ? row.fullName.replace(/\s+/g, ' ').trim() : ''
    if (out.has(code)) throw new Error(`The master portal lists employee code ${code} more than once.`)
    if (name && name.length <= MAX_NAME) out.set(code, name)
  }
  // Someone may leave the portal; most of them missing at once is a wrong answer, not news.
  if (out.size < wanted.size / 2) throw new Error(`The master portal named only ${out.size} of the ${wanted.size} linked people.`)
  return out
}

/** The names as held, with what the portal says now; a changed name keeps the ones before it. */
export function mergeNames(held: readonly StaffName[], fresh: ReadonlyMap<string, string>): StaffName[] {
  const before = new Map(held.map((n) => [n.code, n]))
  const out: StaffName[] = []
  for (const link of STAFF_LINKS) {
    const old = before.get(link.code)
    const was = old ? [old.name, ...(old.was ?? [])] : []
    const name = fresh.get(link.code) ?? old?.name
    if (!name) continue
    const earlier = [...new Map(was.filter((n) => staffNameKey(n) !== staffNameKey(name)).map((n) => [staffNameKey(n), n])).values()]
    out.push({ code: link.code, name, ...(earlier.length ? { was: earlier } : {}) })
  }
  return out
}

export function createStaffNamesSource(deps: Deps): StaffNamesSource {
  const now = deps.now ?? (() => new Date())
  const doFetch = deps.fetch ?? fetch
  const path = join(deps.dir, STAFF_NAMES_FILE)

  let held: StaffName[] = []
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as NamesFile
      held = (Array.isArray(parsed?.names) ? parsed.names : []).filter(isName)
    } catch (err) {
      deps.logger.warn('staff names: saved names not read; using the built-in ones', { error: err instanceof Error ? err.message : String(err) })
    }
  }
  setStaffNames(held)

  return {
    async refresh() {
      const { config } = deps
      if (!config) return false
      try {
        const response = await doFetch(`${config.url}/api/v1/employees`, {
          headers: { 'X-API-Key': config.key, 'X-App-Code': config.appCode, Accept: 'application/json' },
          // The key goes to the portal and nowhere it might point to.
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: { code?: unknown } } | null
          throw new Error(`The master portal answered HTTP ${response.status}${typeof body?.error?.code === 'string' ? ` (${body.error.code})` : ''}.`)
        }
        const next = mergeNames(held, linkedNames(await response.json()))
        const before = new Map(held.map((n) => [n.code, n.name]))
        const changed = next.filter((n) => before.get(n.code) !== n.name).length
        const file: NamesFile = { version: 1, readAt: now().toISOString(), names: next }
        mkdirSync(deps.dir, { recursive: true })
        writeFileSync(`${path}.tmp`, JSON.stringify(file))
        renameSync(`${path}.tmp`, path)
        held = next
        setStaffNames(held)
        deps.logger.info('staff names: master portal read', { linked: next.length, changed })
        return true
      } catch (err) {
        deps.logger.warn('staff names: master portal not read; names stay as they were', { error: err instanceof Error ? err.message : String(err) })
        return false
      }
    },
  }
}

/** Reads the portal shortly after the server starts, then every STAFF_NAMES_READ_MS. */
export function startStaffNameReads(source: StaffNamesSource): () => void {
  const first = setTimeout(() => void source.refresh(), 10_000)
  const timer = setInterval(() => void source.refresh(), STAFF_NAMES_READ_MS)
  first.unref?.()
  timer.unref?.()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
