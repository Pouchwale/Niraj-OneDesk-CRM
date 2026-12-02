/**
 * Admin Panel → API keys for other apps (2 Dec 2026, the user: "make the master
 * api key where i can select the multiple modules submodules like dispute
 * approval ... and make the api key accordingly by just selecting").
 *
 * The administrator ticks submodules, picks read or read + approve for the
 * approvals, chooses how long the key lasts, gives the other app's address, and
 * gets the key once. The CRM then sends that app the ticked submodules every
 * ten minutes, as the Scores card did (it is now the Scores submodule here); an
 * app on the office network may also ask /api/v1 and answer approvals. A key
 * can be removed at any time and stops at once.
 */

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Copy, KeyRound, Send } from 'lucide-react'
import { toast } from 'sonner'

import { GlassCard } from '@/components/shared/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { deleteApiKey, getApiKeys, makeApiKey, removeApiKey, saveApiKeyAddress, sendApiKeyNow, type ApiKeyList } from '@/lib/api-keys-api'
import { copyText } from '@/lib/customer-statement'
import { cn } from '@/lib/utils'
import { API_KEY_HEADER, API_SCOPES, KEY_LIFETIMES, scopeById, type ApiKeyView, type KeyFeedStatus, type ScopeAccess } from '../../../shared/api-keys'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never')
const lifetime = (days: number | null) => (days === null ? 'Until removed' : days === 365 ? '1 year' : `${days} days`)
const STATE = { active: ['Working', 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'], expired: ['Expired', 'bg-amber-500/15 text-amber-700 dark:text-amber-300'], removed: ['Removed', 'bg-muted text-muted-foreground'] } as const

const modules = [...new Set(API_SCOPES.map((s) => s.module))]

/** The one line that says how the sending to this key's app is going. */
export function keyHeadline(k: ApiKeyView, feed: KeyFeedStatus | undefined): { text: string; tone: 'good' | 'bad' | 'plain' } {
  if (k.state !== 'active') return { text: k.state === 'expired' ? 'Expired: nothing is sent, and the app cannot ask.' : 'Removed: nothing is sent, and the app cannot ask.', tone: 'plain' }
  if (!k.url) return { text: 'Nothing is sent: no address. The app can only ask the CRM (office network).', tone: 'plain' }
  if (!feed) return { text: 'Ready. It goes within ten minutes, or press Send now.', tone: 'plain' }
  const error = feed.error ?? feed.scores?.error ?? null
  if (error) return { text: error, tone: 'bad' }
  if (feed.running || feed.scores?.running) return { text: 'Sending…', tone: 'plain' }
  if (!feed.lastOkAt && !feed.scores?.lastOkAt) return { text: 'Ready. It goes within ten minutes, or press Send now.', tone: 'plain' }
  const parts = [feed.accepted + feed.waiting > 0 ? `${feed.accepted} submodule${feed.accepted === 1 ? '' : 's'} up to date` : null, feed.scores ? `${feed.scores.accepted} score periods up to date` : null].filter(Boolean)
  return { text: `Working: ${parts.join(', ')} in the other app.`, tone: 'good' }
}

function KeyRow({ k, feed, busy, onList, onRemove, onDelete }: { k: ApiKeyView; feed: KeyFeedStatus | undefined; busy: boolean; onList: (l: ApiKeyList) => void; onRemove: () => void; onDelete: () => void }) {
  const [address, setAddress] = useState(k.url ?? '')
  const [working, setWorking] = useState<'address' | 'send' | null>(null)
  useEffect(() => setAddress(k.url ?? ''), [k.url])
  const head = keyHeadline(k, feed)
  const save = (e: FormEvent) => {
    e.preventDefault()
    setWorking('address')
    saveApiKeyAddress(k.id, address)
      .then((l) => {
        onList(l)
        toast.success(address.trim() ? 'Address saved. The data goes within ten minutes.' : 'Address removed. Nothing more is sent.')
      })
      .catch((err: unknown) => toast.error('Not saved.', { description: err instanceof Error ? err.message : 'Try again.' }))
      .finally(() => setWorking(null))
  }
  const send = () => {
    setWorking('send')
    sendApiKeyNow(k.id)
      .then((l) => {
        onList(l)
        const f = l.feeds[k.id]
        const error = f?.error ?? f?.scores?.error
        if (error) toast.error('Not sent.', { description: error })
        else toast.success('The other app has everything ticked.')
      })
      .catch((err: unknown) => toast.error('Not sent.', { description: err instanceof Error ? err.message : 'Try again.' }))
      .finally(() => setWorking(null))
  }
  const waiting = (feed?.waiting ?? 0) + (feed?.scores?.waiting ?? 0)
  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3" data-testid="api-key-row">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{k.name}</span>
        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', STATE[k.state][1])}>{STATE[k.state][0]}</span>
        <span className="font-mono text-xs text-muted-foreground">…{k.end}</span>
        <span className="ml-auto flex flex-wrap gap-1">
          {k.state === 'active' && k.url && (
            <Button size="sm" variant="outline" className="gap-1.5" onClick={send} disabled={busy || working !== null} data-testid="api-key-send">
              <Send className="h-3.5 w-3.5" />
              {working === 'send' ? 'Sending…' : 'Send now'}
            </Button>
          )}
          {k.state === 'active' && (
            <Button size="sm" variant="ghost" className="text-rose-600 hover:text-rose-700 dark:text-rose-400" onClick={onRemove} disabled={busy || working !== null} data-testid="api-key-remove">
              Remove
            </Button>
          )}
          {k.state !== 'active' && (
            <Button size="sm" variant="ghost" className="text-rose-600 hover:text-rose-700 dark:text-rose-400" onClick={onDelete} disabled={busy || working !== null} data-testid="api-key-delete">
              Delete
            </Button>
          )}
        </span>
      </div>
      <p className={cn('break-words text-sm', head.tone === 'good' && 'text-emerald-600 dark:text-emerald-400', head.tone === 'bad' && 'text-rose-600 dark:text-rose-400')} data-testid="api-key-state">
        {head.text}
      </p>
      {feed && (feed.lastTriedAt || feed.scores?.lastTriedAt) && (
        <p className="text-xs text-muted-foreground">
          Up to date: {when(feed.lastOkAt ?? feed.scores?.lastOkAt ?? null)} · last tried: {when(feed.lastTriedAt ?? feed.scores?.lastTriedAt ?? null)}
          {waiting > 0 && ` · ${waiting} waiting`}
        </p>
      )}
      {feed?.scores && feed.scores.notLinked.length > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">No employee code, so the other app cannot match their scores: {feed.scores.notLinked.join(', ')}.</p>}
      {feed?.scores && feed.scores.noPlan.length > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">No weightage, so their scores are not sent: {feed.scores.noPlan.join(', ')}.</p>}
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(k.scopes).map(([id, access]) => {
          const s = scopeById(id)
          return (
            <span key={id} className={cn('rounded-md px-2 py-0.5 text-xs', access === 'act' ? 'bg-primary/15 text-primary' : 'bg-muted text-foreground/80')}>
              {s ? `${s.module}: ${s.label}` : id}
              {access === 'act' ? ' · approve' : ''}
            </span>
          )
        })}
      </div>
      {k.state === 'active' && (
        <form className="flex flex-wrap gap-2" onSubmit={save}>
          <Input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="https://their-app.example.com/api/onedesk"
            aria-label={`Where the CRM sends the data of ${k.name}`}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            className="min-w-0 flex-1 basis-52 text-sm"
            data-testid="api-key-address"
          />
          <Button size="sm" variant="outline" type="submit" disabled={busy || working !== null || address.trim() === (k.url ?? '')} data-testid="api-key-save-address">
            {working === 'address' ? 'Saving…' : 'Save address'}
          </Button>
        </form>
      )}
      <p className="text-xs text-muted-foreground">
        Made {when(k.createdAt)} by {k.createdBy} · {k.expiresAt ? `${k.state === 'expired' ? 'expired' : 'expires'} ${when(k.expiresAt)}` : 'until removed'} · last asked {when(k.lastUsedAt)}
        {k.removedAt && ` · removed ${when(k.removedAt)}${k.removedBy ? ` by ${k.removedBy}` : ''}`}
      </p>
    </div>
  )
}

export function ApiKeysCard() {
  const [keys, setKeys] = useState<ApiKeyView[] | null>(null)
  const [feeds, setFeeds] = useState<ApiKeyList['feeds']>({})
  const [url, setUrl] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [days, setDays] = useState<number | null>(90)
  const [scopes, setScopes] = useState<Record<string, ScopeAccess>>({})
  const [newKey, setNewKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    getApiKeys().then(
      (r) => {
        setKeys(r.keys)
        setFeeds(r.feeds)
        setProblem(r.problem)
        setFailed(null)
      },
      (err: unknown) => setFailed(err instanceof Error ? err.message : 'Not read.')
    )
  }, [])
  useEffect(load, [load])
  const onList = (r: ApiKeyList) => {
    setKeys(r.keys)
    setFeeds(r.feeds)
    setProblem(r.problem)
  }

  const ticked = Object.keys(scopes).length
  const toggle = (id: string) =>
    setScopes((s) => {
      const next = { ...s }
      if (next[id]) delete next[id]
      else next[id] = 'read'
      return next
    })
  const setAccess = (id: string, access: ScopeAccess) => setScopes((s) => ({ ...s, [id]: access }))
  const tickModule = (module: string, on: boolean) =>
    setScopes((s) => {
      const next = { ...s }
      for (const scope of API_SCOPES.filter((x) => x.module === module)) {
        if (on) next[scope.id] ??= 'read'
        else delete next[scope.id]
      }
      return next
    })

  const create = (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    makeApiKey({ name, scopes, days, url })
      .then((made) => {
        setNewKey(made.key)
        onList(made)
        setName('')
        setUrl('')
        setScopes({})
        toast.success('API key made. Copy it now: it is shown only this once.')
      })
      .catch((err: unknown) => toast.error('Not made.', { description: err instanceof Error ? err.message : 'Try again.' }))
      .finally(() => setBusy(false))
  }
  const remove = (key: ApiKeyView) => {
    if (!window.confirm(`Remove the key "${key.name}"? It stops working at once, and the app using it gets nothing more.`)) return
    setBusy(true)
    removeApiKey(key.id)
      .then((r) => {
        onList(r)
        toast.success(`"${key.name}" removed.`)
      })
      .catch((err: unknown) => toast.error('Not removed.', { description: err instanceof Error ? err.message : 'Try again.' }))
      .finally(() => setBusy(false))
  }
  const forget = (key: ApiKeyView) => {
    if (!window.confirm(`Delete "${key.name}" from the list? It already does not work; this takes it off for good and cannot be undone.`)) return
    setBusy(true)
    deleteApiKey(key.id)
      .then((r) => {
        onList(r)
        toast.success(`"${key.name}" deleted.`)
      })
      .catch((err: unknown) => toast.error('Not deleted.', { description: err instanceof Error ? err.message : 'Try again.' }))
      .finally(() => setBusy(false))
  }
  const copyKey = () => {
    if (newKey && copyText(newKey)) toast.success('API key copied.')
    else toast.error('Not copied.', { description: 'Select the key and press Ctrl+C.' })
  }

  const base = useMemo(() => `${window.location.origin}/api/v1`, [])

  return (
    <GlassCard className="space-y-4 p-4 sm:p-6" data-testid="api-keys">
      <div className="flex flex-wrap items-start gap-3">
        <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">API keys for other apps</h3>
          <p className="text-xs text-muted-foreground">
            Tick what an app gets. Give its address and the CRM sends it the ticked submodules every ten minutes, only what changed, with the key in the{' '}
            <code className="rounded bg-muted px-1">{API_KEY_HEADER}</code> header. Scores go as before: every week, month and year from 28 Nov 2026, with the weightage. An app
            on the office network can also ask <code className="break-all rounded bg-muted px-1">{base}</code>, and approve or reject where you allow it.
          </p>
        </div>
      </div>

      {failed && <p className="text-sm text-rose-600 dark:text-rose-400">{failed}</p>}
      {problem && <p className="text-sm text-rose-600 dark:text-rose-400">{problem}</p>}

      {newKey && (
        <div className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3" data-testid="api-keys-new">
          <p className="text-sm font-medium">Copy this key now. It is shown only this once.</p>
          <div className="flex flex-wrap gap-2">
            <Input readOnly value={newKey} aria-label="New API key" autoComplete="off" spellCheck={false} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 basis-52 font-mono text-xs" />
            <Button size="sm" className="gap-1.5" onClick={copyKey} data-testid="api-keys-copy">
              <Copy className="h-4 w-4" />
              Copy
            </Button>
            <Button size="sm" variant="outline" onClick={() => setNewKey(null)} data-testid="api-keys-done">
              Done
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Give it to the app’s developer in person or through a password manager, not by chat or email. If it is lost or seen by anyone else, remove it and make a new one.</p>
        </div>
      )}

      <form className="space-y-3 border-t border-border/50 pt-4" onSubmit={create} data-testid="api-keys-form">
        <p className="text-sm font-medium">Make a key</p>
        <div className="flex flex-wrap gap-3">
          <label className="min-w-0 flex-1 basis-56 space-y-1 text-xs text-muted-foreground">
            Name (the app that will use it)
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Accounts dashboard" autoComplete="off" data-testid="api-keys-name" />
          </label>
          <label className="min-w-0 flex-1 basis-72 space-y-1 text-xs text-muted-foreground">
            The other app’s address (where the CRM sends; leave empty if it only asks)
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://their-app.example.com/api/onedesk" autoComplete="off" spellCheck={false} inputMode="url" data-testid="api-keys-url" />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            Lasts
            <select
              value={days === null ? 'forever' : String(days)}
              onChange={(e) => setDays(e.target.value === 'forever' ? null : Number(e.target.value))}
              className="block h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              data-testid="api-keys-days"
            >
              {KEY_LIFETIMES.map((d) => (
                <option key={String(d)} value={d === null ? 'forever' : String(d)}>
                  {lifetime(d)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {modules.map((module) => {
            const list = API_SCOPES.filter((s) => s.module === module)
            const all = list.every((s) => scopes[s.id])
            return (
              <fieldset key={module} className="rounded-lg border border-border/60 p-3" data-testid={`api-keys-module-${module}`}>
                <legend className="px-1 text-sm font-medium">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={all} onChange={(e) => tickModule(module, e.target.checked)} />
                    {module}
                  </label>
                </legend>
                <div className="space-y-1.5">
                  {list.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                        <input type="checkbox" className="h-4 w-4 accent-primary" checked={Boolean(scopes[s.id])} onChange={() => toggle(s.id)} data-testid={`api-scope-${s.id}`} />
                        {s.label}
                      </label>
                      {s.canAct && scopes[s.id] && (
                        <span className="inline-flex overflow-hidden rounded-md border border-border/70 text-xs" role="radiogroup" aria-label={`${s.label}: what the key may do`}>
                          {(['read', 'act'] as const).map((a) => (
                            <button
                              key={a}
                              type="button"
                              role="radio"
                              aria-checked={scopes[s.id] === a}
                              onClick={() => setAccess(s.id, a)}
                              className={cn('px-2 py-1', scopes[s.id] === a ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
                              data-testid={`api-scope-${s.id}-${a}`}
                            >
                              {a === 'read' ? 'Read' : 'Read + approve'}
                            </button>
                          ))}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </fieldset>
            )
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" className="gap-1.5" disabled={busy || ticked === 0 || name.trim().length < 2} data-testid="api-keys-make">
            <KeyRound className="h-4 w-4" />
            Make API key
          </Button>
          <span className="text-xs text-muted-foreground">{ticked === 0 ? 'Tick at least one submodule.' : `${ticked} submodule${ticked === 1 ? '' : 's'} ticked.`}</span>
        </div>
      </form>

      <div className="space-y-2 border-t border-border/50 pt-4">
        <p className="text-sm font-medium">Keys</p>
        {keys && keys.length === 0 && <p className="text-xs text-muted-foreground">None yet.</p>}
        {keys?.map((k) => (
          <KeyRow key={k.id} k={k} feed={feeds[k.id]} busy={busy} onList={onList} onRemove={() => remove(k)} onDelete={() => forget(k)} />
        ))}
      </div>
    </GlassCard>
  )
}
