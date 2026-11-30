/** The PO RFD dates kept from the inventory app (30 Nov 2026): a PO's date outlives the PO's place in the API. */

import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLogger } from '../../logger'
import { createPoRfdStore, PO_RFD_FILE } from './rfd-store'
import { createOpenJobsSource } from './source'

const dir = () => mkdtempSync(join(tmpdir(), 'po-rfd-'))

describe('the kept RFD dates', () => {
  it('keeps the latest date of each PO, and only writes a change', () => {
    const at = dir()
    const store = createPoRfdStore(at)
    expect(store.dateOf('91662')).toBeNull()
    expect(store.save([{ poNo: '91662', rfdDate: '2026-12-01' }, { poNo: '91663', rfdDate: null }], 't1')).toBe(1)
    const version = store.version()
    expect(store.save([{ poNo: '91662', rfdDate: '2026-12-01' }], 't2')).toBe(0)
    expect(store.version()).toBe(version)
    expect(store.save([{ poNo: ' 91662 ', rfdDate: '2026-12-04' }], 't3')).toBe(1)
    expect(store.version()).toBeGreaterThan(version)
    expect(store.dateOf('91662')).toBe('2026-12-04')
    expect(store.dateOf('91663')).toBeNull()
  })

  it('keeps a date when the PO leaves the API or its date is cleared, and after a restart', () => {
    const at = dir()
    const store = createPoRfdStore(at)
    store.save([{ poNo: '1', rfdDate: '2026-12-01' }, { poNo: '2', rfdDate: '2026-12-02' }], 't1')
    store.save([{ poNo: '1', rfdDate: null }], 't2')
    store.save([], 't3')
    const again = createPoRfdStore(at)
    expect(again.dateOf('1')).toBe('2026-12-01')
    expect(again.dateOf('2')).toBe('2026-12-02')
  })

  it('never saves over a file it cannot read', () => {
    const at = dir()
    writeFileSync(join(at, PO_RFD_FILE), '{ broken')
    const store = createPoRfdStore(at)
    expect(() => store.dateOf('1')).toThrow()
    expect(() => store.save([{ poNo: '1', rfdDate: '2026-12-01' }], 't1')).toThrow()
    expect(readFileSync(join(at, PO_RFD_FILE), 'utf8')).toBe('{ broken')
  })
})

describe('reading the API', () => {
  const answer = (rows: unknown[]) => new Response(JSON.stringify({ rows, nextOffset: null }), { status: 200 })
  const source = (fetchRows: (url: string) => unknown[], onRead: (jobs: { poNo: string; rfdDate: string | null }[], at: string) => void) =>
    createOpenJobsSource({
      config: { url: 'http://inventory.test', key: 'k', client: 'c' },
      servicePo: { load: () => ({ pos: null, error: null }) } as never,
      coordinators: () => [],
      logger: createLogger({ level: 'error', write: () => undefined }),
      onRead,
      fetch: (async (url: string | URL | Request) => answer(fetchRows(String(url)))) as typeof fetch,
    })

  it('hands every PO and its RFD date on, read day first, with 01/01/1900 as none', async () => {
    const store = createPoRfdStore(dir())
    const jobs = await source(
      (url) =>
        url.includes('pouch')
          ? [{ 'PO No.': '1', 'Po RFD Date': '05/12/2026|MANUAL', 'Due Date': '12/4/2026' }]
          : [{ 'PO No.': '2', 'Po RFD Date': '01/01/1900', 'Due Date': '12/4/2026' }],
      (read, at) => void store.save(read, at)
    ).get()
    expect(jobs.jobs).toHaveLength(2)
    expect(store.dateOf('1')).toBe('2026-12-05')
    expect(store.dateOf('2')).toBeNull()
  })

  it('still gives the jobs when keeping the dates fails', async () => {
    const jobs = await source(
      () => [{ 'PO No.': '1', 'Po RFD Date': '05/12/2026', 'Due Date': '12/4/2026' }],
      () => {
        throw new Error('disk full')
      }
    ).get()
    expect(jobs.error).toBeNull()
    expect(jobs.jobs).toHaveLength(1)
  })
})
