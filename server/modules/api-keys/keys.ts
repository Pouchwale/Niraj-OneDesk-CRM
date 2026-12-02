/**
 * The master API keys (2 Dec 2026), kept in the accounts folder beside the
 * session secret.
 *
 * Each key may have the other app's address: the CRM then sends that app the
 * ticked submodules itself, every ten minutes, with the key (the user, 2 Dec
 * 2026: "bane same rite kaam karva joiye like score card"). So the key is kept
 * as it is, like the score key was, and checked against its hash when an app
 * asks. It is shown once, when it is made, and never in a list, log or status.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_SCOPES, KEY_LIFETIMES, type ApiKeyRequest, type ApiKeyView, type ScopeAccess } from '../../../shared/api-keys'

export const API_KEYS_FILE = 'api-keys.json'
/** Letters and numbers only: chat and email can take away other characters. */
const KEY_SHAPE = /^OdkApi[0-9a-f]{64}$/
/** How often the last-used time is written down; it is kept in memory in between. */
const TOUCH_WRITE_MS = 60_000
export const MAX_KEYS = 50

interface SavedKey {
  id: string
  name: string
  /** The key itself, to send with the data; never shown again. Missing on keys made before 2 Dec 2026 13:55, which cannot send. */
  value?: string
  hash: string
  /** Where the CRM sends the data; null when the app only asks. */
  url: string | null
  end: string
  scopes: Record<string, ScopeAccess>
  createdAt: string
  createdBy: string
  expiresAt: string | null
  removedAt: string | null
  removedBy: string | null
  lastUsedAt: string | null
}
interface KeysFile {
  version: 1
  keys: SavedKey[]
}

/** A key that may be used now. */
export interface UsableKey {
  id: string
  name: string
  scopes: Record<string, ScopeAccess>
  expiresAt: string | null
}

/** Where one key's data goes, and with what. */
export interface KeyTarget {
  id: string
  name: string
  url: string
  key: string
  scopes: Record<string, ScopeAccess>
}

export interface ApiKeys {
  list(): ApiKeyView[]
  /** The active keys that have an address, as the sender needs them. */
  targets(): KeyTarget[]
  target(id: string): KeyTarget | null
  /** Saves the address, or removes it when empty. Throws a message for the screen. */
  setUrl(id: string, url: unknown): ApiKeyView
  /** Makes a key and gives it back this once. Throws a message for the screen. */
  make(request: unknown, by: string): { key: string; view: ApiKeyView }
  /** Stops a key at once; it stays listed as removed. */
  remove(id: string, by: string): ApiKeyView
  /** Takes a removed or expired key off the list for good (2 Dec 2026). Throws a message for the screen. */
  forget(id: string): ApiKeyView
  /** The key this text is, while it is active; null otherwise. */
  check(raw: unknown): UsableKey | null
  /** Why the saved keys cannot be read; null when they can. */
  problem(): string | null
}

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

const PRIVATE_HOST = /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|127\.\d+\.\d+\.\d+|localhost|\[::1\])$/

/** An address data may be sent to: HTTPS anywhere, or plain HTTP inside the office network. Throws a message for the screen. */
export function checkFeedUrl(value: unknown): string | null {
  if (value !== null && value !== undefined && typeof value !== 'string') throw new Error('The address is not text.')
  const address = (value ?? '').trim()
  if (!address) return null
  if (address.length > 500) throw new Error('The address is too long.')
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new Error('Give the full address, starting with https:// (or http:// for an app in the office).')
  }
  const office = PRIVATE_HOST.test(url.hostname)
  if (url.protocol !== 'https:' && !(office && url.protocol === 'http:')) throw new Error('An app outside the office needs an address starting with https://, so the key and the data cannot be read on the way.')
  if (url.username || url.password || url.search || url.hash) throw new Error('Give the address only: no login, ? or # in it.')
  return url.href
}

/** A request as the Admin Panel sends it, checked. Throws a message for the screen. */
export function checkKeyRequest(value: unknown): ApiKeyRequest {
  const r = (value ?? {}) as Partial<ApiKeyRequest>
  const name = typeof r.name === 'string' ? r.name.trim().replace(/\s+/g, ' ') : ''
  if (name.length < 2 || name.length > 60) throw new Error('Give the key a name of 2 to 60 characters, e.g. the app that will use it.')
  if (!r.scopes || typeof r.scopes !== 'object' || Array.isArray(r.scopes)) throw new Error('Tick at least one submodule.')
  const scopes: Record<string, ScopeAccess> = {}
  for (const [id, access] of Object.entries(r.scopes)) {
    const scope = API_SCOPES.find((s) => s.id === id)
    if (!scope) throw new Error(`"${id}" is not a submodule.`)
    if (access !== 'read' && access !== 'act') throw new Error(`Choose read or act for ${scope.module}: ${scope.label}.`)
    if (access === 'act' && !scope.canAct) throw new Error(`${scope.module}: ${scope.label} can only be read.`)
    scopes[id] = access
  }
  if (Object.keys(scopes).length === 0) throw new Error('Tick at least one submodule.')
  if (r.days === undefined || !KEY_LIFETIMES.includes(r.days)) throw new Error('Choose how long the key lasts.')
  return { name, scopes, days: r.days, url: checkFeedUrl(r.url) }
}

const isSaved = (k: unknown): k is SavedKey => {
  const s = k as SavedKey
  return (
    Boolean(s) && typeof s.id === 'string' && typeof s.name === 'string' && (s.value === undefined || KEY_SHAPE.test(s.value)) && /^[0-9a-f]{64}$/.test(s.hash) &&
    typeof s.scopes === 'object' && typeof s.createdAt === 'string' && (s.url === undefined || s.url === null || typeof s.url === 'string')
  )
}

export function createApiKeys(dir: string, now: () => Date = () => new Date()): ApiKeys {
  const path = join(dir, API_KEYS_FILE)
  let problem: string | null = null
  let held: KeysFile = { version: 1, keys: [] }
  try {
    if (existsSync(path)) {
      const f = JSON.parse(readFileSync(path, 'utf8')) as KeysFile
      if (f?.version !== 1 || !Array.isArray(f.keys) || !f.keys.every(isSaved)) throw new Error('not the keys')
      // Keys made by the first version (12:07-13:55 on 2 Dec 2026) have no address and no kept value.
      held = { version: 1, keys: f.keys.map((k) => ({ ...k, url: k.url ?? null })) }
    }
  } catch {
    // No key works until it is put right: better than letting a broken list let anyone in.
    problem = 'The saved API keys could not be read, so none of them work. Create new keys.'
  }
  const touched = new Map<string, string>()
  let lastTouchWrite = 0

  const write = (next: KeysFile) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${path}.tmp`, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 })
    renameSync(`${path}.tmp`, path)
    try {
      chmodSync(path, 0o600)
    } catch {
      /* Windows: the folder's own access counts. */
    }
    held = next
    problem = null
  }
  const withTouches = (keys: SavedKey[]) => keys.map((k) => (touched.has(k.id) ? { ...k, lastUsedAt: touched.get(k.id)! } : k))

  const stateOf = (k: SavedKey): ApiKeyView['state'] =>
    k.removedAt ? 'removed' : k.expiresAt && Date.parse(k.expiresAt) <= now().getTime() ? 'expired' : 'active'
  const view = (k: SavedKey): ApiKeyView => ({
    id: k.id, name: k.name, end: k.end, url: k.url, scopes: k.scopes, createdAt: k.createdAt, createdBy: k.createdBy, expiresAt: k.expiresAt,
    removedAt: k.removedAt, removedBy: k.removedBy, lastUsedAt: touched.get(k.id) ?? k.lastUsedAt, state: stateOf(k),
  })

  const targetOf = (k: SavedKey): KeyTarget | null => (k.url && k.value && stateOf(k) === 'active' ? { id: k.id, name: k.name, url: k.url, key: k.value, scopes: k.scopes } : null)

  return {
    list: () => [...held.keys].reverse().map(view),
    targets: () => (problem ? [] : held.keys.map(targetOf).filter((t): t is KeyTarget => t !== null)),
    target: (id) => {
      const k = held.keys.find((x) => x.id === id)
      return k && !problem ? targetOf(k) : null
    },
    setUrl: (id, url) => {
      const k = held.keys.find((x) => x.id === id)
      if (!k) throw new Error('That key was not found.')
      if (k.removedAt) throw new Error('That key was removed.')
      if (!k.value) throw new Error('This key was made before keys could send. Make a new key with the address, and remove this one.')
      const next = checkFeedUrl(url)
      write({ version: 1, keys: withTouches(held.keys).map((x) => (x.id === id ? { ...x, url: next } : x)) })
      return view(held.keys.find((x) => x.id === id)!)
    },
    problem: () => problem,
    make: (request, by) => {
      const r = checkKeyRequest(request)
      if (held.keys.filter((k) => stateOf(k) === 'active').length >= MAX_KEYS) throw new Error(`There are already ${MAX_KEYS} working keys. Remove one first.`)
      const key = `OdkApi${randomBytes(32).toString('hex')}`
      const at = now()
      const saved: SavedKey = {
        id: `key-${randomBytes(6).toString('hex')}`, name: r.name, value: key, hash: sha(key), end: key.slice(-4), url: r.url ?? null, scopes: r.scopes,
        createdAt: at.toISOString(), createdBy: by, expiresAt: r.days === null ? null : new Date(at.getTime() + r.days * 86_400_000).toISOString(),
        removedAt: null, removedBy: null, lastUsedAt: null,
      }
      write({ version: 1, keys: [...withTouches(held.keys), saved] })
      return { key, view: view(saved) }
    },
    remove: (id, by) => {
      const k = held.keys.find((x) => x.id === id)
      if (!k) throw new Error('That key was not found.')
      if (k.removedAt) return view(k)
      const next = { ...k, removedAt: now().toISOString(), removedBy: by }
      write({ version: 1, keys: withTouches(held.keys).map((x) => (x.id === id ? { ...next, lastUsedAt: touched.get(id) ?? x.lastUsedAt } : x)) })
      return view(held.keys.find((x) => x.id === id)!)
    },
    forget: (id) => {
      const k = held.keys.find((x) => x.id === id)
      if (!k) throw new Error('That key was not found.')
      if (stateOf(k) === 'active') throw new Error('Remove the key first: it still works.')
      const gone = view(k)
      write({ version: 1, keys: withTouches(held.keys).filter((x) => x.id !== id) })
      touched.delete(id)
      return gone
    },
    check: (raw) => {
      if (problem || typeof raw !== 'string' || !KEY_SHAPE.test(raw)) return null
      const want = Buffer.from(sha(raw), 'hex')
      const k = held.keys.find((x) => timingSafeEqual(Buffer.from(x.hash, 'hex'), want))
      if (!k || stateOf(k) !== 'active') return null
      const at = now()
      touched.set(k.id, at.toISOString())
      if (at.getTime() - lastTouchWrite > TOUCH_WRITE_MS) {
        lastTouchWrite = at.getTime()
        try {
          write({ version: 1, keys: withTouches(held.keys) })
        } catch {
          /* Only the last-used time; it is written next time. */
        }
      }
      return { id: k.id, name: k.name, scopes: k.scopes, expiresAt: k.expiresAt }
    },
  }
}
