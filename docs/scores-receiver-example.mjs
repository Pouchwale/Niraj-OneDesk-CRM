/**
 * A working example of the other app's side (docs/SCORES_API.md).
 *
 * It takes the scores OneDesk CRM sends, checks the key, keeps each period and
 * works out the final score once CAPA and FMS are known. It has no
 * dependencies (Node 20 or newer) and the CRM's own tests run against it.
 *
 *   Run it:  set SCORES_API_KEY and PORT, then  node scores-receiver-example.mjs
 *
 * This example keeps the periods in memory only. A real app must save them in
 * its database, and answer only after they are saved.
 */

import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

export const PATH = '/api/crm-scores'
const MAX_BODY = 2 * 1024 * 1024

const sha = (text) => createHash('sha256').update(String(text)).digest()
/** Compares two keys without giving away, by its speed, how much of them matches. */
export const sameKey = (given, expected) => Boolean(given) && Boolean(expected) && timingSafeEqual(sha(given), sha(expected))

const isNumber = (n) => typeof n === 'number' && Number.isFinite(n)
const near = (a, b) => Math.abs(a - b) < 0.000001
export const round1 = (n) => Math.round(n * 10) / 10

/** What is wrong with a scores message, or null when it can be saved. */
export function problemWith(m) {
  if (m.source !== 'onedesk-crm' || !Number.isSafeInteger(m.sequence) || typeof m.revision !== 'string' || !m.revision) return 'not a OneDesk CRM message'
  const p = m.period
  if (!p || !['week', 'month', 'year'].includes(p.kind) || p.id !== `${p.kind}:${p.key}` || !['open', 'locked'].includes(p.status)) return 'the period is not valid'
  if (!Array.isArray(m.people)) return 'there is no people list'
  const seen = new Set()
  const codes = new Set()
  for (const who of m.people) {
    if (!who?.crmId || seen.has(who.crmId)) return 'a person is missing an id, or is there twice'
    seen.add(who.crmId)
    if (who.employeeCode !== null) {
      if (typeof who.employeeCode !== 'string' || !who.employeeCode || codes.has(who.employeeCode)) return `${who.crmId}: the employee code is not valid, or is there twice`
      codes.add(who.employeeCode)
    }
    if (who.plan?.type === 'capa_deduction') continue
    if (who.plan?.type !== 'weighted' || !Array.isArray(who.items)) return `${who.crmId}: the plan is not valid`
    if (!near(who.items.reduce((a, i) => a + i.weight, 0), 100)) return `${who.crmId}: the weights do not add up to 100`
    for (const i of who.items) {
      if (i.status === 'external' ? i.countedScore !== null || i.points !== null : !isNumber(i.countedScore) || !near(i.points, (i.weight * i.countedScore) / 100)) return `${who.crmId}: ${i.item} is not valid`
    }
    const points = who.items.reduce((a, i) => a + (i.points ?? 0), 0)
    if (!near(points, who.crmPoints)) return `${who.crmId}: the points do not add up to crmPoints`
    // The CRM's own figure with CAPA and FMS as 0: if it differs, the scores did not arrive right.
    if (round1(who.crmPoints) !== who.checkScore) return `${who.crmId}: checkScore does not match`
  }
  return null
}

/**
 * The final score out of 100, or null while CAPA or FMS is missing.
 * `own`: { capa: 0-100, fms: 0-100 } for a weighted plan, { capaCount: n } for a capa_deduction plan.
 */
export function finalScore(person, own) {
  if (person.plan.type === 'capa_deduction') {
    return Number.isInteger(own?.capaCount) && own.capaCount >= 0 ? Math.max(0, 100 - person.plan.deductionPerCapa * own.capaCount) : null
  }
  let total = person.crmPoints
  for (const i of person.items.filter((x) => x.status === 'external')) {
    const score = own?.[i.item]
    if (!isNumber(score)) return null
    total += (i.weight * score) / 100
  }
  return round1(total)
}

/** The final score as everyone sees it: 72.5 reads -27.5, full marks read 0. */
export const inMinusScoring = (score) => (score === null ? null : round1(score - 100))

/** The example app. `periods` holds the newest message of each period. */
export function createReceiver(apiKey, periods = new Map()) {
  return createServer((req, res) => {
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    // The key comes first: before the address, the body, anything.
    if (!sameKey(req.headers['x-api-key'], apiKey)) return answer(401, { ok: false, error: 'wrong API key' })
    if (req.url !== PATH) return answer(404, { ok: false, error: 'not found' })
    if (req.method !== 'POST') return answer(405, { ok: false, error: 'use POST' })

    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size <= MAX_BODY) chunks.push(chunk)
    })
    req.on('end', () => {
      if (size > MAX_BODY) return answer(413, { ok: false, error: 'too large' })
      let m
      try {
        m = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return answer(400, { ok: false, error: 'not JSON' })
      }
      if (m?.version !== 1) return answer(400, { ok: false, error: 'unknown version' })
      // A test carries no scores: confirm it and save nothing.
      if (m.type === 'test') return answer(200, { ok: true, type: 'test', revision: m.revision })
      if (m.type !== 'scores') return answer(400, { ok: false, error: 'unknown type' })
      const problem = problemWith(m)
      if (problem) return answer(422, { ok: false, error: problem })

      const held = periods.get(m.period.id)
      if (held && m.sequence < held.sequence) return answer(409, { ok: false, error: 'a newer message is already saved' })
      // The whole period is replaced: someone not in it any more is gone from it.
      periods.set(m.period.id, m)
      answer(200, { ok: true, id: m.period.id, revision: m.revision })
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.env.SCORES_API_KEY ?? ''
  if (key.length < 32) {
    console.error('Set SCORES_API_KEY to the key made in OneDesk CRM (Admin Panel, Scores to the other app).')
    process.exit(1)
  }
  const port = Number(process.env.PORT) || 3000
  createReceiver(key).listen(port, () => console.log(`Taking scores on port ${port} at ${PATH}`))
}
