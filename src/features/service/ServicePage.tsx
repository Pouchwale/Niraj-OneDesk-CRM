/**
 * Service: the dispatch mails coordinators send customers (it was the SERVICE
 * sheet), kept in the CRM since 5 Nov 2026. A coordinator adds and sees their
 * own; the team leader and the administrator see everyone's and the Scores:
 * mails, mail ratio, sum of points and final score per coordinator for the
 * period, against a Total Customers they type in (src/lib/service-records.ts).
 * Since 16 Nov 2026 Total Customers is not typed, for any month: it is each
 * coordinator's different customers in the OTIF file with a PO closed that
 * month, counted on the server (shared/service-otif.ts).
 * Since 30 Nov 2026 POs closed from 1 Nov 2026 are scored one by one
 * (ServicePoScores.tsx), and the period can be a Saturday-to-Friday week.
 * Since 7 Nov 2026 the final score is written in minus scoring, as its gap
 * from 100 (src/lib/minus-score.ts); each record's 10 or 0 is named points,
 * as the formula adds them up.
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BellRing, CalendarRange, ChevronLeft, ChevronRight, Clock, Download, Gauge, List, Mail, Plus, Search, Truck, Users } from 'lucide-react'
import { toast } from 'sonner'

import { GlassCard } from '@/components/shared/GlassCard'
import { KpiCard } from '@/components/shared/KpiCard'
import { PageHeader } from '@/components/shared/PageHeader'
import { MoreRowsFooter, useProgressiveRows } from '@/components/shared/progressive-rows'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getAssignableOwners, getCoordinatorDisplayName, useAuth } from '@/features/auth/AuthContext'
import { DATE_PRESETS, presetRange, type DatePreset } from '@/features/quotations/QuotationFilters'
import { demoCompanyStore, subscribeToDemoStore } from '@/lib/demo-companies'
import { minusFixed, minusScore } from '@/lib/minus-score'
import { addDays, periodLabel as weekLabel, weekOf } from '@/lib/score-history'
import { servicePoOutcomes } from '@/lib/service-po-score'
import {
  customersFor,
  customersFromOtif,
  DISPATCH_STATUSES,
  inServicePeriod,
  monthsInPeriod,
  poRuleStart,
  previousMonth,
  serviceDateDiff,
  servicePeriodScores,
  serviceRowScore,
  serviceTeamScores,
  SERVICE_SCORE_CAP,
} from '@/lib/service-records'
import { whenSaved } from '@/lib/shared-data'
import type { DispatchStatus, ServiceRecord } from '@/lib/types'
import { cn, formatDate, todayISO } from '@/lib/utils'
import { ServiceRecordDialog } from './ServiceRecordDialog'
import { PO_RESULT_LABEL, ServicePoScores } from './ServicePoScores'
import { CustomerUpdates, useCustomerUpdates } from './CustomerUpdates'
import { seesCustomerUpdates } from '../../../shared/open-jobs'
import { getServiceOtif } from './service-otif-api'
import type { ServiceOtifResponse } from '../../../shared/service-otif'

const COLUMN_COUNT = 10

/** The period choices: the shared ones, with a Saturday-to-Friday week (the company week) after All time. */
type ServicePreset = DatePreset | 'week'
const SERVICE_PRESETS: { id: ServicePreset; label: string }[] = [
  ...DATE_PRESETS.slice(0, 1),
  { id: 'week', label: 'Week (Sat–Fri)' },
  ...DATE_PRESETS.slice(1),
]

const STATUS_STYLE: Record<DispatchStatus, string> = {
  Early: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-400',
  'On Time': 'bg-blue-500/10 text-blue-700 border-blue-500/30 dark:text-blue-400',
  Delay: 'bg-rose-500/10 text-rose-700 border-rose-500/30 dark:text-rose-400',
}

const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(2)}%`)
/** The colour of a final score, judged on the score as kept out of 100 (the same colours as before minus scoring). */
const finalClass = (v: number | null) =>
  v === null ? 'text-muted-foreground' : v >= 90 ? 'text-emerald-600 dark:text-emerald-400' : v >= 70 ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`

/** One month's Total Customers, typed by the team leader or administrator; saved when the box loses focus. */
function CustomersInput({
  coordinatorId,
  month,
  value,
  hint,
  userId,
}: {
  coordinatorId: string
  month: string
  value: number | null
  /** Last month's number, shown greyed as a reminder. */
  hint: number | null
  userId: string
}) {
  const [text, setText] = useState(value === null ? '' : String(value))
  useEffect(() => setText(value === null ? '' : String(value)), [value])
  const save = async () => {
    const trimmed = text.trim()
    const next = trimmed === '' ? null : Number(trimmed)
    if (next !== null && (!Number.isFinite(next) || next < 0)) {
      toast.error('Enter a number of customers.')
      setText(value === null ? '' : String(value))
      return
    }
    if (next === value) return
    try {
      demoCompanyStore.setServiceCustomers(coordinatorId, month, next, userId, new Date().toISOString())
      await whenSaved()
    } catch (err) {
      toast.error('Not saved.', { description: err instanceof Error ? err.message : 'Try again.' })
    }
  }
  return (
    <Input
      aria-label={`Total customers for ${getCoordinatorDisplayName(coordinatorId)} in ${monthLabel(month)}`}
      inputMode="numeric"
      className="ml-auto h-8 w-20 text-right tabular-nums"
      placeholder={hint === null ? '—' : String(hint)}
      title={hint === null ? undefined : `Last month: ${hint}`}
      value={text}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

export function ServicePage() {
  const { user, canManageTeam } = useAuth()
  const all = useSyncExternalStore(subscribeToDemoStore, () => demoCompanyStore.serviceRecords)
  const targets = useSyncExternalStore(subscribeToDemoStore, () => demoCompanyStore.serviceTargets)
  const today = todayISO()
  const [preset, setPreset] = useState<ServicePreset>('this_month')
  const thisWeek = weekOf(today)
  const [week, setWeek] = useState(thisWeek)
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [search, setSearch] = useState('')
  const [person, setPerson] = useState('all')
  const [status, setStatus] = useState<DispatchStatus | 'all'>('all')
  // ?view=updates opens Customer updates (Robi's pop-up links there).
  const [params, setParams] = useSearchParams()
  const [view, setViewState] = useState<'records' | 'scores' | 'updates'>(() => (params.get('view') === 'updates' ? 'updates' : 'records'))
  const setView = (v: 'records' | 'scores' | 'updates') => {
    setViewState(v)
    if (params.get('view')) setParams({}, { replace: true })
  }
  useEffect(() => {
    if (params.get('view') === 'updates') setViewState('updates')
  }, [params])
  const [editing, setEditing] = useState<ServiceRecord | 'new' | null>(null)
  // Total Customers from the OTIF file (November 2026 on), read each time the scores are opened.
  const [otif, setOtif] = useState<{ loading: boolean; data: ServiceOtifResponse | null; error: string | null }>({ loading: false, data: null, error: null })
  const showScores = canManageTeam && view === 'scores'
  useEffect(() => {
    if (!showScores) return
    let live = true
    setOtif((o) => ({ ...o, loading: true }))
    getServiceOtif()
      .then((data) => live && setOtif({ loading: false, data, error: null }))
      .catch((err) => live && setOtif({ loading: false, data: null, error: err instanceof Error ? err.message : 'Could not read the OTIF counts.' }))
    return () => {
      live = false
    }
  }, [showScores])

  const coordinators = useMemo(() => getAssignableOwners().filter((p) => p.role === 'coordinator'), [])
  const range =
    preset === 'custom'
      ? { from: customFrom || null, to: customTo || null }
      : preset === 'week'
        ? { from: week, to: addDays(week, 6) }
        : presetRange(preset, today)
  const periodLabel =
    range.from || range.to ? `${range.from ? formatDate(range.from) : 'Start'} – ${range.to ? formatDate(range.to) : 'today'}` : 'All dates'
  const nameOf = (r: ServiceRecord) => (r.coordinator_id ? getCoordinatorDisplayName(r.coordinator_id) : r.coordinator_name ?? 'Unassigned')

  const inPeriod = useMemo(
    () => all.filter((r) => inServicePeriod(r, range.from, range.to) && (person === 'all' || r.coordinator_id === person)),
    [all, range.from, range.to, person]
  )
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return inPeriod
      .filter((r) => status === 'all' || r.dispatch_status === status)
      .filter(
        (r) =>
          !needle ||
          [r.customer_name, r.sales_order_no, r.po_no, r.fg_code, r.remark, nameOf(r)].filter(Boolean).some((v) => String(v).toLowerCase().includes(needle))
      )
      .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inPeriod, search, status])
  const progressive = useProgressiveRows(rows, { resetKey: `${range.from}|${range.to}|${person}|${status}|${search}` })

  const scores = useMemo(
    () => servicePeriodScores(all, targets, coordinators.map((c) => c.id), range.from, range.to, otif.data?.counts ?? null, otif.data?.pos ?? null),
    [all, targets, coordinators, range.from, range.to, otif.data]
  )
  // The days scored PO by PO (from 1 Nov 2026); null when the period ends before them.
  const poFrom = poRuleStart(range.from, range.to)
  const outcomes = useMemo(
    () => (poFrom && otif.data?.pos ? servicePoOutcomes(all, otif.data.pos, poFrom, range.to) : []),
    [all, otif.data, poFrom, range.to]
  )
  // Part of the period is before them, scored with the older points formula.
  const hasOlderDays = poFrom !== null && all.some((r) => r.date < poFrom && inServicePeriod(r, range.from, range.to))
  // Pouchwale and GP3: their people with Service switched on (Admin Panel).
  const moduleAccess = useSyncExternalStore(subscribeToDemoStore, () => demoCompanyStore.moduleAccess)
  const teamScores = useMemo(
    () => serviceTeamScores(scores, coordinators, (id) => demoCompanyStore.isModuleOff(id, 'service')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scores, coordinators, moduleAccess]
  )
  // One month in view, before November 2026: its Total Customers can be typed. Longer: the months are added up.
  // From November 2026 the number comes from the OTIF file and is not typed.
  const months = useMemo(() => monthsInPeriod(range.from, range.to, all), [range.from, range.to, all])
  const otifMonths = months.filter(customersFromOtif)
  const editableMonth = months.length === 1 && !customersFromOtif(months[0]) ? months[0] : null
  // Relation Managers in the OTIF file that are no CRM coordinator, for the months in view.
  const notCounted = useMemo(() => {
    const out = new Map<string, number>()
    for (const m of otifMonths) for (const [name, n] of Object.entries(otif.data?.unmatched?.[m] ?? {})) out.set(name, (out.get(name) ?? 0) + n)
    return [...out.entries()].sort((a, b) => b[1] - a[1])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otif.data, otifMonths.join(',')])
  const otifProblem = otif.error ?? otif.data?.error ?? (otif.data && !otif.data.configured ? 'The OTIF file is not set up on the server.' : null)
  const count = (s: DispatchStatus) => inPeriod.filter((r) => r.dispatch_status === s).length
  // Customer updates: the administrator only while it is verified (shared/open-jobs.ts).
  const updatesOn = seesCustomerUpdates(user?.role)
  const { updates } = useCustomerUpdates(person)
  const tellNow = updates.filter((u) => u.due && !u.told).length
  const noInfo = inPeriod.filter((r) => !r.information_date).length

  const download = async () => {
    const { downloadWorkbook } = await import('@/features/snapshots/download')
    downloadWorkbook(`Service ${today}.xlsx`, [
      {
        name: 'Service',
        rows: [
          ['Date', 'Coordinator Name', 'PO No.', 'FG Code', 'Sales Order No', 'Customer Name', 'Dispatch Status', 'Information Date', 'Original SO Dispatch Date', 'Date Diff', 'Final Dispatch Date', 'Remark', 'Points'],
          ...[...rows].reverse().map((r) => [
            r.date, nameOf(r), r.po_no ?? '', r.fg_code ?? '', r.sales_order_no ?? '', r.customer_name, r.dispatch_status ?? '',
            r.information_date ?? '', r.original_dispatch_date ?? '', serviceDateDiff(r) ?? '', r.final_dispatch_date ?? '', r.remark ?? '', serviceRowScore(r),
          ]),
        ],
      },
      ...(canManageTeam && poFrom
        ? [
            {
              name: 'Scores',
              rows: [
                ['Coordinator Name', 'POs Closed', 'Early', 'On Time', 'Delay', 'Emailed in Time', 'Too Late', 'Not Emailed', 'Left Out', 'Final Score'],
                ...scores.map((s) => [
                  getCoordinatorDisplayName(s.coordinatorId),
                  ...(s.pos ? [s.pos.closed, s.pos.early, s.pos.onTime, s.pos.delay, s.pos.inTime, s.pos.late, s.pos.noMail, s.pos.leftOut] : ['', '', '', '', '', '', '', '']),
                  s.finalScore === null ? '' : minusScore(Math.round(s.finalScore * 100) / 100, 2),
                ]),
                [],
                ['Team', 'POs Counted', 'Emailed in Time', 'People scored', 'Final Score (average of its people)'],
                ...teamScores.map((t) => [
                  t.team, t.customers, Math.round(t.sumOfScore / 10), `${t.scored} of ${t.memberIds.length}`,
                  t.finalScore === null ? '' : minusScore(Math.round(t.finalScore * 100) / 100, 2),
                ]),
              ],
            },
            {
              name: 'POs',
              rows: [
                ['Coordinator Name', 'PO No.', 'Customer Name', 'PO Due Date', 'PO Closed Date', 'Status', 'PO RFD Date', 'First Email', 'Result'],
                ...outcomes.map((o) => [
                  getCoordinatorDisplayName(o.coordinatorId), o.poNo, o.customer ?? '', o.due ?? '', o.closed, o.status ?? '', o.rfd ?? '', o.emailedOn ?? '', PO_RESULT_LABEL[o.result],
                ]),
              ],
            },
          ]
        : canManageTeam
        ? [{
            name: 'Scores',
            rows: [
              ['Coordinator Name', 'Total POs', 'No. of Mails', 'PO Mail Ratio', 'Sum of Points', 'Final Score'],
              ...scores.map((s) => [
                getCoordinatorDisplayName(s.coordinatorId), s.totalCustomers ?? '', s.mails,
                s.mailRatio === null ? '' : Math.round(s.mailRatio * 10000) / 100, s.sumOfScore,
                // Minus scoring: the gap from 100, rounded to two decimals as before (85 → -15).
                s.finalScore === null ? '' : minusScore(Math.round(s.finalScore * 100) / 100, 2),
              ]),
              [],
              ['Team', 'Total POs', 'No. of Mails', 'People scored', 'Sum of Points', 'Final Score (average of its people)'],
              ...teamScores.map((t) => [
                t.team, t.customers, t.mails, `${t.scored} of ${t.memberIds.length}`, t.sumOfScore,
                t.finalScore === null ? '' : minusScore(Math.round(t.finalScore * 100) / 100, 2),
              ]),
            ],
          }]
        : []),
    ])
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Service" subtitle={canManageTeam ? 'Dispatch mails sent to customers by the team' : 'Dispatch mails you have sent to customers'}>
        <Button variant="outline" onClick={download} disabled={rows.length === 0}>
          <Download className="mr-2 h-4 w-4" /> Excel
        </Button>
        <Button onClick={() => setEditing('new')} data-testid="service-new">
          <Plus className="mr-2 h-4 w-4" /> Add record
        </Button>
      </PageHeader>

      <GlassCard className="flex flex-wrap items-end gap-3 p-4">
        <div className="space-y-1">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CalendarRange className="h-3.5 w-3.5" /> Period (by date)
          </p>
          <Select value={preset} onValueChange={(v) => setPreset(v as ServicePreset)}>
            <SelectTrigger className="h-9 w-[170px]" aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SERVICE_PRESETS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {preset === 'week' && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Week (Saturday to Friday)</p>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="outline" className="h-9 w-9" onClick={() => setWeek(addDays(week, -7))} aria-label="Earlier week">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="min-w-[150px] text-center text-sm font-medium" data-testid="service-week">
                {weekLabel('week', week)}
              </span>
              <Button size="icon" variant="outline" className="h-9 w-9" disabled={week >= thisWeek} onClick={() => setWeek(addDays(week, 7))} aria-label="Later week">
                <ChevronRight className="h-4 w-4" />
              </Button>
              {week !== thisWeek && (
                <Button size="sm" variant="ghost" className="h-9" onClick={() => setWeek(thisWeek)}>
                  This week
                </Button>
              )}
            </div>
          </div>
        )}
        {preset === 'custom' && (
          <>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">From</p>
              <Input type="date" aria-label="From" className="h-9 w-[150px]" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">To</p>
              <Input type="date" aria-label="To" className="h-9 w-[150px]" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
          </>
        )}
        {canManageTeam && (
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Users className="h-3.5 w-3.5" /> Coordinator
            </p>
            <Select value={person} onValueChange={setPerson}>
              <SelectTrigger className="h-9 w-[190px]" aria-label="Coordinator">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everyone</SelectItem>
                {coordinators.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.full_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <p className="ml-auto text-xs text-muted-foreground">{periodLabel}</p>
      </GlassCard>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <KpiCard title="Mails" value={inPeriod.length.toLocaleString('en-IN')} icon={Mail} color="blue" hint={periodLabel} />
        <KpiCard title="Early" value={count('Early')} icon={Truck} color="emerald" hint="As typed on the emails" />
        <KpiCard title="On time" value={count('On Time')} icon={Clock} color="indigo" hint="As typed on the emails" />
        <KpiCard title="Delay" value={count('Delay')} icon={Clock} color="rose" hint="As typed on the emails" />
        <KpiCard title="No information date" value={noInfo} icon={Gauge} color="amber" hint="These don’t count as emails" />
      </div>

      <div role="tablist" aria-label="View" className="inline-flex rounded-lg border border-border/60 bg-muted/40 p-0.5">
        {([
          { id: 'records', label: 'Records', icon: List },
          ...(updatesOn ? [{ id: 'updates', label: 'Customer updates', icon: BellRing }] : []),
          ...(canManageTeam ? [{ id: 'scores', label: 'Scores', icon: Gauge }] : []),
        ] as { id: 'records' | 'scores' | 'updates'; label: string; icon: typeof List }[]).map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            onClick={() => setView(v.id)}
            data-testid={`service-view-${v.id}`}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              view === v.id ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <v.icon className="h-4 w-4" />
            {v.label}
            {v.id === 'updates' && tellNow > 0 && (
              <span className="rounded-full bg-rose-500 px-1.5 text-xs font-medium tabular-nums text-white">{tellNow}</span>
            )}
          </button>
        ))}
      </div>

      {view === 'updates' && updatesOn ? (
        <CustomerUpdates person={person} />
      ) : canManageTeam && view === 'scores' ? (
        <GlassCard className="space-y-3 p-4 sm:p-6">
          <div>
            <h3 className="text-base font-medium">Service scores</h3>
            <p className="text-xs text-muted-foreground">
              {periodLabel} ·{' '}
              {poFrom
                ? `POs the OTIF file shows closed from ${formatDate(poFrom)}${range.to ? ` to ${formatDate(range.to)}` : ''} (Relation Manager), matched to the emails by PO no. Click a name to see its POs`
                : editableMonth
                ? `type each coordinator's Total Customers for ${monthLabel(editableMonth)} (last month's number shows greyed)`
                : otifMonths.length === months.length && months.length > 0
                  ? `Total POs = each coordinator's POs in the OTIF file closed in ${months.length === 1 ? monthLabel(months[0]) : 'each month'} (Relation Manager)${months.length > 1 ? ', added up' : ''}`
                  : otifMonths.length > 0
                    ? `Total Customers is the months' numbers added up: typed before Nov 2026, from the OTIF file from Nov 2026`
                    : `Total Customers is the months' numbers added up (${months.length} months); choose a single month to type them`}
            </p>
            {otifMonths.length > 0 && (
              <p className={cn('mt-1 text-xs', otifProblem ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')} data-testid="service-otif-status">
                {otif.loading && !otif.data
                  ? 'Reading the OTIF file…'
                  : otifProblem
                    ? `OTIF file not read, so these months show —: ${otifProblem}`
                    : `OTIF file as saved ${otif.data?.fileModifiedAt ? new Date(otif.data.fileModifiedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}${
                        notCounted.length ? ` · not counted (no CRM coordinator by that name): ${notCounted.map(([n, c]) => `${n} ${c}`).join(', ')}` : ''
                      }`}
              </p>
            )}
          </div>
          <div className="grid gap-3 md:grid-cols-2" data-testid="service-team-scores">
            {teamScores.map((t) => (
              <div key={t.team} className="min-w-0 rounded-lg border border-border/50 bg-background/40 px-4 py-3" data-testid={`service-team-${t.team}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{t.team}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.memberIds.length ? t.memberIds.map((id) => getCoordinatorDisplayName(id)).join(', ') : 'Nobody with Service on'}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn('text-2xl font-semibold tabular-nums', finalClass(t.finalScore))}>{minusFixed(t.finalScore, 2)}</p>
                    <p className="text-xs text-muted-foreground">Team score</p>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-4 gap-2 border-t border-border/50 pt-2">
                  {([
                    [poFrom ? 'POs counted' : 'POs', t.customers.toLocaleString('en-IN')],
                    ['Mails', t.mails.toLocaleString('en-IN')],
                    poFrom ? ['In time', Math.round(t.sumOfScore / 10).toLocaleString('en-IN')] : ['Points', t.sumOfScore.toLocaleString('en-IN')],
                    ['People scored', `${t.scored} of ${t.memberIds.length}`],
                  ] as const).map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <p className="truncate text-xs text-muted-foreground">{label}</p>
                      <p className="font-medium tabular-nums">{value}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {poFrom ? (
            <>
              <ServicePoScores
                scores={scores}
                outcomes={outcomes}
                finalClass={finalClass}
                onRecords={(id) => {
                  setPerson(id)
                  setView('records')
                }}
              />
              <p className="text-xs text-muted-foreground" data-testid="service-po-rule">
                Final score = POs emailed in time ÷ POs counted, as the gap from 100 (0 is full marks). Status compares the PO Closed Date with the PO
                Due Date: before is Early, the same day is On Time, after is Delay. Early and On Time need an email on or before the PO Closed Date.
                Delay needs an email before the PO RFD Date from the inventory app; with no RFD date saved, the PO is left out. The email can be from
                an earlier week; the PO’s Closed Date decides its week. A coordinator with no POs to count shows —.
                {hasOlderDays && ` The final score, and the team’s POs counted and In time, also include the days before ${formatDate(poFrom)}, by the older points formula; the other figures start on ${formatDate(poFrom)}.`}{' '}
                Team score = the average of the final scores of its people with Service switched on; anyone showing — is left out of that average.
              </p>
            </>
          ) : (
            <>
          <div className="overflow-x-auto rounded-md border border-border/50">
            <table className="w-full text-sm" data-testid="service-scores">
              <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Coordinator</th>
                  <th className="px-3 py-2.5 text-right font-medium">Total POs</th>
                  <th className="px-3 py-2.5 text-right font-medium">No. of mails</th>
                  <th className="px-3 py-2.5 text-right font-medium">PO mail ratio</th>
                  <th className="px-3 py-2.5 text-right font-medium">Sum of points</th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Minus scoring: the gap from 100, so 0 is full marks">
                    Final score
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {scores.map((s) => (
                  <tr
                    key={s.coordinatorId}
                    className={cn('cursor-pointer hover:bg-muted/30', s.mails === 0 && s.totalCustomers === null && 'text-muted-foreground')}
                    title="Show this person's records"
                    onClick={() => {
                      setPerson(s.coordinatorId)
                      setView('records')
                    }}
                  >
                    <td className="whitespace-nowrap px-4 py-2 font-medium">{getCoordinatorDisplayName(s.coordinatorId)}</td>
                    <td className="px-3 py-2 text-right">
                      {editableMonth ? (
                        <CustomersInput
                          coordinatorId={s.coordinatorId}
                          month={editableMonth}
                          value={customersFor(targets, s.coordinatorId, editableMonth)}
                          hint={customersFor(targets, s.coordinatorId, previousMonth(editableMonth))}
                          userId={user?.id ?? ''}
                        />
                      ) : (
                        <span
                          className="tabular-nums"
                          title={
                            s.missingMonths.length
                              ? `No number for ${s.missingMonths.map(monthLabel).join(', ')}`
                              : otifMonths.length
                                ? 'From the OTIF file: POs closed in the month'
                                : undefined
                          }
                          data-testid="service-total-customers"
                        >
                          {s.totalCustomers ?? '—'}
                          {s.missingMonths.length > 0 && s.totalCustomers !== null && (
                            <span className="ml-1 text-xs text-amber-600">({s.missingMonths.length} missing)</span>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.mails.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pct(s.mailRatio)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.sumOfScore.toLocaleString('en-IN')}</td>
                    <td className={cn('px-3 py-2 text-right font-semibold tabular-nums', finalClass(s.finalScore))}>
                      {minusFixed(s.finalScore, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Each record earns 10 points when it has an Information Date, otherwise 0. PO mail ratio = mails ÷ total POs. Final score =
            (sum of points ÷ total POs) × 10, at most {SERVICE_SCORE_CAP}, in minus scoring: the gap from 100, so 0 is full marks and 85 shows
            as -15. Total POs comes from the OTIF file: the coordinator's POs (as Relation Manager) closed in the month, each PO once, added up
            over the months of the period. A coordinator with no POs for the period shows —.
            Team score = the average of the final scores of its people with Service switched on; anyone showing — is left out of that average.
          </p>
            </>
          )}
        </GlassCard>
      ) : (
        <GlassCard className="space-y-4 p-4 sm:p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-sm">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Customer, SO / PO no, FG code, remark" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['all', ...DISPATCH_STATUSES] as const).map((s) => (
                <Button key={s} size="sm" variant={status === s ? 'default' : 'outline'} className="h-8 px-3 text-xs" onClick={() => setStatus(s)}>
                  {s === 'all' ? 'All' : s}
                </Button>
              ))}
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="p-10 text-center text-sm text-muted-foreground">
              {all.length === 0 ? 'No service records yet. Use "Add record" to add the first.' : 'No service records match these filters.'}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border/50">
              <table className="w-full text-sm" data-testid="service-table">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Date</th>
                    {canManageTeam && <th className="px-3 py-3 font-medium">Coordinator</th>}
                    <th className="px-3 py-3 font-medium">Customer</th>
                    <th className="px-3 py-3 font-medium">SO / PO / FG</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3 font-medium">Information</th>
                    <th className="px-3 py-3 font-medium">Original SO dispatch</th>
                    <th className="px-3 py-3 text-right font-medium">Date diff</th>
                    <th className="px-3 py-3 font-medium">Final dispatch</th>
                    <th className="px-3 py-3 text-right font-medium" title="10 points with an Information Date, else 0; they add up to the final score (Scores)">
                      Points
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {progressive.visible.map((r) => {
                    const diff = serviceDateDiff(r)
                    const refs = [r.sales_order_no && `SO ${r.sales_order_no}`, r.po_no && `PO ${r.po_no}`, r.fg_code && `FG ${r.fg_code}`].filter(Boolean)
                    return (
                      <tr key={r.id} className="cursor-pointer align-top hover:bg-muted/30" onClick={() => setEditing(r)} data-testid="service-row">
                        <td className="whitespace-nowrap px-4 py-2.5">{formatDate(r.date)}</td>
                        {canManageTeam && <td className={cn('whitespace-nowrap px-3 py-2.5', !r.coordinator_id && 'text-amber-600')}>{nameOf(r)}</td>}
                        <td className="min-w-[180px] px-3 py-2.5">
                          <div className="font-medium">{r.customer_name}</div>
                          {r.remark && (
                            <div className="max-w-[260px] truncate text-xs text-muted-foreground" title={r.remark}>
                              {r.remark}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs">{refs.length ? refs.join(' · ') : '—'}</td>
                        <td className="px-3 py-2.5">
                          {r.dispatch_status ? (
                            <Badge variant="outline" className={STATUS_STYLE[r.dispatch_status]}>
                              {r.dispatch_status}
                            </Badge>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">{r.information_date ? formatDate(r.information_date) : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">{r.original_dispatch_date ? formatDate(r.original_dispatch_date) : '—'}</td>
                        <td className={cn('px-3 py-2.5 text-right tabular-nums', diff !== null && diff < 0 && 'text-rose-600')}>{diff ?? '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">{r.final_dispatch_date ? formatDate(r.final_dispatch_date) : '—'}</td>
                        <td className={cn('px-3 py-2.5 text-right font-semibold tabular-nums', serviceRowScore(r) === 0 && 'font-normal text-muted-foreground')}>
                          {serviceRowScore(r)}
                        </td>
                      </tr>
                    )
                  })}
                  <MoreRowsFooter state={progressive} colSpan={canManageTeam ? COLUMN_COUNT : COLUMN_COUNT - 1} />
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      )}

      {editing && (
        <ServiceRecordDialog
          record={editing === 'new' ? null : editing}
          canManageTeam={canManageTeam}
          currentUserId={user?.id ?? ''}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            toast.success(msg)
            setEditing(null)
          }}
        />
      )}
    </div>
  )
}
