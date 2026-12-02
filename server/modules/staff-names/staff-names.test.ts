/** Reading the staff names from the master portal (30 Nov 2026): only what is needed, and never a wrong answer over a good one. */

import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { STAFF_LINKS } from '../../../shared/staff-links'
import { currentStaffNames, portalCoordinatorName, setStaffNames } from '../../../shared/staff-names'
import { loadConfig } from '../../config'
import { createLogger } from '../../logger'
import { createStaffNamesSource, linkedNames, STAFF_NAMES_FILE } from './source'

afterEach(() => setStaffNames(null))

const KEY = 'test-key-not-real'
const config = { url: 'http://portal.test', key: KEY, appCode: 'TESTAPP' }
const dir = () => mkdtempSync(join(tmpdir(), 'staff-names-'))
const staff = (changes: Record<string, string> = {}) => [
  ...STAFF_LINKS.map((l) => ({ id: 1, employeeCode: l.code, fullName: changes[l.code] ?? l.name, phone: '9999999999', email: 'a@b.test', username: 'someone', status: 'active' })),
  { id: 2, employeeCode: 'GP3.99999', fullName: 'Not Linked Person', phone: '8888888888', email: 'c@d.test' },
]

function portal(answer: () => Response | Promise<Response>, at = dir()) {
  const lines: string[] = []
  const calls: { url: string; init: RequestInit }[] = []
  const source = createStaffNamesSource({
    config,
    dir: at,
    logger: createLogger({ level: 'debug', write: (line: string) => void lines.push(line) }),
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} })
      return answer()
    }) as typeof fetch,
  })
  return { source, at, lines, calls, saved: () => readFileSync(join(at, STAFF_NAMES_FILE), 'utf8') }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('reading the portal', () => {
  it('only reads the staff list, with the key and app code, and follows no redirect', async () => {
    const p = portal(() => json(staff()))
    expect(await p.source.refresh()).toBe(true)
    expect(p.calls).toHaveLength(1)
    expect(p.calls[0].url).toBe('http://portal.test/api/v1/employees')
    expect(p.calls[0].init.method ?? 'GET').toBe('GET')
    expect(p.calls[0].init.redirect).toBe('error')
    expect(p.calls[0].init.headers).toMatchObject({ 'X-API-Key': KEY, 'X-App-Code': 'TESTAPP' })
  })

  it('keeps the linked codes and names only: no phone, email, username, key or anybody else', async () => {
    const p = portal(() => json(staff()))
    await p.source.refresh()
    expect(JSON.parse(p.saved()).names).toHaveLength(STAFF_LINKS.length)
    for (const secret of ['9999999999', 'a@b.test', 'someone', 'Not Linked', KEY]) {
      expect(p.saved()).not.toContain(secret)
      expect(p.lines.join('\n')).not.toContain(secret)
      expect(JSON.stringify(currentStaffNames())).not.toContain(secret)
    }
  })

  it('takes a changed name, keeps the one before it, and holds both over a restart', async () => {
    const at = dir()
    await portal(() => json(staff()), at).source.refresh()
    await portal(() => json(staff({ 'GP3.639': '  Pragati   R. Mehta ' })), at).source.refresh()
    expect(portalCoordinatorName('Pragati')).toBe('Pragati R. Mehta')
    setStaffNames(null)
    portal(() => json({}, 500), at)
    expect(portalCoordinatorName('Pragati Rajeshkumar Patel')).toBe('Pragati R. Mehta')
    expect(currentStaffNames().find((n) => n.code === 'GP3.639')).toEqual({ code: 'GP3.639', name: 'Pragati R. Mehta', was: ['Pragati Rajeshkumar Patel'] })
  })

  it.each([
    ['a refused key', () => json({ error: { code: 'invalid_api_key' } }, 401)],
    ['a server error', () => new Response('<html>down</html>', { status: 502 })],
    ['something that is not a list', () => json({ employees: [] })],
    ['an empty list', () => json([])],
    ['most people missing', () => json(staff().slice(0, 5))],
    ['a code listed twice', () => json([...staff(), staff()[0]])],
    ['a page instead of data', () => new Response('<html></html>')],
    ['no answer', () => Promise.reject(new Error('network down'))],
  ])('leaves the names as they were after %s', async (_what, bad) => {
    const at = dir()
    await portal(() => json(staff({ 'GP3.639': 'Pragati R. Mehta' })), at).source.refresh()
    const p = portal(bad as () => Response, at)
    const held = p.saved()
    expect(await p.source.refresh()).toBe(false)
    expect(p.saved()).toBe(held)
    expect(portalCoordinatorName('Pragati')).toBe('Pragati R. Mehta')
    expect(p.lines.join('\n')).not.toContain(KEY)
  })

  it('keeps the name of someone who leaves the portal, or comes back blank', () => {
    const rows = staff().filter((r) => r.employeeCode !== 'GP3.997').map((r) => (r.employeeCode === 'GP3.639' ? { ...r, fullName: '  ' } : r))
    const names = linkedNames(rows)
    expect(names.has('GP3.997')).toBe(false)
    expect(names.has('GP3.639')).toBe(false)
    expect(names.size).toBe(STAFF_LINKS.length - 2)
  })

  it('starts on the built-in names when the saved file is broken', () => {
    const at = dir()
    writeFileSync(join(at, STAFF_NAMES_FILE), '{ broken')
    portal(() => json([]), at)
    expect(portalCoordinatorName('Pragati')).toBe('Pragati Rajeshkumar Patel')
  })
})

describe('the settings', () => {
  it('need both the key and the app code', () => {
    expect(loadConfig({}).masterApi).toBeUndefined()
    expect(loadConfig({ MASTER_API_KEY: 'k' }).masterApi).toBeUndefined()
    expect(loadConfig({ MASTER_APP_CODE: 'A' }).masterApi).toBeUndefined()
    expect(loadConfig({ MASTER_API_KEY: ' k ', MASTER_APP_CODE: ' A ' }).masterApi).toEqual({ url: 'https://master-portal.replit.app', key: 'k', appCode: 'A' })
  })
})
