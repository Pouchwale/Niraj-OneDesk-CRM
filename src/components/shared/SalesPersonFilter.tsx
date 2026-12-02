/**
 * Filter a list by sales person: tick one or several names (30 Nov 2026).
 * The list stays open while names are ticked, and each carries its rows.
 */

import { useState } from 'react'
import { ChevronDown, Search, UserRound } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SALES_NONE_KEY, type SalesPersonOption } from '@/lib/sales-person'
import { cn, formatCurrency } from '@/lib/utils'

interface SalesPersonFilterProps {
  /** The chosen people's keys; none means everybody. */
  value: string[]
  onChange: (next: string[]) => void
  options: SalesPersonOption[]
  /** "invoice" / "account": what one row is, for the counts. */
  rowNoun: string
  /** Said under the names, where they come from somewhere else. */
  note?: string
  className?: string
}

export function SalesPersonFilter({ value, onChange, options, rowNoun, note, className }: SalesPersonFilterProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  // A chosen person the other filters leave with no rows stays listed, so they can be unticked.
  const missing = value
    .filter((key) => !options.some((o) => o.key === key))
    .map((key) => ({ key, name: key === SALES_NONE_KEY ? 'No sales person' : key.replace(/^name:/, ''), rows: 0, amount: 0 }))
  const all = [...options, ...missing]
  const q = query.trim().toLowerCase()
  const listed = q ? all.filter((o) => o.name.toLowerCase().includes(q)) : all

  const label =
    value.length === 0
      ? 'All sales persons'
      : value.length === 1
        ? (all.find((o) => o.key === value[0])?.name ?? '1 sales person')
        : `${value.length} sales persons`
  const toggle = (key: string) => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key])

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className={cn('w-full justify-between font-normal sm:w-[210px]', value.length > 0 && 'border-primary', className)}
          aria-label={`Sales person: ${label}`}
          title={value.map((key) => all.find((o) => o.key === key)?.name).join(', ') || undefined}
          data-testid="sales-filter"
        >
          <span className="flex min-w-0 items-center">
            <UserRound className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{label}</span>
          </span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[320px] space-y-3 bg-popover p-3" data-testid="sales-filter-list">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sales person..."
            aria-label="Search sales person"
            className="h-9 pl-9"
          />
        </div>
        <div role="group" aria-label="Filter by sales person" className="max-h-64 overflow-y-auto">
          {listed.map((o) => (
            <label
              key={o.key}
              title={`${o.rows.toLocaleString('en-IN')} ${o.rows === 1 ? rowNoun : `${rowNoun}s`} · ${formatCurrency(o.amount)}`}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
            >
              <input
                type="checkbox"
                checked={value.includes(o.key)}
                onChange={() => toggle(o.key)}
                className="h-4 w-4 shrink-0 accent-primary"
              />
              <span className={cn('min-w-0 flex-1 truncate', o.key === SALES_NONE_KEY && 'text-muted-foreground')}>{o.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{o.rows.toLocaleString('en-IN')}</span>
            </label>
          ))}
          {listed.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">No sales person found.</p>}
        </div>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        <div className="flex items-center justify-between border-t border-border pt-2">
          <span className="text-xs text-muted-foreground">{value.length === 0 ? 'Showing everyone' : `${value.length} selected`}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange([])} disabled={value.length === 0}>
            Clear
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
