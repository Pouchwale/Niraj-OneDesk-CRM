/**
 * The CRM sends each app its ticked submodules (2 Dec 2026, the user: the
 * master API keys must work "like score card").
 *
 * For every working key with an address, every ten minutes (first after two):
 *
 *   - Scores: the score sender as it always was (score-feed/sender.ts), one per
 *     key, with that key and address. Same messages, same rules.
 *   - Every other ticked submodule: what /api/v1 gives for it, sent only when
 *     it has changed since the app last took it. "Took it" means 2xx with a
 *     reply that repeats the submodule id and the revision.
 *
 * Nothing leaves before the connection is proven, exactly as for the scores: a
 * wrong key must be refused (401 or 403) and ours accepted with a test message.
 * No redirects; the key goes only to the saved address; never logged or shown.
 */

import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_SCOPES, type KeyFeedStatus } from '../../../shared/api-keys'
import type { Logger } from '../../logger'
import type { ScoreSender } from '../score-feed/sender'
import type { ScoresSettings } from '../score-feed/settings'

export type { KeyFeedStatus }
import type { ApiKeys, KeyTarget } from './keys'

export const FEED_VERSION = 1
export const FEED_MS = 10 * 60 * 1000
const FIRST_MS = 2 * 60 * 1000
const TIMEOUT_MS = 30_000
const MAX_REPLY = 64 * 1024
const FILE = 'submodules.json'

export interface TestMessage {
  version: number
  source: 'onedesk-crm'
  type: 'test'
  sequence: number
  sentAt: string
  revision: string
}
export interface SubmoduleMessage {
  version: number
  source: 'onedesk-crm'
  type: 'submodule'
  sequence: number
  sentAt: string
  revision: string
  submodule: { id: string; module: string; label: string; access: 'read' | 'act' }
  data: unknown
}


interface FeedFile {
  version: 1
  target: string
  sequence: number
  accepted: Record<string, { revision: string; at: string }>
}

export interface ApiFeeds {
  /** Sends what has changed to every app with an address. Never throws. */
  runAll(): Promise<void>
  /** Sends one key's now, and says how it went. */
  run(id: string): Promise<KeyFeedStatus | null>
  status(id: string): KeyFeedStatus | null
}

interface Deps {
  keys: Pick<ApiKeys, 'targets' | 'target' | 'list' | 'problem'>
  dir: string
  /** What /api/v1 gives for this path, read with this key. Throws a message when it cannot. */
  read: (key: string, path: string) => Promise<unknown>
  /** The scores sender for one key, with its own folder. */
  scoreSender: (settings: Pick<ScoresSettings, 'target' | 'view' | 'problem'>, dir: string) => ScoreSender
  logger: Logger
  fetch?: typeof fetch
  now?: () => Date
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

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

const refused = (status: number): string => {
  if (status === 401 || status === 403) return `The other app refused the API key (HTTP ${status}). Both apps must have the same key.`
  if (status === 404 || status === 405) return `The other app does not take data at this address (HTTP ${status}).`
  if (status === 413) return 'The other app says the message is too large (HTTP 413).'
  return `The other app answered with an error (HTTP ${status}).`
}

export function createApiFeeds(deps: Deps): ApiFeeds {
  const { keys, logger } = deps
  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? (() => new Date())
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const folder = (id: string) => join(deps.dir, 'api-feeds', id)

  const read = (id: string, url: string): FeedFile => {
    const path = join(folder(id), FILE)
    const target = sha(url)
    if (existsSync(path)) {
      try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as FeedFile
        if (f?.version === 1 && Number.isSafeInteger(f.sequence) && isRecord(f.accepted)) return f.target === target ? f : { version: 1, target, sequence: f.sequence, accepted: {} }
      } catch {
        // Everything is sent again.
      }
    }
    return { version: 1, target, sequence: 0, accepted: {} }
  }
  const write = (id: string, file: FeedFile) => {
    mkdirSync(folder(id), { recursive: true })
    const path = join(folder(id), FILE)
    writeFileSync(`${path}.tmp`, JSON.stringify(file))
    renameSync(`${path}.tmp`, path)
  }
  const nextSequence = (id: string, file: FeedFile) => {
    file.sequence = Math.max(file.sequence + 1, now().getTime())
    write(id, file)
    return file.sequence
  }

  const fresh = (): KeyFeedStatus => ({ running: false, lastTriedAt: null, lastOkAt: null, error: null, accepted: 0, waiting: 0, scores: null })
  const states = new Map<string, { about: string; connected: boolean; state: KeyFeedStatus; current: Promise<KeyFeedStatus> | null }>()
  const scoreSenders = new Map<string, ScoreSender>()
  const aboutOf = (t: KeyTarget) => sha(`${t.url}\n${t.key}\n${JSON.stringify(t.scopes)}`)

  const scoreSenderOf = (id: string): ScoreSender => {
    let s = scoreSenders.get(id)
    if (!s) {
      s = deps.scoreSender(
        {
          target: () => {
            const t = keys.target(id)
            return t && t.scopes.scores ? { url: t.url, key: t.key } : null
          },
          view: () => {
            const v = keys.list().find((k) => k.id === id)
            return { url: v?.url ?? null, key: v ? { end: v.end, madeAt: v.createdAt, madeBy: v.createdBy } : null }
          },
          problem: () => keys.problem(),
        },
        folder(id)
      )
      scoreSenders.set(id, s)
    }
    return s
  }

  const post = async (t: KeyTarget, key: string, message: TestMessage | SubmoduleMessage) => {
    const still = keys.target(t.id)
    if (!still || still.url !== t.url || still.key !== t.key) throw new Error('The address was changed or the key removed while sending. It starts again with the new one.')
    let response: Response
    try {
      response = await doFetch(t.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-API-Key': key },
        body: JSON.stringify(message),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      return { status: response.status, ok: response.ok, reply: await replyOf(response) }
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
      throw new Error(timedOut ? 'The other app did not answer in 30 seconds.' : 'The other app could not be reached. Check the address, its HTTPS certificate and that it does not redirect.')
    }
  }

  const prove = async (t: KeyTarget, file: FeedFile) => {
    const test = (): TestMessage => ({ version: FEED_VERSION, source: 'onedesk-crm', type: 'test', sequence: nextSequence(t.id, file), sentAt: now().toISOString(), revision: randomBytes(16).toString('hex') })
    const wrong = await post(t, `wrong-${randomBytes(24).toString('hex')}`, test())
    if (wrong.status !== 401 && wrong.status !== 403) {
      if (wrong.ok) throw new Error('The other app accepted a wrong API key, so nothing was sent. It must check the key and answer 401 when it is wrong.')
      throw new Error(`${refused(wrong.status)} It must answer 401 to a wrong API key.`)
    }
    const message = test()
    const right = await post(t, t.key, message)
    if (!right.ok) throw new Error(refused(right.status))
    if (right.reply?.ok !== true || right.reply.type !== 'test' || right.reply.revision !== message.revision) {
      throw new Error('The other app took the key but did not confirm the test message, so nothing was sent. Its reply must repeat the type and revision.')
    }
  }

  const go = async (t: KeyTarget, entry: { connected: boolean; state: KeyFeedStatus }) => {
    const scopes = API_SCOPES.filter((s) => s.id !== 'scores' && t.scopes[s.id])
    const items: { scope: (typeof scopes)[number]; data: unknown; revision: string }[] = []
    for (const scope of scopes) {
      const data = await deps.read(t.key, scope.path)
      items.push({ scope, data, revision: sha(JSON.stringify(data)) })
    }
    const file = read(t.id, t.url)
    const due = items.filter((i) => file.accepted[i.scope.id]?.revision !== i.revision)
    entry.state.accepted = items.length - due.length
    entry.state.waiting = due.length
    if (items.length > 0 && !entry.connected) {
      await prove(t, file)
      entry.connected = true
      logger.info('api feed: connection proven', { key: t.id, host: new URL(t.url).host })
    }
    for (const i of due) {
      const message: SubmoduleMessage = {
        version: FEED_VERSION, source: 'onedesk-crm', type: 'submodule', sequence: nextSequence(t.id, file), sentAt: now().toISOString(), revision: i.revision,
        submodule: { id: i.scope.id, module: i.scope.module, label: i.scope.label, access: t.scopes[i.scope.id] }, data: i.data,
      }
      const { ok, status, reply } = await post(t, t.key, message)
      if (!ok) throw new Error(`${refused(status)} (${i.scope.module}: ${i.scope.label})`)
      if (reply?.ok !== true || reply.id !== i.scope.id || reply.revision !== i.revision) {
        throw new Error(`The other app did not confirm ${i.scope.module}: ${i.scope.label}, so it will be sent again. Its reply must repeat the submodule id and revision.`)
      }
      file.accepted[i.scope.id] = { revision: i.revision, at: now().toISOString() }
      write(t.id, file)
      entry.state.accepted++
      entry.state.waiting--
      logger.info('api feed: submodule accepted', { key: t.id, submodule: i.scope.id })
    }
  }

  const run = async (id: string): Promise<KeyFeedStatus | null> => {
    const t = keys.target(id)
    if (!t) return null
    let entry = states.get(id)
    // A new address, key or set of submodules starts from nothing proven.
    if (!entry || entry.about !== aboutOf(t)) {
      if (entry?.current) await entry.current.catch(() => undefined)
      entry = { about: aboutOf(t), connected: false, state: fresh(), current: null }
      states.set(id, entry)
    }
    if (entry.current) return entry.current
    const e = entry
    e.current = (async () => {
      e.state.running = true
      e.state.lastTriedAt = now().toISOString()
      try {
        await go(t, e)
        e.state.error = null
        e.state.lastOkAt = now().toISOString()
      } catch (err) {
        e.connected = false
        e.state.error = err instanceof Error ? err.message : String(err)
        logger.warn('api feed: not sent; tried again in ten minutes', { key: id, error: e.state.error })
      }
      try {
        e.state.scores = t.scopes.scores ? await scoreSenderOf(id).run() : null
      } finally {
        e.state.running = false
        e.current = null
      }
      return { ...e.state }
    })()
    return e.current
  }

  const status = (id: string): KeyFeedStatus | null => {
    const t = keys.target(id)
    if (!t) return null
    const entry = states.get(id)
    const known = entry && entry.about === aboutOf(t) ? { ...entry.state } : fresh()
    if (t.scopes.scores) known.scores = scoreSenderOf(id).status()
    return known
  }

  return {
    runAll: async () => {
      for (const t of keys.targets()) await run(t.id).catch(() => undefined)
    },
    run,
    status,
  }
}

/** Two minutes after start, then every ten minutes. */
export function startApiFeeds(feeds: ApiFeeds): () => void {
  const first = setTimeout(() => void feeds.runAll(), FIRST_MS)
  const timer = setInterval(() => void feeds.runAll(), FEED_MS)
  first.unref?.()
  timer.unref?.()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
