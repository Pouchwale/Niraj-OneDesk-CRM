/**
 * Service > Scores for POs closed from 1 Nov 2026 (30 Nov 2026): each
 * coordinator's closed POs and how many had their customer emailed in time
 * (src/lib/service-po-score.ts). A click on a coordinator lists their POs, so
 * every figure can be checked.
 */

import { Fragment, useState } from 'react'
import { ChevronDown, ChevronRight, List } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getCoordinatorDisplayName } from '@/features/auth/AuthContext'
import { minusFixed } from '@/lib/minus-score'
import type { ServicePoOutcome, ServicePoResult } from '@/lib/service-po-score'
import type { ServiceScore } from '@/lib/service-records'
import { cn, formatDate } from '@/lib/utils'

export const PO_RESULT_LABEL: Record<ServicePoResult, string> = {
  in_time: 'In time',
  late: 'Too late',
  no_mail: 'Not emailed',
  left_out: 'Left out',
}

const RESULT_STYLE: Record<ServicePoResult, string> = {
  in_time: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-400',
  late: 'bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-400',
  no_mail: 'bg-rose-500/10 text-rose-700 border-rose-500/30 dark:text-rose-400',
  left_out: 'bg-muted text-muted-foreground border-border',
}

const RESULTS: ServicePoResult[] = ['no_mail', 'late', 'left_out', 'in_time']
const NUM = 'px-3 py-2 text-right tabular-nums'
const HEAD = 'px-3 py-2.5 text-right font-medium'
const day = (d: string | null) => (d ? formatDate(d) : '—')

/** The day the email had to be sent by, in words. */
function deadline(o: ServicePoOutcome): string {
  if (!o.status) return 'No due date'
  if (o.status === 'Delay') return o.rfd ? `Before ${formatDate(o.rfd)}` : 'No RFD date'
  return `By ${formatDate(o.closed)}`
}

function PoList({ outcomes, onRecords }: { outcomes: ServicePoOutcome[]; onRecords: () => void }) {
  const [only, setOnly] = useState<ServicePoResult | 'all'>('all')
  const shown = outcomes
    .filter((o) => only === 'all' || o.result === only)
    .sort((a, b) => RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result) || b.closed.localeCompare(a.closed) || a.poNo.localeCompare(b.poNo))
  return (
    <div className="space-y-3 p-3 sm:p-4" data-testid="service-po-list">
      <div className="flex flex-wrap items-center gap-2">
        {(['all', ...RESULTS] as const).map((r) => (
          <Button key={r} size="sm" variant={only === r ? 'default' : 'outline'} className="h-8 px-3 text-xs" onClick={() => setOnly(r)}>
            {r === 'all' ? 'All' : PO_RESULT_LABEL[r]} {r === 'all' ? outcomes.length : outcomes.filter((o) => o.result === r).length}
          </Button>
        ))}
        <Button size="sm" variant="ghost" className="ml-auto h-8 text-xs" onClick={onRecords}>
          <List className="mr-1.5 h-3.5 w-3.5" /> Their emails
        </Button>
      </div>
      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">No POs here.</p>
      ) : (
        <div className="max-h-96 overflow-auto rounded-md border border-border/50 bg-background">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
              <tr>
                {['PO No.', 'Customer', 'Due', 'Closed', 'Status', 'RFD date', 'Email needed', 'First email', 'Result'].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {shown.map((o) => (
                <tr key={o.poNo} data-testid="service-po-row">
                  <td className="whitespace-nowrap px-3 py-1.5 font-medium">{o.poNo}</td>
                  <td className="min-w-[180px] px-3 py-1.5">{o.customer ?? '—'}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{day(o.due)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{day(o.closed)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{o.status ?? '—'}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{day(o.rfd)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{deadline(o)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{day(o.emailedOn)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    <Badge variant="outline" className={RESULT_STYLE[o.result]}>
                      {PO_RESULT_LABEL[o.result]}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

interface Props {
  scores: readonly ServiceScore[]
  outcomes: readonly ServicePoOutcome[]
  finalClass: (score: number | null) => string
  onRecords: (coordinatorId: string) => void
}

export function ServicePoScores({ scores, outcomes, finalClass, onRecords }: Props) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="overflow-x-auto rounded-md border border-border/50">
      <table className="w-full text-sm" data-testid="service-scores">
        <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
          <tr>
            <th className="px-4 py-2.5 text-left font-medium">Coordinator</th>
            <th className={HEAD}>POs closed</th>
            <th className={HEAD}>Early</th>
            <th className={HEAD}>On time</th>
            <th className={HEAD}>Delay</th>
            <th className={HEAD}>Emailed in time</th>
            <th className={HEAD}>Too late</th>
            <th className={HEAD}>Not emailed</th>
            <th className={HEAD} title="A Delay with no RFD date saved: not counted for or against">
              Left out
            </th>
            <th className={HEAD} title="Minus scoring: the gap from 100, so 0 is full marks">
              Final score
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {scores.map((s) => {
            const isOpen = open === s.coordinatorId
            const p = s.pos
            const toggle = () => setOpen(isOpen ? null : s.coordinatorId)
            const numbers = p ? [p.closed, p.early, p.onTime, p.delay, p.inTime, p.late, p.noMail, p.leftOut] : Array.from({ length: 8 }, () => null)
            return (
              <Fragment key={s.coordinatorId}>
                <tr className={cn('cursor-pointer hover:bg-muted/30', !p?.closed && 'text-muted-foreground')} onClick={toggle}>
                  <td className="whitespace-nowrap px-4 py-2 font-medium">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-expanded={isOpen}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggle()
                      }}
                    >
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      {getCoordinatorDisplayName(s.coordinatorId)}
                    </button>
                  </td>
                  {numbers.map((n, i) => (
                    <td key={i} className={NUM}>
                      {n ?? '—'}
                    </td>
                  ))}
                  <td className={cn(NUM, 'font-semibold', finalClass(s.finalScore))}>{minusFixed(s.finalScore, 2)}</td>
                </tr>
                {isOpen && (
                  <tr>
                    <td colSpan={10} className="bg-muted/20 p-0">
                      <PoList outcomes={outcomes.filter((o) => o.coordinatorId === s.coordinatorId)} onRecords={() => onRecords(s.coordinatorId)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
