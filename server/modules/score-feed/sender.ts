/**
 * Sends the scores to the other app (shared/score-feed.ts).
 *
 * Every ten minutes each period is worked out, and one is sent only when it
 * has changed since that app last took it. "Took it" means it answered 2xx and
 * repeated the period and the revision: a sleeping host's web page also answers
 * 200, and must not pass for scores saved. Anything else is tried again.
 *
 * No score leaves before the connection is proven: a wrong key must be refused
 * (401 or 403) and ours accepted, both with test messages that carry no scores.
 * The key goes only to the address the administrator saved, over HTTPS, never to a redirect, and is
 * never logged or shown. A new key or address counts from the next message.
 */

import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCORE_FEED_VERSION, type ScoreFeedStatus, type ScoresMessage, type TestMessage } from '../../../shared/score-feed'
import type { Logger } from '../../logger'
import type { FeedContent } from './payload'
import type { ScoresSettings, ScoresTarget } from './settings'

export const SCORE_FEED_FILE = 'score-feed.json'
export const SCORE_FEED_MS = 10 * 60 * 1000
/** After the data is loaded and the ended periods are locked (90 seconds). */
const FIRST_MS = 2 * 60 * 1000
const TIMEOUT_MS = 20_000
const MAX_REPLY = 64 * 1024

interface FeedFile {
  version: 1
  /** Which address these were accepted at (hashed); another address gets everything again. */
  target: string
  sequence: number
  accepted: Record<string, { revision: string; at: string }>
}

export interface FeedSource {
  contents: FeedContent[]
  noPlan: string[]
}

interface Deps {
  settings: Pick<ScoresSettings, 'target' | 'view' | 'problem'>
  dir: string
  /** Makes what the scores need ready; throws (to show) when it is not, and nothing is sent. */
  prepare?: () => Promise<void>
  source: () => FeedSource
  logger: Logger
  fetch?: typeof fetch
  now?: () => Date
}

export interface ScoreSender {
  /** Sends what has changed. Never throws; a run already going is joined. */
  run(): Promise<ScoreFeedStatus>
  status(): ScoreFeedStatus
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/** The reply as JSON, read no further than MAX_REPLY; null when it is not JSON. */
async function replyOf(response: Response): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_REPLY) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return isRecord(body) ? body : null
  } catch {
    return null
  }
}

export function createScoreSender(deps: Deps): ScoreSender {
  const { settings, logger } = deps
  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? (() => new Date())
  const path = join(deps.dir, SCORE_FEED_FILE)
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')

  const read = (url: string): FeedFile => {
    const target = sha(url)
    if (existsSync(path)) {
      try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as FeedFile
        if (f?.version === 1 && Number.isSafeInteger(f.sequence) && isRecord(f.accepted)) {
          // Another address: nothing has been accepted there, but the sequence still only goes up.
          return f.target === target ? f : { version: 1, target, sequence: f.sequence, accepted: {} }
        }
      } catch (err) {
        logger.warn('score feed: saved state not read; every period is sent again', { error: err instanceof Error ? err.message : String(err) })
      }
    }
    return { version: 1, target, sequence: 0, accepted: {} }
  }
  const write = (file: FeedFile) => {
    mkdirSync(deps.dir, { recursive: true })
    writeFileSync(`${path}.tmp`, JSON.stringify(file))
    renameSync(`${path}.tmp`, path)
  }

  /** What the figures below are about, as `state` goes by the settings as they are now. */
  let about: ScoresTarget | null = null
  let connected = false
  const same = (a: ScoresTarget | null, b: ScoresTarget | null) => a?.url === b?.url && a?.key === b?.key
  const fresh = () => ({
    running: false,
    lastTriedAt: null as string | null,
    lastOkAt: null as string | null,
    error: null as string | null,
    accepted: 0,
    waiting: 0,
    notLinked: [] as string[],
    noPlan: [] as string[],
  })
  let state = fresh()

  /** A number above every one used before, kept before it is used, so a restart cannot repeat one. */
  const nextSequence = (file: FeedFile): number => {
    file.sequence = Math.max(file.sequence + 1, now().getTime())
    write(file)
    return file.sequence
  }

  const post = async (to: ScoresTarget, key: string, message: ScoresMessage | TestMessage) => {
    // Changed or removed while sending: nothing more goes to the old address or with the old key.
    if (!same(to, settings.target())) throw new Error('The address or API key was changed while sending. It starts again with the new one.')
    let response: Response
    try {
      response = await doFetch(to.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-API-Key': key },
        body: JSON.stringify(message),
        // The key and the scores go to this address and nowhere it might point to.
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      return { status: response.status, ok: response.ok, reply: await replyOf(response) }
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
      // Never the library's own message: it can hold the address.
      throw new Error(timedOut ? 'The other app did not answer in 20 seconds.' : 'The other app could not be reached. Check the address, its HTTPS certificate and that it does not redirect.')
    }
  }

  const refused = (status: number): string => {
    if (status === 401 || status === 403) return `The other app refused the API key (HTTP ${status}). Both apps must have the same key.`
    if (status === 404 || status === 405) return `The other app does not take scores at this address (HTTP ${status}).`
    if (status === 409) return 'The other app says it already has a newer message (HTTP 409).'
    if (status === 413) return 'The other app says the message is too large (HTTP 413).'
    return `The other app answered with an error (HTTP ${status}).`
  }

  /** A wrong key must be refused and ours accepted before any score is sent. */
  const prove = async (to: ScoresTarget, file: FeedFile) => {
    const test = (): TestMessage => ({ version: SCORE_FEED_VERSION, source: 'onedesk-crm', type: 'test', sequence: nextSequence(file), sentAt: now().toISOString(), revision: randomBytes(16).toString('hex') })
    const wrong = await post(to, `wrong-${randomBytes(24).toString('hex')}`, test())
    if (wrong.status !== 401 && wrong.status !== 403) {
      if (wrong.ok) throw new Error('The other app accepted a wrong API key, so no scores were sent. It must check the key and answer 401 when it is wrong.')
      throw new Error(`${refused(wrong.status)} It must answer 401 to a wrong API key.`)
    }
    const message = test()
    const right = await post(to, to.key, message)
    if (!right.ok) throw new Error(refused(right.status))
    if (right.reply?.ok !== true || right.reply.type !== 'test' || right.reply.revision !== message.revision) {
      throw new Error('The other app took the key but did not confirm the test message, so no scores were sent. Its reply must repeat the type and revision.')
    }
  }

  const go = async (to: ScoresTarget): Promise<void> => {
    await deps.prepare?.()
    const { contents, noPlan } = deps.source()
    const file = read(to.url)
    state.noPlan = noPlan
    state.notLinked = [...new Set(contents.flatMap((c) => c.people.filter((p) => !p.employeeCode).map((p) => p.name)))].sort()
    const due = contents.filter((c) => file.accepted[c.period.id]?.revision !== c.revision)
    state.accepted = contents.length - due.length
    state.waiting = due.length
    // Proven after each start and after each failure; also when there is nothing to send, so the panel does not go stale.
    if (!connected) {
      await prove(to, file)
      connected = true
      logger.info('score feed: connection proven', { host: new URL(to.url).host })
    }
    for (const c of due) {
      const message: ScoresMessage = {
        version: SCORE_FEED_VERSION,
        source: 'onedesk-crm',
        type: 'scores',
        sequence: nextSequence(file),
        sentAt: now().toISOString(),
        revision: c.revision,
        period: c.period,
        people: c.people,
      }
      const { ok, status, reply } = await post(to, to.key, message)
      if (!ok) throw new Error(`${refused(status)} (${c.period.id})`)
      if (reply?.ok !== true || reply.id !== c.period.id || reply.revision !== c.revision) {
        throw new Error(`The other app did not confirm ${c.period.id}, so it will be sent again. Its reply must repeat the period id and revision.`)
      }
      file.accepted[c.period.id] = { revision: c.revision, at: now().toISOString() }
      write(file)
      state.accepted++
      state.waiting--
      logger.info('score feed: period accepted', { id: c.period.id, status: c.period.status, people: c.people.length })
    }
  }

  let current: Promise<ScoreFeedStatus> | null = null
  const run = (): Promise<ScoreFeedStatus> => {
    const to = settings.target()
    // One going to another address or with another key stops by itself; then this one goes.
    if (current) return same(to, about) ? current : current.then(run)
    if (!to) return Promise.resolve(status())
    // A new address or key starts from nothing proven.
    if (!same(to, about)) {
      about = to
      connected = false
      state = fresh()
    }
    current = (async () => {
      state.running = true
      state.lastTriedAt = now().toISOString()
      try {
        await go(to)
        state.error = null
        state.lastOkAt = now().toISOString()
      } catch (err) {
        connected = false
        state.error = err instanceof Error ? err.message : String(err)
        logger.warn('score feed: not sent; tried again in ten minutes', { error: state.error })
      } finally {
        state.running = false
        current = null
      }
      return status()
    })()
    return current
  }
  const status = (): ScoreFeedStatus => {
    const problem = settings.problem()
    const to = settings.target()
    // What happened with the address and key before these says nothing about these.
    const known = to && same(to, about) ? state : fresh()
    return {
      ...known,
      ...settings.view(),
      state: problem ? 'problem' : to ? 'on' : 'off',
      connected: known === state && connected,
      error: problem ?? known.error,
      notLinked: [...known.notLinked],
      noPlan: [...known.noPlan],
    }
  }

  if (settings.problem()) logger.warn('score feed: saved settings not read; nothing is sent')
  return { run, status }
}

/** Two minutes after start, then every ten minutes. */
export function startScoreSends(sender: ScoreSender): () => void {
  const first = setTimeout(() => void sender.run(), FIRST_MS)
  const timer = setInterval(() => void sender.run(), SCORE_FEED_MS)
  first.unref?.()
  timer.unref?.()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
