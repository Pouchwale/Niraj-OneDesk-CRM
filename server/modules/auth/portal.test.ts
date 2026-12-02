/** Signing in with portal logins (30 Nov 2026), against a pretend portal: the real one is never asked. */

import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTH_ROUTES } from '../../../shared/auth'
import { STAFF_LINKS } from '../../../shared/staff-links'
import { createApp } from '../../app'
import { loadConfig } from '../../config'
import { createLogger } from '../../logger'
import { createAccountStore } from './accounts'
import { createPortalSignIn, linkedPeople, loginRefusal, MAX_PORTAL_CHECKS, PORTAL_CHECK_WINDOW_MS, PORTAL_PEOPLE_FILE } from './portal'

const KEY = 'test-key-not-real'
const TOKEN = 'pretend-token-value'
const CRM = 'Pragati@123'
const PORTAL = 'Pretend#Portal9'
const CODE = 'GP3.639'
const WRONG = 'That username and password do not match an account.'

const userOf = (code: string) => `Portal.${code}`
const staff = (changes: Record<string, object> = {}) => [
  ...STAFF_LINKS.map((l) => ({ employeeCode: l.code, fullName: l.name, username: userOf(l.code), status: 'active', phone: '9999999999', ...changes[l.code] })),
  { employeeCode: 'GP3.99999', fullName: 'Not Linked', username: 'not.linked', status: 'active', phone: '8888888888' },
]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const accepted = (over: object = {}, employee: object = {}) => ({ token: TOKEN, employee: { employeeCode: CODE, status: 'active', ...employee }, ...over })

const dirs: string[] = []
const servers: Server[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'portal-sign-in-'))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function world() {
  const authDir = temp()
  const lines: string[] = []
  const logger = createLogger({ level: 'debug', write: (line: string) => void lines.push(line) })
  const logins: { url: string; init: RequestInit; sent: { username: string; password: string } }[] = []
  const state = {
    now: 1_000_000,
    staff: (): Response | Promise<Response> => json(staff()),
    login: (sent: { username: string; password: string }): Response | Promise<Response> =>
      sent.username === userOf(CODE) && sent.password === PORTAL ? json(accepted()) : json({ error: { code: 'invalid_credentials' } }, 401),
  }
  const make = () =>
    createPortalSignIn({
      config: { url: 'https://portal.test', key: KEY, appCode: 'TESTAPP' },
      dir: authDir,
      logger,
      now: () => state.now,
      fetch: (async (url: string | URL | Request, init: RequestInit = {}) => {
        if (String(url).endsWith('/employees')) return state.staff()
        const sent = JSON.parse(String(init.body))
        logins.push({ url: String(url), init, sent })
        return state.login(sent)
      }) as typeof fetch,
    })
  const portal = make()
  await portal.refresh()

  const accounts = createAccountStore(authDir)
  const app = createApp(loadConfig({ AUTH_DIR: authDir, DATA_DIR: temp(), SNAPSHOT_DIR: temp() }), logger, { accounts, portal })
  const server = createServer(app)
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const at = (path: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`

  const signIn = async (username: unknown, password: unknown, ip = '10.0.0.1') => {
    const res = await fetch(at(AUTH_ROUTES.login), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({ username, password }),
    })
    const raw = await res.text()
    const body = JSON.parse(raw) as { user?: { id: string; role: string }; error?: { message: string } }
    return { status: res.status, raw, id: body.user?.id, role: body.user?.role, message: body.error?.message, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' }
  }
  const me = async (cookie: string) =>
    ((await (await fetch(at(AUTH_ROUTES.me), { headers: { cookie } })).json()) as { user: { id: string } | null }).user?.id ?? null
  const dataStatus = async (cookie: string) => (await fetch(at('/api/score-history'), { headers: { cookie } })).status

  return { authDir, lines, logins, state, make, portal, accounts, signIn, me, dataStatus }
}

describe('either ID with either password', () => {
  it.each([
    ['the CRM ID and CRM password', 'pragati', CRM, 0],
    ['the CRM ID and portal password', 'pragati', PORTAL, 1],
    ['the portal ID and CRM password', userOf(CODE), CRM, 0],
    ['the portal ID, in capitals and with spaces, and portal password', ` ${userOf(CODE).toUpperCase()} `, PORTAL, 1],
    ['the CRM email and portal password', 'pragati@gp3.com', PORTAL, 1],
  ])('opens the same account with %s', async (_what, id, password, asked) => {
    const w = await world()
    expect(await w.signIn(id, password)).toMatchObject({ status: 200, id: 'coord-1', role: 'coordinator' })
    // The CRM password is tried first, so it never goes to the portal.
    expect(w.logins).toHaveLength(asked)
  })

  it('sends the portal its own username over https, with the key and app code, and follows no redirect', async () => {
    const w = await world()
    await w.signIn('pragati', PORTAL)
    expect(w.logins[0].url).toBe('https://portal.test/api/v1/auth/login')
    expect(w.logins[0].sent).toEqual({ username: userOf(CODE), password: PORTAL })
    expect(w.logins[0].init.redirect).toBe('error')
    expect(w.logins[0].init.headers).toMatchObject({ 'X-API-Key': KEY, 'X-App-Code': 'TESTAPP' })
  })

  it('refuses to run without https', () => {
    expect(() =>
      createPortalSignIn({ config: { url: 'http://portal.test', key: KEY, appCode: 'A' }, dir: temp(), logger: createLogger({ level: 'error', write: () => undefined }) })
    ).toThrow('https://')
  })
})

describe('who never reaches the portal', () => {
  it('an unknown ID, an unlinked portal person, the System Administrator and a switched-off account', async () => {
    const w = await world()
    w.accounts.setDisabled('coord-9', true, 'admin-0')
    for (const id of ['nobody', 'not.linked', 'admin', 'vishva', userOf('GP3.640')]) {
      expect(await w.signIn(id, PORTAL)).toMatchObject({ status: 401, message: WRONG })
    }
    expect(w.logins).toHaveLength(0)
    expect(await w.signIn('admin', 'Admin@123')).toMatchObject({ status: 200, id: 'admin-0' })
  })

  it('anything that is not text, or an overlong password', async () => {
    const w = await world()
    expect((await w.signIn({ a: 1 }, PORTAL)).status).toBe(400)
    expect((await w.signIn('pragati', ['x'])).status).toBe(400)
    expect((await w.signIn('pragati', 'x'.repeat(201))).status).toBe(401)
    expect(w.logins).toHaveLength(0)
  })

  it('lets nobody in who was switched off while the portal answered', async () => {
    const w = await world()
    w.state.login = () => {
      w.accounts.setDisabled('coord-1', true, 'admin-0')
      return json(accepted())
    }
    expect(await w.signIn('pragati', PORTAL)).toMatchObject({ status: 403, cookie: '' })
  })

  it('lets nobody in who was suspended while the portal answered', async () => {
    const w = await world()
    w.state.login = async () => {
      w.state.staff = () => json(staff({ [CODE]: { status: 'suspended' } }))
      await w.portal.refresh()
      return json(accepted())
    }
    expect(await w.signIn('pragati', PORTAL)).toMatchObject({ status: 403, cookie: '' })
  })
})

describe('an answer that is not plainly the right, active person', () => {
  it.each([
    ['somebody else', () => json(accepted({}, { employeeCode: 'GP3.711' }))],
    ['no employee code', () => json(accepted({}, { employeeCode: undefined }))],
    ['a suspended person', () => json(accepted({}, { status: 'suspended' }))],
    ['no status', () => json(accepted({}, { status: undefined }))],
    ['no token', () => json(accepted({ token: '' }))],
    ['no employee', () => json({ token: TOKEN })],
    ['an error beside the token', () => json(accepted({ error: { code: 'locked' } }))],
    ['a password that must be changed', () => json(accepted({ mustChangePassword: true }))],
    ['a list', () => json([accepted()])],
    ['a refusal status', () => json(accepted(), 403)],
    ['a web page', () => new Response('<html></html>')],
    ['no answer', () => Promise.reject(new Error(`could not send ${PORTAL}`))],
  ])('is refused, in the same words: %s', async (_what, answer) => {
    const w = await world()
    w.state.login = answer
    expect(await w.signIn('pragati', PORTAL)).toMatchObject({ status: 401, message: WRONG, cookie: '' })
    expect(w.logins).toHaveLength(1)
    expect(w.lines.join('\n')).not.toContain(PORTAL)
  })

  it('is accepted only as the linked employee code exactly', () => {
    expect(loginRefusal(accepted(), CODE)).toBeNull()
    expect(loginRefusal(accepted({}, { employeeCode: 'gp3.639' }), CODE)).toBe('a different employee code')
  })
})

describe('suspended in the portal', () => {
  it('blocks both logins and ends the open session, without switching the account off', async () => {
    const w = await world()
    const { cookie } = await w.signIn('pragati', CRM)
    expect(await w.me(cookie)).toBe('coord-1')
    expect(await w.dataStatus(cookie)).not.toBe(401)

    w.state.staff = () => json(staff({ [CODE]: { status: 'Suspended' } }))
    await w.portal.refresh()
    expect(await w.me(cookie)).toBeNull()
    expect(await w.dataStatus(cookie)).toBe(401)
    expect(await w.signIn('pragati', CRM)).toMatchObject({ status: 403, cookie: '' })
    expect(await w.signIn(userOf(CODE), PORTAL)).toMatchObject({ status: 401, message: WRONG })
    expect(w.logins).toHaveLength(0)
    // Still in the team's lists and scores.
    expect(w.accounts.find('coord-1')?.disabled).toBeUndefined()

    w.state.staff = () => json(staff())
    await w.portal.refresh()
    expect(await w.signIn('pragati', CRM)).toMatchObject({ status: 200 })
  })

  it('still counts after a restart with the portal down, and everyone else signs in with the CRM password', async () => {
    const w = await world()
    w.state.staff = () => json(staff({ [CODE]: { status: 'suspended' } }))
    await w.portal.refresh()
    w.state.staff = () => Promise.reject(new Error('down'))
    w.state.login = () => Promise.reject(new Error('down'))
    expect(await w.portal.refresh()).toBe(false)
    expect(w.portal.isBlocked('coord-1')).toBe(true)
    expect(w.make().isBlocked('coord-1')).toBe(true)
    expect(await w.signIn('niki', 'Niki@123')).toMatchObject({ status: 200, id: 'admin-1' })
  })

  it.each([
    ['not a list', { employees: [] }],
    ['an empty list', []],
    ['most people missing', staff().slice(0, 3)],
    ['a code listed twice', [...staff(), staff()[0]]],
  ])('is not lifted by a wrong answer: %s', async (_what, body) => {
    const w = await world()
    w.state.staff = () => json(staff({ [CODE]: { status: 'suspended' } }))
    await w.portal.refresh()
    w.state.staff = () => json(body)
    expect(await w.portal.refresh()).toBe(false)
    expect(w.portal.isBlocked('coord-1')).toBe(true)
  })

  it('is not lifted by a missing row or a missing status', () => {
    const held = linkedPeople(staff({ [CODE]: { status: 'suspended' } }))
    const statusOf = (rows: object[]) => linkedPeople(rows, held).find((p) => p.code === CODE)?.status
    expect(statusOf(staff().filter((r) => r.employeeCode !== CODE))).toBe('suspended')
    expect(statusOf(staff({ [CODE]: { status: null } }))).toBe('suspended')
  })
})

describe('guessing', () => {
  it('stops asking the portal after a few tries, whichever ID and address they come from', async () => {
    const w = await world()
    for (let i = 0; i < MAX_PORTAL_CHECKS + 4; i++) {
      expect(await w.signIn(i % 2 ? 'pragati' : userOf(CODE), `wrong-${i}`, `10.0.1.${i}`)).toMatchObject({ status: 401, message: WRONG })
    }
    expect(w.logins).toHaveLength(MAX_PORTAL_CHECKS)
    // The CRM password still works, and does not hand out more portal checks.
    expect(await w.signIn('pragati', CRM)).toMatchObject({ status: 200 })
    expect(await w.signIn('pragati', PORTAL)).toMatchObject({ status: 401 })
    expect(w.logins).toHaveLength(MAX_PORTAL_CHECKS)
    w.state.now += PORTAL_CHECK_WINDOW_MS + 1
    expect(await w.signIn('pragati', PORTAL)).toMatchObject({ status: 200 })
  })

  it('cannot get round that by sending the tries together', async () => {
    const w = await world()
    w.state.login = async () => {
      await new Promise((done) => setTimeout(done, 50))
      return json({ error: { code: 'invalid_credentials' } }, 401)
    }
    await Promise.all(Array.from({ length: 12 }, (_, i) => w.signIn('pragati', `wrong-${i}`, `10.0.2.${i}`)))
    expect(w.logins).toHaveLength(MAX_PORTAL_CHECKS)
  })

  it('counts both IDs as one account from one address', async () => {
    const w = await world()
    for (let i = 0; i < 8; i++) await w.signIn(i % 2 ? 'pragati' : userOf(CODE), `wrong-${i}`)
    for (const id of ['pragati', 'pragati@gp3.com', userOf(CODE)]) expect((await w.signIn(id, CRM)).status).toBe(429)
  })

  it('gives the checks back after the portal accepts the person', async () => {
    const w = await world()
    for (let i = 0; i < MAX_PORTAL_CHECKS - 1; i++) await w.signIn('pragati', `wrong-${i}`)
    expect((await w.signIn('pragati', PORTAL)).status).toBe(200)
    expect((await w.signIn('pragati', PORTAL)).status).toBe(200)
  })
})

describe('two people and one ID', () => {
  it('a portal username that is a CRM ID opens the CRM account, and one given to two people opens none', async () => {
    const w = await world()
    w.state.staff = () => json(staff({ [CODE]: { username: 'niki' }, 'GP3.711': { username: 'Same.Name' }, 'GP3.1132': { username: 'same.name' } }))
    await w.portal.refresh()
    expect(await w.signIn('niki', CRM)).toMatchObject({ status: 401 })
    expect(w.portal.accountIdFor('same.name')).toBeNull()
  })
})

describe('what is kept', () => {
  it('only code, username and status on the server; nothing secret in the file, the logs or the browser', async () => {
    const w = await world()
    const { raw } = await w.signIn('pragati', PORTAL)
    await w.signIn('pragati', 'Wrong#Secret1')
    const saved = readFileSync(join(w.authDir, PORTAL_PEOPLE_FILE), 'utf8')
    const { people } = JSON.parse(saved) as { people: object[] }
    expect(people).toHaveLength(12)
    for (const person of people) expect(Object.keys(person).sort()).toEqual(['code', 'status', 'username'])
    for (const secret of [PORTAL, 'Wrong#Secret1', CRM, TOKEN, KEY, '9999999999', 'not.linked']) {
      expect(saved).not.toContain(secret)
      expect(w.lines.join('\n')).not.toContain(secret)
      expect(raw).not.toContain(secret)
    }
    expect(raw).not.toContain(userOf(CODE))
  })
})

describe('the setting', () => {
  it('is off unless it says on and the key and app code are there', () => {
    const both = { MASTER_API_KEY: 'k', MASTER_APP_CODE: 'A' }
    expect(loadConfig(both).portalSignIn).toBe(false)
    expect(loadConfig({ ...both, MASTER_SIGN_IN: 'off' }).portalSignIn).toBe(false)
    expect(loadConfig({ MASTER_SIGN_IN: 'on' }).portalSignIn).toBe(false)
    expect(loadConfig({ ...both, MASTER_SIGN_IN: ' On ' }).portalSignIn).toBe(true)
  })
})
