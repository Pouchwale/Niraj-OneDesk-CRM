/**
 * Master API keys (2 Dec 2026): made in the Admin Panel by ticking submodules,
 * used by office apps on /api/v1 with the X-API-Key header.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTH_ROUTES } from '../../../shared/auth'
import { API_KEY_HEADER, type ApiKeyMade } from '../../../shared/api-keys'
import type { Company, DecisionRequest } from '../../../src/lib/types'
import { createApiApp } from '../../app'
import { loadConfig } from '../../config'
import { createLogger } from '../../logger'
import { API_KEYS_FILE, checkKeyRequest, createApiKeys } from './keys'

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => (s.closeAllConnections(), s.close(done)))))
})

describe('the request for a key', () => {
  it('needs a name, a ticked submodule, read or act where allowed, and a lifetime', () => {
    expect(checkKeyRequest({ name: ' Accounts  app ', scopes: { 'active.invoices': 'read', 'overdue.dispute': 'act' }, days: 90 })).toEqual({
      name: 'Accounts app', scopes: { 'active.invoices': 'read', 'overdue.dispute': 'act' }, days: 90, url: null,
    })
    expect(checkKeyRequest({ name: 'App', scopes: { staff: 'read' }, days: 30, url: ' https://app.example.com/in ' }).url).toBe('https://app.example.com/in')
    expect(checkKeyRequest({ name: 'App', scopes: { staff: 'read' }, days: 30, url: 'http://10.192.193.20:3000/in' }).url).toBe('http://10.192.193.20:3000/in')
    expect(() => checkKeyRequest({ name: 'App', scopes: { staff: 'read' }, days: 30, url: 'http://app.example.com/in' })).toThrow(/https/)
    expect(() => checkKeyRequest({ name: 'App', scopes: { staff: 'read' }, days: 30, url: 'https://user:pw@app.example.com/' })).toThrow(/no login/)
    expect(() => checkKeyRequest({ name: 'x', scopes: { 'active.invoices': 'read' }, days: 30 })).toThrow(/name/)
    expect(() => checkKeyRequest({ name: 'App', scopes: {}, days: 30 })).toThrow(/Tick/)
    expect(() => checkKeyRequest({ name: 'App', scopes: { payroll: 'read' }, days: 30 })).toThrow(/not a submodule/)
    expect(() => checkKeyRequest({ name: 'App', scopes: { 'active.invoices': 'act' }, days: 30 })).toThrow(/only be read/)
    expect(() => checkKeyRequest({ name: 'App', scopes: { 'active.invoices': 'write' }, days: 30 })).toThrow(/read or act/)
    expect(() => checkKeyRequest({ name: 'App', scopes: { 'active.invoices': 'read' }, days: 7 })).toThrow(/how long/)
    expect(() => checkKeyRequest({ name: 'App', scopes: { 'active.invoices': 'read' } })).toThrow(/how long/)
    expect(checkKeyRequest({ name: 'App', scopes: { staff: 'read' }, days: null }).days).toBeNull()
  })
})

describe('keeping the keys', () => {
  it('keeps the key only in the accounts folder (the CRM sends it); a key works until it expires or is removed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-keys-'))
    let now = new Date('2026-12-02T06:00:00.000Z')
    const keys = createApiKeys(dir, () => now)
    const { key, view } = keys.make({ name: 'Thirty days', scopes: { staff: 'read' }, days: 30 }, 'System Administrator')
    expect(key).toMatch(/^OdkApi[0-9a-f]{64}$/)
    expect(view).toMatchObject({ name: 'Thirty days', end: key.slice(-4), state: 'active', expiresAt: '2027-01-01T06:00:00.000Z', createdBy: 'System Administrator' })
    expect(JSON.stringify(keys.list())).not.toContain(key)
    expect(keys.targets()).toEqual([])
    keys.setUrl(view.id, 'https://app.example.com/in')
    expect(keys.targets()).toEqual([{ id: view.id, name: 'Thirty days', url: 'https://app.example.com/in', key, scopes: { staff: 'read' } }])
    expect(keys.check(key)).toMatchObject({ name: 'Thirty days', scopes: { staff: 'read' } })
    expect(keys.check(key.replace(/.$/, (c) => (c === '0' ? '1' : '0')))).toBeNull()
    expect(keys.check(undefined)).toBeNull()

    // Read again from the file, as after a restart.
    const again = createApiKeys(dir, () => now)
    expect(again.check(key)).not.toBeNull()
    now = new Date('2027-01-01T06:00:00.000Z')
    expect(again.check(key)).toBeNull()
    expect(again.list()[0].state).toBe('expired')

    const forever = again.make({ name: 'Forever', scopes: { staff: 'read' }, days: null }, 'Admin')
    expect(again.check(forever.key)).not.toBeNull()
    again.remove(forever.view.id, 'Admin')
    expect(again.check(forever.key)).toBeNull()
    expect(again.list().find((k) => k.id === forever.view.id)).toMatchObject({ state: 'removed', removedBy: 'Admin' })
  })

  it('reads keys made by the first version (no address, no kept value): they still check, but cannot send', () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-keys-'))
    const old = createApiKeys(dir)
    const { key, view } = old.make({ name: 'First version', scopes: { staff: 'read' }, days: null }, 'Admin')
    // As the first version saved it: no value, no url.
    const saved = JSON.parse(readFileSync(join(dir, API_KEYS_FILE), 'utf8')) as { version: 1; keys: Record<string, unknown>[] }
    for (const k of saved.keys) delete k.value, delete k.url
    writeFileSync(join(dir, API_KEYS_FILE), JSON.stringify(saved))
    const keys = createApiKeys(dir)
    expect(keys.problem()).toBeNull()
    expect(keys.list()[0]).toMatchObject({ id: view.id, name: 'First version', url: null, state: 'active' })
    expect(keys.check(key)).not.toBeNull()
    expect(() => keys.setUrl(view.id, 'https://app.example.com/in')).toThrow(/before keys could send/)
    expect(keys.targets()).toEqual([])
    keys.remove(view.id, 'Admin')
    expect(createApiKeys(dir).list()[0].state).toBe('removed')
  })

  it('a removed or expired key can be deleted from the list for good; a working one cannot', () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-keys-'))
    let now = new Date('2026-12-02T06:00:00.000Z')
    const keys = createApiKeys(dir, () => now)
    const working = keys.make({ name: 'Working', scopes: { staff: 'read' }, days: 30 }, 'Admin')
    const removed = keys.make({ name: 'Removed', scopes: { staff: 'read' }, days: null }, 'Admin')
    expect(() => keys.forget(working.view.id)).toThrow(/Remove the key first/)
    keys.remove(removed.view.id, 'Admin')
    expect(keys.forget(removed.view.id).name).toBe('Removed')
    expect(createApiKeys(dir, () => now).list().map((k) => k.name)).toEqual(['Working'])
    expect(readFileSync(join(dir, API_KEYS_FILE), 'utf8')).not.toContain(removed.key)
    now = new Date('2027-01-02T06:00:00.000Z')
    expect(keys.forget(working.view.id).state).toBe('expired')
    expect(keys.list()).toEqual([])
    expect(() => keys.forget('key-none')).toThrow(/not found/)
  })

  it('a saved list that cannot be read lets no key in', () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-keys-'))
    writeFileSync(join(dir, API_KEYS_FILE), '{"version":1,"keys":[{"id":1}]}')
    const keys = createApiKeys(dir)
    expect(keys.problem()).toMatch(/could not be read/)
    expect(keys.check(`OdkApi${'a'.repeat(64)}`)).toBeNull()
  })
})

const company = (id: string, bp: string): Company =>
  ({
    id, sap_bp_code: bp, name: `Customer ${bp}`, invoice_no: `INV-${id}`, contact_person: null, contact_number: '', email: null, payment_terms: '30 days',
    total_amount: 50000, invoice_date: '2026-09-01', due_date: '2026-10-01', status: 'critical', assigned_coordinator_id: 'coord-1', module: null,
    remarks: null, extra_fields: {}, created_at: '2026-09-01', updated_at: '2026-09-01',
  }) as Company
const request = (id: string, kind: DecisionRequest['kind'], entityId: string, bp: string): DecisionRequest =>
  ({ id, kind, entityType: 'company', entityId, bpCode: bp, name: `Customer ${bp}`, amount: 50000, reason: 'Rate difference on two invoices', requestedBy: 'coord-1', requestedAt: '2026-12-01T10:00:00.000Z', status: 'pending' }) as DecisionRequest

async function app() {
  const auth = mkdtempSync(join(tmpdir(), 'api-keys-auth-'))
  const data = mkdtempSync(join(tmpdir(), 'api-keys-data-'))
  writeFileSync(join(data, 'store.json'), JSON.stringify({
    companies: [company('c-1', 'C100'), company('c-2', 'C200'), company('c-3', 'C300')],
    overduePayments: [], followups: [],
    decisionRequests: [request('req-dispute', 'dispute', 'c-1', 'C100'), request('req-bankrupt', 'bankrupt', 'c-2', 'C200'), request('req-reject', 'dispute', 'c-3', 'C300')],
  }))
  const lines: string[] = []
  const config = loadConfig({ AUTH_DIR: auth, DATA_DIR: data, SNAPSHOT_DIR: data })
  let base = ''
  const apiFeedRead = async (key: string, path: string) => {
    const res = await fetch(`${base}/api/v1${path}`, { headers: { [API_KEY_HEADER]: key } })
    if (!res.ok) throw new Error(`The CRM could not read ${path} (HTTP ${res.status}).`)
    return res.json()
  }
  const server = createServer(createApiApp(config, createLogger({ level: 'debug', write: (line: string) => void lines.push(line) }), { apiFeedRead }))
  servers.push(server)
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const withKey = (key: string | null, method: string, path: string, body?: unknown) =>
    fetch(`${base}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(key ? { [API_KEY_HEADER]: key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const signIn = async (username: string, password: string) => {
    const res = await fetch(base + AUTH_ROUTES.login, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
    expect(res.status, username).toBe(200)
    return res.headers.get('set-cookie')!.split(';')[0]
  }
  return { auth, data, lines, call, withKey, signIn }
}

describe('the Admin Panel and /api/v1', () => {
  it('only the administrator makes keys; a key reads only what was ticked and approves only with act', async () => {
    const { auth, lines, call, withKey, signIn } = await app()
    const admin = await signIn('admin', 'Admin@123')
    expect((await call(admin, 'POST', '/auth/users', { username: 'test.coordinator', email: 'c@example.test', full_name: 'Test coordinator', role: 'coordinator', module: 'GP3', password: 'Test-Only-2026' })).status).toBe(201)
    const coordinator = await signIn('test.coordinator', 'Test-Only-2026')
    for (const cookie of ['', coordinator]) {
      expect((await call(cookie, 'GET', '/api-keys')).status).toBe(cookie ? 403 : 401)
      expect((await call(cookie, 'POST', '/api-keys', { name: 'Sneaky', scopes: { staff: 'read' }, days: 30 })).status).toBe(cookie ? 403 : 401)
    }

    const bad = await call(admin, 'POST', '/api-keys', { name: 'Bad', scopes: { 'active.invoices': 'act' }, days: 30 })
    expect([bad.status, ((await bad.json()) as { error: { message: string } }).error.message]).toEqual([400, 'Active Payments: Invoices can only be read.'])

    const res = await call(admin, 'POST', '/api-keys', { name: 'Accounts app', scopes: { 'active.invoices': 'read', 'overdue.dispute': 'act', 'overdue.bankrupt': 'read' }, days: 90 })
    expect([res.status, res.headers.get('cache-control')]).toEqual([201, 'no-store'])
    const { key, keys } = (await res.json()) as ApiKeyMade
    expect(keys[0]).toMatchObject({ name: 'Accounts app', state: 'active', createdBy: 'System Administrator' })
    expect(JSON.stringify(keys)).not.toContain(key)
    expect(readFileSync(join(auth, API_KEYS_FILE), 'utf8')).toContain(key)
    expect(lines.join('\n')).not.toContain(key)

    // No key, a wrong key.
    expect((await withKey(null, 'GET', '/active-payments/invoices')).status).toBe(401)
    expect((await withKey(`OdkApi${'0'.repeat(64)}`, 'GET', '/active-payments/invoices')).status).toBe(401)
    // What was ticked, and nothing else.
    const me = (await (await withKey(key, 'GET', '/me')).json()) as { name: string; scopes: { id: string; access: string }[] }
    expect(me.name).toBe('Accounts app')
    expect(me.scopes.map((s) => `${s.id}:${s.access}`)).toEqual(['active.invoices:read', 'overdue.dispute:act', 'overdue.bankrupt:read'])
    const invoices = (await (await withKey(key, 'GET', '/active-payments/invoices')).json()) as { count: number }
    expect(invoices.count).toBe(3)
    for (const path of ['/overdue/customers', '/staff', '/scores', '/pre-sales', '/robi/plans']) expect((await withKey(key, 'GET', path)).status, path).toBe(403)
    expect((await withKey(key, 'POST', '/active-payments/invoices', {})).status).toBe(404)
    const approvals = (await (await withKey(key, 'GET', '/approvals?status=pending')).json()) as { rows: DecisionRequest[] }
    expect(approvals.rows.map((r) => r.id).sort()).toEqual(['req-bankrupt', 'req-dispute', 'req-reject'])

    // Read only on bankrupt: may see it, may not decide it.
    expect((await withKey(key, 'POST', '/approvals/req-bankrupt/approve', {})).status).toBe(403)
    // Act on dispute: approved in the coordinator's name, by the key.
    const approved = await withKey(key, 'POST', '/approvals/req-dispute/approve', {})
    expect(approved.status).toBe(200)
    expect(((await approved.json()) as { request: DecisionRequest }).request).toMatchObject({ status: 'approved', reviewedBy: 'API key: Accounts app' })
    const after = (await (await call(admin, 'GET', '/data')).json()) as { snapshot: { companies: Company[]; auditLog: { action: string; actor_id: string }[] } }
    const c1 = after.snapshot.companies.find((c) => c.id === 'c-1') as Company & { no_followup_at?: string | null; no_followup_by?: string | null }
    expect(c1.no_followup_at).toBeTruthy()
    expect(c1.no_followup_by).toBe('coord-1')
    expect(after.snapshot.auditLog.some((a) => a.action === 'set_dispute' && a.actor_id === 'coord-1')).toBe(true)
    expect((await withKey(key, 'POST', '/approvals/req-dispute/approve', {})).status).toBe(400)
    // Reject with a note.
    const rejected = await withKey(key, 'POST', '/approvals/req-reject/reject', { note: 'Ask accounts first' })
    expect(((await rejected.json()) as { request: DecisionRequest }).request).toMatchObject({ status: 'rejected', reviewNote: 'Ask accounts first' })
    const c3 = after.snapshot.companies.find((c) => c.id === 'c-3') as Company & { no_followup_at?: string | null }
    expect(c3.no_followup_at ?? null).toBeNull()
    expect(lines.some((l) => l.includes('api v1: request decided'))).toBe(true)

    // Removed: stops at once.
    const id = keys[0].id
    expect((await call(admin, 'DELETE', `/api-keys/${id}`)).status).toBe(200)
    expect((await withKey(key, 'GET', '/active-payments/invoices')).status).toBe(401)
  })
  it("Pre Sales, Customer updates and Scores answer as the CRM's own screens do for the administrator", async () => {
    const { call, withKey, signIn } = await app()
    const admin = await signIn('admin', 'Admin@123')
    const scopes = { pre_sales: 'read', 'service.customer_updates': 'read', scores: 'read', staff: 'read', 'robi.plans': 'read' }
    const { key } = (await (await call(admin, 'POST', '/api-keys', { name: 'Reports', scopes, days: null })).json()) as ApiKeyMade
    const pre = await withKey(key, 'GET', '/pre-sales')
    expect(pre.status).toBe(200)
    expect(await pre.json()).toMatchObject({ customers: [], lines: [], followups: [] })
    const jobs = await withKey(key, 'GET', '/service/customer-updates')
    expect(jobs.status).toBe(200)
    expect(await jobs.json()).toHaveProperty('jobs')
    const month = await withKey(key, 'GET', '/scores?kind=month&count=2')
    expect(month.status).toBe(200)
    const body = (await month.json()) as { kind: string; periods: unknown[]; weighting?: unknown }
    expect(body.kind).toBe('month')
    expect(body).toHaveProperty('weighting')
    const staff = (await (await withKey(key, 'GET', '/staff')).json()) as { rows: Record<string, unknown>[] }
    expect(staff.rows.some((r) => r.username === 'admin')).toBe(true)
    expect(JSON.stringify(staff.rows)).not.toMatch(/password|hash/i)
    expect((await withKey(key, 'GET', '/robi/plans?from=2026-12-01&to=2026-12-31')).status).toBe(200)
    expect((await withKey(key, 'GET', '/approvals')).status).toBe(403)
    expect((await withKey(key, 'GET', '/nothing-here')).status).toBe(404)
  })

  it('sends each app its ticked submodules like the scores: proven first, only what changed, and only to that address', async () => {
    const { data, lines, call, withKey, signIn } = await app()
    const admin = await signIn('admin', 'Admin@123')
    // A pretend app: it checks the key and confirms what it takes.
    const got: { key: string; body: Record<string, unknown> }[] = []
    let theKey = ''
    let answer: 'confirm' | 'no-echo' = 'confirm'
    const other = createServer(async (req, res) => {
      let text = ''
      for await (const part of req) text += part
      const body = JSON.parse(text) as Record<string, unknown>
      const key = String(req.headers['x-api-key'] ?? '')
      got.push({ key, body })
      res.setHeader('Content-Type', 'application/json')
      if (key !== theKey) return void ((res.statusCode = 401), res.end('{"ok":false}'))
      if (body.type === 'test') return void res.end(JSON.stringify({ ok: true, type: 'test', revision: body.revision }))
      if (answer === 'no-echo') return void res.end('{"ok":true}')
      const id = body.type === 'submodule' ? (body.submodule as { id: string }).id : (body.period as { id: string }).id
      res.end(JSON.stringify({ ok: true, id, revision: body.revision }))
    })
    servers.push(other)
    await new Promise<void>((ready) => other.listen(0, '127.0.0.1', ready))
    const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/in`

    const bad = await call(admin, 'POST', '/api-keys', { name: 'Elsewhere', scopes: { staff: 'read' }, days: 30, url: 'http://app.example.com/in' })
    expect(bad.status).toBe(400)
    const made = (await (await call(admin, 'POST', '/api-keys', { name: 'Accounts app', scopes: { 'active.invoices': 'read', 'overdue.dispute': 'act', scores: 'read' }, days: 90, url })).json()) as ApiKeyMade & { feeds: Record<string, unknown> }
    theKey = made.key
    const id = made.keys[0].id
    expect(made.keys[0].url).toBe(url)

    let list = (await (await call(admin, 'POST', `/api-keys/${id}/send`)).json()) as { feeds: Record<string, { error: string | null; accepted: number; waiting: number; scores: { error: string | null; state: string; connected: boolean; accepted: number } | null }> }
    const feed = list.feeds[id]
    expect(feed).toMatchObject({ error: null, accepted: 2, waiting: 0 })
    // The scores go by the score sender, with the same key, proven by its own test first.
    expect(feed.scores).toMatchObject({ error: null, state: 'on', connected: true })
    expect(feed.scores!.accepted).toBeGreaterThan(0)
    expect(got.map((g) => g.body.type)).toEqual(['test', 'test', 'submodule', 'submodule', 'test', 'test', ...got.filter((g) => g.body.type === 'scores').map(() => 'scores')])
    expect(got.filter((g) => g.body.type === 'scores').every((g) => g.key === theKey)).toBe(true)
    expect(got[0]).toMatchObject({ body: { type: 'test' } })
    expect(got[0].key).not.toBe(theKey)
    expect(got[1]).toMatchObject({ key: theKey, body: { type: 'test' } })
    const sent = got.filter((g) => g.body.type === 'submodule').map((g) => g.body as { submodule: { id: string; access: string }; data: { count?: number; rows?: unknown[] } })
    expect(sent.map((s) => `${s.submodule.id}:${s.submodule.access}`)).toEqual(['active.invoices:read', 'overdue.dispute:act'])
    expect(sent[0].data.count).toBe(3)
    expect(sent[1].data.rows).toHaveLength(2) // the two disputes; the bankrupt request is not this key's
    expect(lines.join('\n')).not.toContain(theKey)

    // Nothing changed: nothing more goes. Approving sets the customer aside, so the approvals and the invoices go again.
    got.length = 0
    await call(admin, 'POST', `/api-keys/${id}/send`)
    expect(got.filter((g) => g.body.type === 'submodule')).toHaveLength(0)
    expect((await withKey(theKey, 'POST', '/approvals/req-dispute/approve', {})).status).toBe(200)
    got.length = 0
    await call(admin, 'POST', `/api-keys/${id}/send`)
    expect(got.filter((g) => g.body.type === 'submodule').map((g) => (g.body.submodule as { id: string }).id)).toEqual(['active.invoices', 'overdue.dispute'])

    // An app that does not confirm: shown, and sent again next time.
    answer = 'no-echo'
    await call(admin, 'PUT', `/api-keys/${id}/address`, { url: `${url}/v2` })
    list = (await (await call(admin, 'POST', `/api-keys/${id}/send`)).json()) as typeof list
    expect(list.feeds[id].error).toMatch(/did not confirm/)
    expect(readFileSync(join(data, 'api-feeds', id, 'submodules.json'), 'utf8')).not.toContain(theKey)

    // Removed: nothing more goes.
    await call(admin, 'DELETE', `/api-keys/${id}`)
    got.length = 0
    await call(admin, 'POST', `/api-keys/${id}/send`)
    expect(got).toHaveLength(0)
  })
})
