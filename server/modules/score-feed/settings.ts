/**
 * The score API's key and the other app's address, as the administrator sets
 * them in the Admin Panel (1 Dec 2026, the user: the CRM makes the API key).
 *
 * The CRM has to send the key, so it is kept as it is, in the accounts folder
 * beside the session secret; it is never in the working data, the PostgreSQL
 * copy, a log or a status. It is shown once, when it is made. A change counts
 * at once, with no restart.
 */

import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SCORES_SETTINGS_FILE = 'scores-api.json'
/** Letters and numbers only: chat and email can take away other characters. */
const KEY_SHAPE = /^OdkScores[0-9a-f]{64}$/

interface SavedKey {
  value: string
  madeAt: string
  madeBy: string
}
interface SettingsFile {
  version: 1
  url: string | null
  key: SavedKey | null
}

export interface ScoresTarget {
  url: string
  key: string
}

export interface ScoresSettings {
  /** Where to send and with which key; null while either is missing. */
  target(): ScoresTarget | null
  /** What the administrator sees: never the key, only its last four characters. */
  view(): { url: string | null; key: { end: string; madeAt: string; madeBy: string } | null }
  /** Why the saved settings cannot be read; null when they can. */
  problem(): string | null
  /** Saves the address, or removes it when empty. Throws a message for the screen. */
  saveUrl(value: unknown): void
  /** Makes a new key, in place of any there is, and gives it back this once. */
  makeKey(by: string): string
  removeKey(): void
}

/** An address scores may be sent to. Throws a message for the screen. */
export function checkScoresUrl(value: unknown): string | null {
  if (value !== null && value !== undefined && typeof value !== 'string') throw new Error('The address is not text.')
  const address = (value ?? '').trim()
  if (!address) return null
  if (address.length > 500) throw new Error('The address is too long.')
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new Error('Give the full address, starting with https://.')
  }
  // The same PC is the one place that needs no HTTPS.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('The address must start with https://, so the key and the scores cannot be read on the way.')
  if (url.username || url.password || url.search || url.hash) throw new Error('Give the address only: no login, ? or # in it.')
  return url.href
}

const isKey = (k: unknown): k is SavedKey => {
  const key = k as SavedKey | null
  return Boolean(key) && typeof key!.value === 'string' && KEY_SHAPE.test(key!.value) && typeof key!.madeAt === 'string' && typeof key!.madeBy === 'string'
}

export function createScoresSettings(dir: string, now: () => Date = () => new Date()): ScoresSettings {
  const path = join(dir, SCORES_SETTINGS_FILE)
  const EMPTY: SettingsFile = { version: 1, url: null, key: null }
  let problem: string | null = null

  const read = (): SettingsFile => {
    if (!existsSync(path)) return EMPTY
    const f = JSON.parse(readFileSync(path, 'utf8')) as SettingsFile
    if (f?.version !== 1 || (f.key !== null && !isKey(f.key))) throw new Error('not the settings')
    return { version: 1, url: checkScoresUrl(f.url), key: f.key }
  }
  let held = EMPTY
  try {
    held = read()
  } catch {
    // Never the file's own text: it holds the key.
    problem = 'The saved address and API key could not be read. Create a new key and save the address again.'
  }

  const write = (next: SettingsFile) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${path}.tmp`, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 })
    renameSync(`${path}.tmp`, path)
    // Best effort on Windows, where the folder's own access counts.
    try {
      chmodSync(path, 0o600)
    } catch {
      /* nothing else to do */
    }
    held = next
    problem = null
  }

  return {
    target: () => (held.url && held.key ? { url: held.url, key: held.key.value } : null),
    view: () => ({ url: held.url, key: held.key ? { end: held.key.value.slice(-4), madeAt: held.key.madeAt, madeBy: held.key.madeBy } : null }),
    problem: () => problem,
    saveUrl: (value) => write({ ...held, url: checkScoresUrl(value) }),
    makeKey: (by) => {
      const value = `OdkScores${randomBytes(32).toString('hex')}`
      write({ ...held, key: { value, madeAt: now().toISOString(), madeBy: by } })
      return value
    },
    removeKey: () => write({ ...held, key: null }),
  }
}
