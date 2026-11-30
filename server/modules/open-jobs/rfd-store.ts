/**
 * The PO RFD dates, kept (30 Nov 2026). The inventory app's API lists open POs
 * only, so a PO's RFD date is gone from it once the PO closes, and the Service
 * score needs it then (src/lib/service-po-score.ts). Every read of the API
 * saves each PO's latest RFD date in po-rfd.json beside the Weekly KPI saves.
 * A PO that leaves the API, or whose date is cleared there, keeps the last
 * date seen.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { poKey } from '../../../shared/service-po'
import type { OpenJobsSource } from './source'

export const PO_RFD_FILE = 'po-rfd.json'
/** How often the API is read to keep the dates, with nobody on the page. */
export const RFD_READ_MS = 30 * 60 * 1000

export interface HeldRfd {
  /** yyyy-mm-dd */
  rfd: string
  /** When this date was first seen (ISO). */
  seenAt: string
}

interface RfdFile {
  version: 1
  pos: Record<string, HeldRfd>
}

export interface PoRfdStore {
  /** Keeps the dates of these jobs; returns how many were new or changed. */
  save(jobs: readonly { poNo: string; rfdDate: string | null }[], at: string): number
  dateOf(poNo: string): string | null
  /** Goes up whenever a date is new or changed. */
  version(): number
}

export function createPoRfdStore(dir: string): PoRfdStore {
  const path = join(dir, PO_RFD_FILE)
  let version = 1
  let file: RfdFile | null = null

  // A file that is there but cannot be read is an error, not an empty start: saving over it would lose every date.
  const load = (): RfdFile => {
    if (file) return file
    if (!existsSync(path)) return (file = { version: 1, pos: {} })
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as RfdFile
    if (!parsed || typeof parsed !== 'object' || !parsed.pos) throw new Error(`${PO_RFD_FILE} is not as expected.`)
    return (file = parsed)
  }

  return {
    save(jobs, at) {
      const held = load()
      const pos = { ...held.pos }
      let changed = 0
      for (const job of jobs) {
        const po = poKey(job.poNo)
        if (!po || !job.rfdDate || pos[po]?.rfd === job.rfdDate) continue
        pos[po] = { rfd: job.rfdDate, seenAt: at }
        changed++
      }
      if (!changed) return 0
      const next: RfdFile = { version: 1, pos }
      mkdirSync(dir, { recursive: true })
      const temp = `${path}.tmp`
      writeFileSync(temp, JSON.stringify(next))
      renameSync(temp, path)
      file = next
      version++
      return changed
    },
    dateOf: (poNo) => load().pos[poKey(poNo)]?.rfd ?? null,
    version: () => version,
  }
}

/** Reads the API shortly after the server starts and every RFD_READ_MS after, so no closing PO's date is missed. */
export function startRfdReads(source: Pick<OpenJobsSource, 'get'>, onError: (err: unknown) => void): () => void {
  const tick = () => void source.get().catch(onError)
  const first = setTimeout(tick, 15_000)
  const timer = setInterval(tick, RFD_READ_MS)
  first.unref?.()
  timer.unref?.()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
