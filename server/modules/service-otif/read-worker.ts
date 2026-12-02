/**
 * Reads the OTIF workbook in a thread of its own (1 Dec 2026). Reading it takes
 * the server over five seconds, in which nobody else is answered, and the
 * scores sent to the other app would do that after every Excel refresh.
 *
 * The thread runs the same built file as the server (dist-server/index.js),
 * which sees that it is a thread and only reads the book (server/index.ts).
 */

import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { currentStaffNames, setStaffNames, type StaffName } from '../../../shared/staff-names'

const TASK = 'read-otif'
const TIMEOUT_MS = 60_000

interface Job {
  task: typeof TASK
  path: string
  sheet: string | null
  /** The portal's names as the server has them: the rows are read with them (shared/otif-read.ts). */
  names: readonly StaffName[]
}
type Answer<R> = { rows: R[] } | { error: string }

/** Only the built server can be started again as a thread; not the dev server or the tests. */
export const canReadInThread = () => isMainThread && /\/dist-server\/index\.js$/.test(new URL(import.meta.url).pathname)

/** The workbook's rows, read off the main thread. Rejects when it cannot be read. */
export function readInThread<R>(path: string, sheet: string | null | undefined): Promise<R[]> {
  return new Promise((resolve, reject) => {
    const job: Job = { task: TASK, path, sheet: sheet ?? null, names: currentStaffNames() }
    const worker = new Worker(new URL(import.meta.url), { workerData: job })
    let done = false
    const finish = (act: () => void) => {
      if (done) return
      done = true
      clearTimeout(timer)
      void worker.terminate()
      act()
    }
    const timer = setTimeout(() => finish(() => reject(new Error('Reading the OTIF file took over a minute.'))), TIMEOUT_MS)
    worker.once('message', (a: Answer<R>) => finish(() => ('rows' in a ? resolve(a.rows) : reject(new Error(a.error)))))
    worker.once('error', (err) => finish(() => reject(err)))
    worker.once('exit', (code) => finish(() => reject(new Error(`The OTIF reader stopped (${code}).`))))
  })
}

/** In the thread: reads the book and answers. False in the server itself, which then starts as usual. */
export function answerAsThread<R>(read: (path: string, sheet: string | null) => R[]): boolean {
  if (isMainThread) return false
  const job = workerData as Job | null
  if (job?.task === TASK) {
    let answer: Answer<R>
    try {
      setStaffNames(job.names)
      answer = { rows: read(job.path, job.sheet) }
    } catch (err) {
      answer = { error: err instanceof Error ? err.message : 'Could not read the OTIF file.' }
    }
    parentPort?.postMessage(answer)
  }
  return true
}
