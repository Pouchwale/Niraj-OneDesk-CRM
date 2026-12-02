/**
 * The scores sent to the other app (1 Dec 2026): the same figures as the Final
 * score page, only to an app that checks the key, and never counted as sent
 * until that app confirms them. The other app here is docs/scores-receiver-example.mjs
 * over real HTTP, so the example its developer gets is tested too.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FeedPerson, ScoreFeedStatus, ScoresMessage } from '../../../shared/score-feed'
import type { PeriodScores, ScoreEntry, ScoreModule } from '../../../src/lib/score-history'
import { DEFAULT_WEIGHTING, planOfPeople, weightedFinalOf } from '../../../src/lib/weightage'
import { createLogger } from '../../logger'
import { feedContent, type FeedAccount } from './payload'
import { createScoreSender, SCORE_FEED_FILE, type FeedSource } from './sender'
import { checkScoresUrl, createScoresSettings, SCORES_SETTINGS_FILE, type ScoresTarget } from './settings'
import { createOtifCustomerSource } from '../service-otif/source'
// The example has no types of its own; `any` is what the other app's developer works with.
// @ts-expect-error a plain JavaScript file
import * as example from '../../../docs/scores-receiver-example.mjs'

const KEY = 'OdkTestKeyNotReal0123456789abcdefXYZ'
const roster: FeedAccount[] = [
  { id: 'admin-0', full_name: 'System Administrator', role: 'admin' },
  { id: 'coord-1', full_name: 'Pragati Rajeshkumar Patel', role: 'coordinator', module: 'GP3' },
  { id: 'coord-3', full_name: 'Devyani Chandrasingh Vaghela', role: 'coordinator', module: 'GP3' },
  { id: 'coord-7', full_name: 'Krina Bachubhai Shah', role: 'coordinator', module: 'Pouchwale' },
  { id: 'coord-9', full_name: 'Vishva Shaileshkumar Vyas', role: 'coordinator', module: 'Pouchwale' },
  { id: 'coord-6', full_name: 'Aniketa Vinodbhai Parmar', role: 'coordinator', module: 'Pouchwale', disabled: true },
  { id: 'user-new', full_name: 'New Person', role: 'coordinator', module: 'GP3' },
  { id: 'user-other', full_name: 'No Plan', role: 'coordinator', module: 'Elsewhere' },
]
const entry = (coordinatorId: string, module: ScoreModule, score: number | null): ScoreEntry => ({ coordinatorId, name: coordinatorId, module, score, detail: {} })

function period(changes: Partial<PeriodScores> = {}): PeriodScores {
  return {
    id: 'week:2026-11-28',
    kind: 'week',
    key: '2026-11-28',
    start: '2026-11-28',
    end: '2026-12-04',
    lockedAt: null,
    lockedBy: null,
    weighting: {
      from: DEFAULT_WEIGHTING.from,
      plans: DEFAULT_WEIGHTING.plans,
      planOf: planOfPeople(DEFAULT_WEIGHTING.plans, roster.map((u) => ({ id: u.id, team: u.module ?? null }))),
    },
    entries: [
      // Robi is kept as a gap from 100 (-25 is 75); the rest out of 100.
      entry('coord-1', 'robi', -25),
      entry('coord-1', 'kpi', 200 / 3),
      entry('coord-1', 'kpi_dispute', 0),
      entry('coord-1', 'quotations', 150),
      entry('coord-1', 'service', null),
      entry('coord-1', 'self_leads', 30),
      entry('coord-3', 'kpi', 51.41),
      entry('coord-7', 'robi', 0),
      entry('coord-6', 'kpi', 99),
      entry('left-person', 'kpi', 10),
    ],
    ...changes,
  }
}
const content = (p = period(), access: Parameters<typeof feedContent>[2] = [], people = roster) => feedContent(p, people, access)!.content
const personIn = (people: FeedPerson[], id: string) => people.find((p) => p.crmId === id)!

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => (s.closeAllConnections(), s.close(done)))))
})
async function listen(server: Server): Promise<string> {
  servers.push(server)
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const http = (handler: RequestListener) => listen(createServer(handler))

/** The saved address and key, as a test sets them. */
const fixed = (target: ScoresTarget | null, problem: string | null = null) => ({
  target: () => target,
  view: () => ({ url: target?.url ?? null, key: target ? { end: target.key.slice(-4), madeAt: '2026-12-01T09:00:00.000Z', madeBy: 'Admin' } : null }),
  problem: () => problem,
})

function sender(url: string, source: () => FeedSource, options: { key?: string; dir?: string; now?: () => Date } = {}) {
  const lines: string[] = []
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'score-feed-'))
  const made = createScoreSender({
    settings: fixed({ url, key: options.key ?? KEY }),
    dir,
    source,
    logger: createLogger({ level: 'debug', write: (line: string) => void lines.push(line) }),
    ...(options.now ? { now: options.now } : {}),
  })
  return { ...made, lines, dir, saved: () => JSON.parse(readFileSync(join(dir, SCORE_FEED_FILE), 'utf8')) }
}
/** The example app, and the messages it was sent (with their keys). */
async function otherApp(key = KEY) {
  const periods = new Map<string, ScoresMessage>()
  const seen: { key: string; body: string }[] = []
  const app: Server = example.createReceiver(key, periods)
  app.prependListener('request', (req) => {
    const i = seen.push({ key: String(req.headers['x-api-key']), body: '' }) - 1
    req.on('data', (chunk: Buffer) => void (seen[i].body += chunk.toString('utf8')))
  })
  const url = (await listen(app)) + example.PATH
  return { url, periods, seen }
}
const isScores = (s: { body: string }) => s.body.includes('"type":"scores"')

describe('the figures', () => {
  it('are the Final score page’s own: scores on one 0-100 scale, weights, points and its final score as the check', () => {
    const p = period()
    const { people } = content(p)
    const pragati = personIn(people, 'coord-1')
    expect(pragati).toMatchObject({ employeeCode: 'GP3.639', name: 'Pragati Rajeshkumar Patel', team: 'GP3', crmWeight: 70, externalWeight: 30 })
    expect(pragati.plan).toEqual({ id: 'gp3', name: 'GP3 team', type: 'weighted', deductionPerCapa: null })
    const item = (id: string) => pragati.items.find((i) => i.item === id)!
    expect(item('robi')).toEqual({ item: 'robi', label: 'Robi tasks', group: 'Follow-up', weight: 10, status: 'scored', score: 75, minusScore: -25, countedScore: 75, points: 7.5 })
    expect(item('kpi')).toMatchObject({ group: 'Performance', score: 200 / 3, minusScore: -33.33, points: (15 * (200 / 3)) / 100 })
    expect(item('quotations')).toMatchObject({ score: 150, minusScore: 50, points: 15 })
    // A score of 0 is a score; none at all counts as 0 but is not one.
    expect(item('kpi_dispute')).toMatchObject({ status: 'scored', score: 0, minusScore: -100, countedScore: 0 })
    expect(item('service')).toMatchObject({ status: 'no_score', score: null, minusScore: null, countedScore: 0, points: 0 })
    for (const id of ['fms', 'capa']) expect(item(id)).toMatchObject({ status: 'external', score: null, countedScore: null, points: null })
    for (const who of people.filter((x) => x.plan.type === 'weighted')) {
      expect(who.checkScore).toBe(weightedFinalOf(p, who.crmId).score)
      expect(who.items.reduce((a, i) => a + i.weight, 0)).toBe(100)
      expect(example.round1(who.crmPoints)).toBe(who.checkScore)
    }
  })

  it('follow the module switches, locked periods too', () => {
    const access = [{ coordinatorId: 'coord-1', off: ['quotations' as const], by: 'admin-0', at: '' }]
    const locked = period({ lockedAt: '2026-12-07T18:30:00.000Z', lockedBy: 'auto' })
    const sent = content(locked, access)
    expect(personIn(sent.people, 'coord-1').items.find((i) => i.item === 'quotations')).toMatchObject({ status: 'switched_off', score: null, countedScore: 0, points: 0 })
    expect(sent.period).toMatchObject({ status: 'locked', lockedAt: '2026-12-07T18:30:00.000Z' })
    expect(content(locked).revision).not.toBe(sent.revision)
  })

  it('leave out switched-off accounts and people with no plan, and name the ones to fix', () => {
    const made = feedContent(period(), roster, [])!
    expect(made.content.people.map((p) => p.crmId)).toEqual(['coord-1', 'coord-3', 'coord-7', 'coord-9', 'user-new'])
    expect(made.noPlan).toEqual(['No Plan', 'left-person'])
    expect(personIn(made.content.people, 'user-new').employeeCode).toBeNull()
    expect(personIn(made.content.people, 'coord-9')).toMatchObject({ plan: { type: 'capa_deduction', deductionPerCapa: 20 }, items: [], checkScore: 100 })
  })

  it('send nothing before the weightage starts, and one revision for the same figures', () => {
    expect(feedContent(period({ weighting: undefined }), roster, [])).toBeNull()
    expect(content().revision).toBe(content(period(), [], [...roster].reverse()).revision)
    const changed = period()
    changed.entries[0] = entry('coord-1', 'robi', -24)
    expect(content(changed).revision).not.toBe(content().revision)
  })
})

describe('sending to the example app', () => {
  it('proves the key, then delivers every figure exactly, and sends only what changes', async () => {
    const app = await otherApp()
    let contents = [content(), content(period({ id: 'month:2026-12', kind: 'month', key: '2026-12' }))]
    const s = sender(app.url, () => ({ contents, noPlan: ['No Plan'] }))
    expect(await s.run()).toMatchObject({ state: 'on', connected: true, error: null, accepted: 2, waiting: 0, notLinked: ['New Person'], noPlan: ['No Plan'] })

    // A wrong key first, then ours, both without scores; then the periods.
    expect(app.seen.map((x) => [x.key === KEY, isScores(x)])).toEqual([[false, false], [true, false], [true, true], [true, true]])
    for (const c of contents) {
      const held = app.periods.get(c.period.id)!
      expect(held.people).toEqual(JSON.parse(JSON.stringify(c.people)))
      expect(held.period).toEqual(c.period)
      expect(held.people[0].items.find((i) => i.item === 'kpi')!.score).toBe(200 / 3)
    }

    await s.run()
    expect(app.seen).toHaveLength(4)
    const changed = period()
    changed.entries[0] = entry('coord-1', 'robi', -10)
    contents = [content(changed), contents[1]]
    await s.run()
    expect(app.seen.slice(4).filter(isScores)).toHaveLength(1)
    expect(app.periods.get('week:2026-11-28')!.revision).toBe(contents[0].revision)

    // After a restart only the connection is proven again.
    const again = sender(app.url, () => ({ contents, noPlan: [] }), { dir: s.dir })
    expect(await again.run()).toMatchObject({ connected: true, error: null, accepted: 2 })
    expect(app.seen.slice(5).filter(isScores)).toHaveLength(0)
  })

  it('works out the final score the way the CRM does, once CAPA and FMS are known', async () => {
    const app = await otherApp()
    const c = content()
    await sender(app.url, () => ({ contents: [c], noPlan: [] })).run()
    const people = app.periods.get(c.period.id)!.people
    const pragati = personIn(people, 'coord-1')
    // With 0 for both it is the CRM's own figure: 10 (kpi) + 6 (leads) + 15 (quotations) + 7.5 (Robi).
    expect(pragati.checkScore).toBe(38.5)
    expect(example.finalScore(pragati, { capa: 0, fms: 0 })).toBe(pragati.checkScore)
    expect(example.finalScore(pragati, { capa: 100, fms: 100 })).toBe(example.round1(pragati.checkScore + 30))
    expect(example.finalScore(pragati, { capa: 80 })).toBeNull()
    expect(example.finalScore(personIn(people, 'coord-9'), { capaCount: 2 })).toBe(60)
    expect(example.finalScore(personIn(people, 'coord-9'), { capaCount: 9 })).toBe(0)
    expect(example.finalScore(personIn(people, 'coord-9'), {})).toBeNull()
    expect(example.inMinusScoring(72.5)).toBe(-27.5)
  })

  it('sends an open period again when it locks, and when the administrator works it out again', async () => {
    const app = await otherApp()
    let p = period()
    const s = sender(app.url, () => ({ contents: [content(p)], noPlan: [] }))
    await s.run()
    expect(app.periods.get(p.id)!.period.status).toBe('open')
    p = period({ lockedAt: '2026-12-07T18:30:00.000Z', lockedBy: 'auto' })
    await s.run()
    expect(app.periods.get(p.id)!.period).toMatchObject({ status: 'locked', lockedAt: '2026-12-07T18:30:00.000Z' })
    p = { ...p, lockedAt: '2026-12-08T05:00:00.000Z', lockedBy: 'admin-0' }
    await s.run()
    expect(app.periods.get(p.id)!.period.lockedAt).toBe('2026-12-08T05:00:00.000Z')
    expect(app.seen.filter(isScores)).toHaveLength(3)
  })

  it('always numbers messages upwards, over a restart and a clock put back', async () => {
    const app = await otherApp()
    let p = period()
    const at = (iso: string) => () => new Date(iso)
    const first = sender(app.url, () => ({ contents: [content(p)], noPlan: [] }), { now: at('2026-12-01T10:00:00Z') })
    await first.run()
    const before = app.periods.get(p.id)!.sequence
    p = period({ lockedAt: '2026-12-07T18:30:00.000Z' })
    const s = sender(app.url, () => ({ contents: [content(p)], noPlan: [] }), { dir: first.dir, now: at('2026-11-01T10:00:00Z') })
    expect((await s.run()).error).toBeNull()
    expect(app.periods.get(p.id)!.sequence).toBeGreaterThan(before)
  })

  it('sends everything again to another address, still numbered upwards', async () => {
    const [one, two] = [await otherApp(), await otherApp()]
    const source = () => ({ contents: [content()], noPlan: [] })
    const a = sender(one.url, source)
    await a.run()
    expect(await sender(two.url, source, { dir: a.dir }).run()).toMatchObject({ error: null, accepted: 1 })
    expect(two.periods.get('week:2026-11-28')!.sequence).toBeGreaterThan(one.periods.get('week:2026-11-28')!.sequence)
  })

  it('sends again when the saved state cannot be read', async () => {
    const app = await otherApp()
    const s = sender(app.url, () => ({ contents: [content()], noPlan: [] }))
    await s.run()
    writeFileSync(join(s.dir, SCORE_FEED_FILE), '{broken')
    const again = sender(app.url, () => ({ contents: [content()], noPlan: [] }), { dir: s.dir })
    expect(await again.run()).toMatchObject({ error: null, accepted: 1 })
    expect(app.seen.filter(isScores)).toHaveLength(2)
  })

  it('joins a run already going instead of sending twice', async () => {
    const app = await otherApp()
    const s = sender(app.url, () => ({ contents: [content()], noPlan: [] }))
    const results = await Promise.all([s.run(), s.run(), s.run()])
    expect(results.every((r) => r.error === null)).toBe(true)
    expect(app.seen.filter(isScores)).toHaveLength(1)
  })
})

describe('when something is wrong, no score is lost or sent to the wrong place', () => {
  const source = () => ({ contents: [content()], noPlan: [] })
  const seenBodies: string[] = []
  /** An app that answers as told, keeping what it was sent. */
  const answering = (reply: (body: { type: string; revision: string; period?: { id: string } }, key: string, n: number) => { status: number; body: string; headers?: Record<string, string> }) => {
    seenBodies.length = 0
    return http((req, res) => {
      let text = ''
      req.on('data', (chunk: Buffer) => void (text += chunk.toString('utf8')))
      req.on('end', () => {
        seenBodies.push(text)
        const r = reply(JSON.parse(text || '{}'), String(req.headers['x-api-key']), seenBodies.length)
        res.writeHead(r.status, { 'Content-Type': 'application/json', ...r.headers })
        res.end(r.body)
      })
    })
  }
  const scoresSent = () => seenBodies.filter((b) => b.includes('"people"')).length
  const confirm = (b: { type: string; revision: string; period?: { id: string } }) => ({ status: 200, body: JSON.stringify(b.type === 'test' ? { ok: true, type: 'test', revision: b.revision } : { ok: true, id: b.period!.id, revision: b.revision }) })

  it('sends none to an app that takes any key', async () => {
    const s = sender(await answering((b) => confirm(b)), source)
    expect((await s.run()).error).toContain('accepted a wrong API key')
    expect(scoresSent()).toBe(0)
  })

  it('sends none when our key is refused, and says both must be the same', async () => {
    const app = await otherApp('ADifferentKeyInTheOtherApp0123456789ab')
    const s = sender(app.url, source)
    expect(await s.run()).toMatchObject({ connected: false, accepted: 0, waiting: 1, error: expect.stringContaining('refused the API key') })
    expect(app.seen.filter(isScores)).toHaveLength(0)
  })

  it('does not take a web page that answers 200 for scores saved', async () => {
    const page = sender(await answering((b, key) => (key === KEY ? (b.type === 'test' ? confirm(b) : { status: 200, body: '<html>Starting…</html>' }) : { status: 401, body: '{}' })), source)
    expect(await page.run()).toMatchObject({ accepted: 0, waiting: 1, error: expect.stringContaining('did not confirm week:2026-11-28') })
    const test = sender(await answering((_b, key) => ({ status: key === KEY ? 200 : 401, body: '<html>Welcome</html>' })), source)
    expect((await test.run()).error).toContain('did not confirm the test message')
    expect(scoresSent()).toBe(0)
  })

  it('does not take a reply about another period or revision, or one too long to be one', async () => {
    for (const body of ['{"ok":true,"id":"week:2026-12-05","revision":"REV"}', '{"ok":true,"id":"week:2026-11-28","revision":"old"}', '{"ok":false,"id":"week:2026-11-28","revision":"REV"}', '"ok"', `{"ok":true,"id":"week:2026-11-28","revision":"REV","x":"${'x'.repeat(70_000)}"}`]) {
      const url = await answering((b, key) => (key !== KEY ? { status: 401, body: '{}' } : b.type === 'test' ? confirm(b) : { status: 200, body: body.replace('REV', b.revision) }))
      expect((await sender(url, source).run()).error, body.slice(0, 60)).toContain('did not confirm')
    }
  })

  it('never follows a redirect, with the key or the scores', async () => {
    const elsewhere: string[] = []
    const thief = await http((req, res) => {
      elsewhere.push(String(req.headers['x-api-key']))
      res.writeHead(401).end()
    })
    const s = sender(await answering(() => ({ status: 307, body: '', headers: { Location: `${thief}/api` } })), source)
    expect((await s.run()).error).toContain('could not be reached')
    expect(elsewhere).toEqual([])
  })

  it('keeps what got through, and sends the rest when the app is back', async () => {
    let down = true
    const contents = [content(), content(period({ id: 'month:2026-12', kind: 'month', key: '2026-12' }))]
    const url = await answering((b, key) => (key !== KEY ? { status: 401, body: '{}' } : down && b.period?.id === 'month:2026-12' ? { status: 503, body: '{}' } : confirm(b)))
    const s = sender(url, () => ({ contents, noPlan: [] }))
    expect(await s.run()).toMatchObject({ accepted: 1, waiting: 1, connected: false, error: expect.stringContaining('HTTP 503') })
    expect(Object.keys(s.saved().accepted)).toEqual(['week:2026-11-28'])
    down = false
    expect(await s.run()).toMatchObject({ accepted: 2, waiting: 0, connected: true, error: null })
    expect(scoresSent()).toBe(3)
  })

  it('says so when the app cannot be reached', async () => {
    const url = await http(() => undefined)
    await new Promise((done) => servers.pop()!.close(done))
    expect(await sender(url, source).run()).toMatchObject({ connected: false, accepted: 0, waiting: 1, error: expect.stringContaining('could not be reached') })
  })

  it('never writes the key or a score to the log, the status or the saved state; only the administrator’s status has the address', async () => {
    const app = await otherApp()
    const good = sender(app.url, source)
    const bad = sender(`${app.url}/secret-path`, source)
    const statuses = [JSON.stringify(await good.run()), JSON.stringify(await bad.run())].join(' ')
    for (const secret of [KEY, 'Pragati', '66.666']) expect(statuses).not.toContain(secret)
    const shown = [...good.lines, ...bad.lines, JSON.stringify(good.saved()), JSON.stringify(bad.saved())].join('\n')
    expect(shown).toContain('score feed: period accepted')
    expect(shown).toContain('HTTP 404')
    for (const secret of [KEY, 'secret-path', example.PATH, 'Pragati', '66.666']) expect(shown).not.toContain(secret)
  })
})

describe('what the scores need', () => {
  it('sends nothing, not even a test, while it is not ready, and goes on by itself when it is', async () => {
    const app = await otherApp()
    let ready = false
    const s = createScoreSender({
      settings: fixed({ url: app.url, key: KEY }),
      dir: mkdtempSync(join(tmpdir(), 'score-feed-')),
      prepare: async () => {
        if (!ready) throw new Error('The OTIF Excel file could not be read just now.')
      },
      source: () => ({ contents: [content()], noPlan: [] }),
      logger: createLogger({ level: 'error', write: () => undefined }),
    })
    expect((await s.run()).error).toContain('OTIF Excel file')
    expect(app.seen).toHaveLength(0)
    ready = true
    expect(await s.run()).toMatchObject({ error: null, accepted: 1 })
  })

  it('reads the OTIF book away from the server, once per save, and never half of two saves', async () => {
    type Row = { poNo: string; poClosedDate: string | null; poDueDate: string | null; customerName: string | null; relationManager: string | null }
    const rows = (po: string): Row[] => [{ poNo: po, poClosedDate: '2026-12-01', poDueDate: '2026-12-01', customerName: 'Acme', relationManager: 'Pragati Patel' }]
    let modifiedAt: string | null = '1'
    let read: () => Row[] = () => rows('P1')
    let reads = 0
    const lines: string[] = []
    const source = createOtifCustomerSource({
      excel: { status: () => ({ configured: true, exists: modifiedAt !== null, modifiedAt, error: null }) } as never,
      // Not there: were get() to read the book itself, it would fail.
      config: { path: join(tmpdir(), 'no-such-otif-book.xlsm'), sheet: null } as never,
      coordinators: () => [{ id: 'p', name: 'Pragati Patel' }],
      logger: createLogger({ level: 'debug', write: (line: string) => void lines.push(line) }),
      readAway: async () => (reads++, read()),
    })
    expect(await source.prepare()).toBe(true)
    expect(await source.prepare()).toBe(true)
    expect(reads).toBe(1)
    expect(source.get()).toMatchObject({ error: null, weeks: { '2026-11-28': { p: 1 } }, pos: [{ poNo: 'P1' }] })

    // Saved again while being read; then a book that cannot be read; then one that is gone.
    modifiedAt = '2'
    read = () => ((modifiedAt = '3'), rows('HALF'))
    expect(await source.prepare()).toBe(false)
    read = () => {
      throw new Error('half written')
    }
    expect(await source.prepare()).toBe(false)
    expect(lines.join(' ')).toContain('half written')
    modifiedAt = null
    expect(await source.prepare()).toBe(false)
    modifiedAt = '4'
    read = () => rows('P4')
    expect(await source.prepare()).toBe(true)
    expect(source.get().pos).toMatchObject([{ poNo: 'P4' }])
  })
})

describe('the example app’s own checks', () => {
  const post = (url: string, body: unknown, key = KEY) => fetch(url, { method: 'POST', headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  const message = (changes: Partial<ScoresMessage> = {}): ScoresMessage => ({ version: 1, source: 'onedesk-crm', type: 'scores', sequence: 10, sentAt: '', ...content(), ...changes })

  it('refuses a missing or wrong key before anything else, and saves nothing', async () => {
    const app = await otherApp()
    for (const key of ['', 'x', `${KEY}x`, KEY.slice(1), KEY.toLowerCase()]) expect((await post(app.url, message(), key)).status).toBe(401)
    expect((await fetch(app.url)).status).toBe(401)
    expect((await post(app.url.replace(example.PATH, '/elsewhere'), message(), 'x')).status).toBe(401)
    expect(app.periods.size).toBe(0)
  })

  it('refuses older, changed or broken messages, and takes the same one twice', async () => {
    const app = await otherApp()
    expect((await post(app.url, message())).status).toBe(200)
    expect((await post(app.url, message())).status).toBe(200)
    expect((await post(app.url, message({ sequence: 9 }))).status).toBe(409)
    const spoilt = (change: (people: FeedPerson[]) => void) => {
      const m = structuredClone(message({ sequence: 11 }))
      change(m.people)
      return m
    }
    for (const bad of [
      spoilt((p) => void (p[0].items[0].countedScore = 1)),
      spoilt((p) => void (p[0].items[0].weight = 99)),
      spoilt((p) => void (p[0].crmPoints += 1)),
      spoilt((p) => void (p[0].checkScore += 0.1)),
      spoilt((p) => void p.push(p[0])),
      spoilt((p) => void (p[1].employeeCode = p[0].employeeCode)),
      message({ sequence: 11, period: { ...content().period, key: '2026-12-05' } }),
    ]) expect((await post(app.url, bad)).status).toBe(422)
    expect((await post(app.url, '{broken')).status).toBe(400)
    expect((await post(app.url, { ...message(), version: 2 })).status).toBe(400)
    expect(app.periods.get('week:2026-11-28')!.sequence).toBe(10)
  })
})

describe('the guide for the developer', () => {
  const guide = readFileSync(join(import.meta.dirname, '../../../docs/SCORES_API.md'), 'utf8')
  it('has an example that passes every check and gives the final score it says', () => {
    const shown = JSON.parse(guide.match(/```json\r?\n([\s\S]*?)```/)![1]) as ScoresMessage
    expect(example.problemWith(shown)).toBeNull()
    const [person] = shown.people
    expect(example.finalScore(person, { fms: 90, capa: 80 })).toBe(61.5)
    expect(example.inMinusScoring(61.5)).toBe(-38.5)
    expect(example.finalScore(person, {})).toBeNull()
    // The same fields as a real message, and nothing the guide does not show.
    const real = content()
    const keys = (o: object) => Object.keys(o).sort()
    expect(keys(shown)).toEqual(keys({ version: 1, source: '', type: '', sequence: 1, sentAt: '', ...real }))
    expect(keys(shown.period)).toEqual(keys(real.period))
    expect(keys(person)).toEqual(keys(real.people[0]))
    expect(keys(person.plan)).toEqual(keys(real.people[0].plan))
    for (const i of person.items) expect(keys(i)).toEqual(keys(real.people[0].items[0]))
    expect(person.items.map((i) => [i.item, i.label, i.group, i.weight])).toEqual(personIn(real.people, 'coord-1').items.map((i) => [i.item, i.label, i.group, i.weight]))
  })
})

describe('the address and the key the CRM makes', () => {
  const url = 'https://scores.example.com/api/crm-scores'
  const folder = () => mkdtempSync(join(tmpdir(), 'scores-settings-'))
  const quiet = createLogger({ level: 'error', write: () => undefined })

  it('makes a long random key of letters and numbers, gives it back once, and keeps both over a restart', () => {
    const dir = folder()
    const s = createScoresSettings(dir, () => new Date('2026-12-01T09:30:00Z'))
    expect(s.target()).toBeNull()
    expect(s.view()).toEqual({ url: null, key: null })
    const key = s.makeKey('System Administrator')
    expect(key).toMatch(/^OdkScores[0-9a-f]{64}$/)
    expect(s.target()).toBeNull()
    s.saveUrl(`  ${url}  `)
    expect(s.target()).toEqual({ url, key })
    expect(s.view()).toEqual({ url, key: { end: key.slice(-4), madeAt: '2026-12-01T09:30:00.000Z', madeBy: 'System Administrator' } })
    expect(JSON.stringify(s.view())).not.toContain(key)
    expect(createScoresSettings(dir).target()).toEqual({ url, key })
    expect(readdirSync(dir)).toEqual([SCORES_SETTINGS_FILE])

    const second = s.makeKey('System Administrator')
    expect(second).not.toBe(key)
    expect(s.target()).toEqual({ url, key: second })
    expect(readFileSync(join(dir, SCORES_SETTINGS_FILE), 'utf8')).not.toContain(key)
    s.removeKey()
    expect(s.target()).toBeNull()
    expect(createScoresSettings(dir).view()).toEqual({ url, key: null })
    s.makeKey('x')
    s.saveUrl('')
    expect(s.target()).toBeNull()
    expect(s.view().key).not.toBeNull()
  })

  it('takes only a full https address, with no login or key in it', () => {
    expect(checkScoresUrl(url)).toBe(url)
    expect(checkScoresUrl('http://127.0.0.1:9/x')).toBe('http://127.0.0.1:9/x')
    for (const empty of [null, undefined, '', '   ']) expect(checkScoresUrl(empty)).toBeNull()
    for (const bad of ['http://scores.example.com/x', 'http://localhost.example.com/x', 'scores.example.com', 'ftp://scores.example.com', 'javascript:alert(1)', 'https://user:pass@scores.example.com/x', `${url}?key=1`, `${url}#x`, `https://a.example/${'x'.repeat(600)}`, 5, {}]) {
      expect(() => checkScoresUrl(bad), String(bad)).toThrow()
    }
    const s = createScoresSettings(folder())
    s.saveUrl(url)
    expect(() => s.saveUrl('http://scores.example.com/x')).toThrow('https://')
    expect(s.view().url).toBe(url)
  })

  it('damaged settings stop only the sending, show no part of the file, and can be made again', async () => {
    for (const text of ['{broken OdkScoresSecret', '{"version":2,"url":null,"key":null}', '{"version":1,"url":null,"key":{"value":"short","madeAt":"","madeBy":""}}', '{"version":1,"url":"http://x.example/","key":null}']) {
      const dir = folder()
      writeFileSync(join(dir, SCORES_SETTINGS_FILE), text)
      const settings = createScoresSettings(dir)
      expect(settings.target(), text).toBeNull()
      const lines: string[] = []
      const made = createScoreSender({ settings, dir, source: () => ({ contents: [], noPlan: [] }), logger: createLogger({ level: 'debug', write: (line: string) => void lines.push(line) }) })
      const status = await made.run()
      expect(status).toMatchObject({ state: 'problem', connected: false })
      expect(status.error).toContain('could not be read')
      expect(JSON.stringify(status) + lines.join('')).not.toContain('OdkScoresSecret')
      settings.saveUrl(url)
      settings.makeKey('Admin')
      expect(made.status()).toMatchObject({ state: 'on', error: null, url })
    }
  })

  it('counts a new key and a new address from the next message, with no restart, and forgets how the old ones went', async () => {
    const [one, two] = [await otherApp(), await otherApp('TheSecondAppsOwnKey0123456789abcdef')]
    let target: ScoresTarget | null = null
    const s = createScoreSender({ settings: { ...fixed(null), target: () => target }, dir: folder(), source: () => ({ contents: [content()], noPlan: [] }), logger: quiet })
    expect(await s.run()).toMatchObject({ state: 'off', lastTriedAt: null })
    target = { url: one.url, key: KEY }
    expect(await s.run()).toMatchObject({ state: 'on', connected: true, accepted: 1, error: null })

    // A new key the app does not have yet: refused, and the old one is never used again.
    target = { url: one.url, key: 'ANewKeyTheAppDoesNotHaveYet0123456789' }
    expect(s.status()).toMatchObject({ state: 'on', connected: false, lastOkAt: null, error: null })
    const before = one.seen.length
    expect((await s.run()).error).toContain('refused the API key')
    expect(one.seen.slice(before).some((x) => x.key === KEY)).toBe(false)

    target = { url: two.url, key: 'TheSecondAppsOwnKey0123456789abcdef' }
    expect(await s.run()).toMatchObject({ connected: true, accepted: 1, error: null })
    expect(two.periods.size).toBe(1)
    expect(two.seen.some((x) => x.key === KEY)).toBe(false)

    target = null
    expect(s.status()).toMatchObject({ state: 'off', connected: false, accepted: 0, lastOkAt: null })
    const sent = two.seen.length
    expect(await s.run()).toMatchObject({ state: 'off' })
    expect(two.seen).toHaveLength(sent)
  })

  it('stops in the middle of sending when the key is removed, and starts again with a new address', async () => {
    const two = await otherApp()
    let target: ScoresTarget | null = null
    const got: string[] = []
    let onFirst = () => undefined as void
    const first = await http((req, res) => {
      let text = ''
      req.on('data', (chunk: Buffer) => void (text += chunk.toString('utf8')))
      req.on('end', () => {
        const m = JSON.parse(text) as { type: string; revision: string; period?: { id: string } }
        if (req.headers['x-api-key'] !== KEY) return void res.writeHead(401).end()
        if (m.type === 'scores') {
          got.push(m.period!.id)
          onFirst()
        }
        res.end(JSON.stringify(m.type === 'test' ? { ok: true, type: 'test', revision: m.revision } : { ok: true, id: m.period!.id, revision: m.revision }))
      })
    })
    const contents = [content(), content(period({ id: 'month:2026-12', kind: 'month', key: '2026-12' }))]
    const s = createScoreSender({ settings: { ...fixed(null), target: () => target }, dir: folder(), source: () => ({ contents, noPlan: [] }), logger: quiet })
    target = { url: first, key: KEY }
    onFirst = () => void (target = null)
    expect(await s.run()).toMatchObject({ state: 'off' })
    expect(got).toEqual(['week:2026-11-28'])

    // Changed while sending, and Send now pressed: the old one stops, then everything goes to the new address.
    got.length = 0
    target = { url: first, key: KEY }
    const other = createScoreSender({ settings: { ...fixed(null), target: () => target }, dir: folder(), source: () => ({ contents, noPlan: [] }), logger: quiet })
    let pressed: Promise<ScoreFeedStatus> | null = null
    onFirst = () => {
      target = { url: two.url, key: KEY }
      pressed ??= other.run()
    }
    await other.run()
    expect(await pressed!).toMatchObject({ state: 'on', connected: true, accepted: 2, error: null })
    expect(got).toEqual(['week:2026-11-28'])
    expect([...two.periods.keys()].sort()).toEqual(['month:2026-12', 'week:2026-11-28'])
  })
})

// The Admin Panel route and card for this sender were replaced on 2 Dec 2026 by the master API keys:
// Scores is a submodule there, sent by this same sender for each key (server/modules/api-keys/api-keys.test.ts).
