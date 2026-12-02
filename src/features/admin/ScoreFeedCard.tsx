/**
 * Admin Panel → Scores to the other app (1 Dec 2026, the user's request): the
 * CRM sends every week's, month's and year's scores and weightage to the app
 * that works out the final score with CAPA and FMS.
 *
 * The administrator makes the API key here, gives it to that app's developer,
 * saves that app's address, and sees whether the scores are arriving and, if
 * not, why. The key is shown once, when it is made, and never again.
 */

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Copy, KeyRound, Send } from 'lucide-react'
import { toast } from 'sonner'

import { GlassCard } from '@/components/shared/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copyText } from '@/lib/customer-statement'
import { getScoreFeed, makeScoreFeedKey, removeScoreFeedKey, saveScoreFeedAddress, sendScoreFeed } from '@/lib/score-history-api'
import { cn } from '@/lib/utils'
import type { ScoreFeedStatus } from '../../../shared/score-feed'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'not yet')

/** The one line that says how it is going. */
export function feedHeadline(s: ScoreFeedStatus): { text: string; tone: 'good' | 'bad' | 'plain' } {
  if (s.state === 'off') {
    const next = !s.key && !s.url ? 'create an API key and save the other app’s address' : !s.key ? 'create an API key' : 'save the other app’s address'
    return { text: `Off, nothing is sent. To start, ${next}.`, tone: 'plain' }
  }
  if (s.error) return { text: s.error, tone: 'bad' }
  if (s.running) return { text: 'Sending…', tone: 'plain' }
  if (!s.lastOkAt) return { text: 'Ready. Press Send now, or the scores go by themselves within ten minutes.', tone: 'plain' }
  return { text: `Working: all ${s.accepted} periods are up to date in the other app.`, tone: 'good' }
}

export function ScoreFeedCard() {
  const [status, setStatus] = useState<ScoreFeedStatus | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [busy, setBusy] = useState<'key' | 'address' | 'send' | null>(null)

  const load = useCallback(() => {
    getScoreFeed().then(
      (s) => {
        setStatus(s)
        setAddress(s.url ?? '')
        setFailed(null)
      },
      (err: unknown) => setFailed(err instanceof Error ? err.message : 'Not read.')
    )
  }, [])
  useEffect(load, [load])

  const act = async (what: 'key' | 'address' | 'send', work: () => Promise<void>) => {
    setBusy(what)
    try {
      await work()
    } catch (err) {
      toast.error('Not done.', { description: err instanceof Error ? err.message : 'Try again.' })
    } finally {
      setBusy(null)
    }
  }

  const makeKey = () => {
    if (status?.key && !window.confirm('Create a new API key? The old key stops being used at once, and no scores arrive until the other app has the new one.')) return
    void act('key', async () => {
      const made = await makeScoreFeedKey()
      setNewKey(made.key)
      setStatus(made.status)
    })
  }
  const removeKey = () => {
    if (!window.confirm('Remove the API key? No more scores are sent until you create a new one and put it in the other app.')) return
    void act('key', async () => {
      setStatus(await removeScoreFeedKey())
      setNewKey(null)
      toast.success('API key removed. Nothing more is sent.')
    })
  }
  const copyKey = () => {
    if (newKey && copyText(newKey)) toast.success('API key copied.')
    else toast.error('Not copied.', { description: 'Select the key and press Ctrl+C.' })
  }
  const saveAddress = (e: FormEvent) => {
    e.preventDefault()
    void act('address', async () => {
      const s = await saveScoreFeedAddress(address)
      setStatus(s)
      setAddress(s.url ?? '')
      toast.success(s.url ? 'Address saved.' : 'Address removed. Nothing more is sent.')
    })
  }
  const send = () =>
    void act('send', async () => {
      const s = await sendScoreFeed()
      setStatus(s)
      if (s.error) toast.error('Not sent.', { description: s.error })
      else if (s.state === 'on') toast.success('The other app has every score.')
    })

  const head = status ? feedHeadline(status) : null

  return (
    <GlassCard className="space-y-4 p-4 sm:p-6" data-testid="score-feed">
      <div className="flex flex-wrap items-start gap-3">
        <Send className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">Scores to the other app</h3>
          <p className="text-xs text-muted-foreground">
            Every week, month and year from 28 Nov 2026, with the weightage, so that app can add CAPA and FMS and work out the final score. Changes go every ten minutes; a period still
            running is marked as not final.
          </p>
        </div>
      </div>

      {failed && <p className="text-sm text-rose-600 dark:text-rose-400">{failed}</p>}
      {head && (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <p
              className={cn('min-w-0 flex-1 break-words text-sm', head.tone === 'good' && 'text-emerald-600 dark:text-emerald-400', head.tone === 'bad' && 'text-rose-600 dark:text-rose-400')}
              data-testid="score-feed-state"
            >
              {head.text}
            </p>
            {status?.state === 'on' && (
              <Button size="sm" variant="outline" onClick={send} disabled={busy !== null} data-testid="score-feed-send">
                {busy === 'send' ? 'Sending…' : 'Send now'}
              </Button>
            )}
          </div>
          {status?.state === 'on' && (
            <p className="text-xs text-muted-foreground">
              Up to date: {when(status.lastOkAt)} · last tried: {when(status.lastTriedAt)}
              {status.waiting > 0 && ` · ${status.waiting} waiting`}
            </p>
          )}
          {status && status.notLinked.length > 0 && (
            <p className="text-xs text-amber-600 dark:text-amber-400">No employee code, so the other app cannot match them: {status.notLinked.join(', ')}.</p>
          )}
          {status && status.noPlan.length > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">No weightage, so not sent: {status.noPlan.join(', ')}.</p>}
        </div>
      )}

      {status && (
        <div className="space-y-2 border-t border-border/50 pt-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">1. API key</p>
              <p className="text-xs text-muted-foreground" data-testid="score-feed-key">
                {status.key ? `Ends in ${status.key.end} · made ${when(status.key.madeAt)} by ${status.key.madeBy}` : 'None yet.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {status.key && (
                <Button size="sm" variant="ghost" onClick={removeKey} disabled={busy !== null} data-testid="score-feed-remove-key">
                  Remove
                </Button>
              )}
              <Button size="sm" variant={status.key ? 'outline' : 'default'} className="gap-1.5" onClick={makeKey} disabled={busy !== null} data-testid="score-feed-make-key">
                <KeyRound className="h-4 w-4" />
                {status.key ? 'Create a new key' : 'Create API key'}
              </Button>
            </div>
          </div>
          {newKey && (
            <div className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3" data-testid="score-feed-new-key">
              <p className="text-sm font-medium">Copy this key now. It is shown only this once.</p>
              <div className="flex flex-wrap gap-2">
                <Input readOnly value={newKey} aria-label="New API key" autoComplete="off" spellCheck={false} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 basis-52 font-mono text-xs" />
                <Button size="sm" className="gap-1.5" onClick={copyKey} data-testid="score-feed-copy-key">
                  <Copy className="h-4 w-4" />
                  Copy
                </Button>
                <Button size="sm" variant="outline" onClick={() => setNewKey(null)} data-testid="score-feed-key-done">
                  Done
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Give it to the other app’s developer in person or through a password manager, not by chat or email. If it is lost or seen by anyone else, create a new one.
              </p>
            </div>
          )}
        </div>
      )}

      {status && (
        <form className="space-y-2 border-t border-border/50 pt-4" onSubmit={saveAddress}>
          <label className="text-sm font-medium" htmlFor="score-feed-address">
            2. The other app’s address
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="score-feed-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="https://your-app.example.com/api/crm-scores"
              autoComplete="off"
              spellCheck={false}
              inputMode="url"
              className="min-w-0 flex-1 basis-52"
              data-testid="score-feed-address"
            />
            <Button size="sm" variant="outline" type="submit" disabled={busy !== null || address.trim() === (status.url ?? '')} data-testid="score-feed-save-address">
              {busy === 'address' ? 'Saving…' : 'Save'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Where that app takes the scores; its developer gives it. Clear it and save to stop sending.</p>
        </form>
      )}
    </GlassCard>
  )
}
