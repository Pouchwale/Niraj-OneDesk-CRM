/**
 * Master API keys (2 Dec 2026).
 *
 *   /api/api-keys  The Admin Panel card: list, make, remove (administrator only, app.ts).
 *   /api/v1/...    Apps on the office network, with the X-API-Key header. Each
 *                  path needs its submodule on the key; approvals need "act" to
 *                  approve or reject. Everything else only reads.
 *
 * Pre Sales, Customer updates and Scores are answered by the CRM's own routes,
 * as the administrator would see them, so the numbers are the same as on the
 * screens. Nothing under /api/v1 changes a record except an approval.
 */

import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express'
import type { AuthUser } from '../../../shared/auth'
import { API_KEY_HEADER, API_SCOPES, approvalScope, type ApiKeyList, type ApiKeyMade } from '../../../shared/api-keys'
import { applyApproval, applyRejection } from '../../../src/lib/decision-apply'
import { ApiError } from '../../http/errors'
import type { Logger } from '../../logger'
import type { AccountStore } from '../auth/accounts'
import type { DataStore } from '../data/store'
import type { KeyFeedStatus } from '../../../shared/api-keys'
import type { ApiFeeds } from './feed'
import type { ApiKeys, UsableKey } from './keys'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set on /api/v1 once the key is checked. */
      apiKey?: UsableKey
    }
  }
}


export function apiKeyAdminRoutes(keys: ApiKeys, feeds: ApiFeeds, logger: Logger): Router {
  const router = Router()
  const listing = (): ApiKeyList => {
    const all = keys.list()
    const out: Record<string, KeyFeedStatus> = {}
    for (const k of all) {
      const s = feeds.status(k.id)
      if (s) out[k.id] = s
    }
    return { keys: all, problem: keys.problem(), feeds: out }
  }
  // One reply holds a new key: never kept by a browser or anything in between.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.get('/', (_req, res) => {
    res.json(listing())
  })
  router.post('/', (req, res, next) => {
    try {
      const { key, view } = keys.make(req.body, req.user!.full_name)
      logger.info('api keys: key made', { by: req.user!.id, id: view.id, name: view.name, scopes: Object.entries(view.scopes).map(([s, a]) => `${s}:${a}`).join(','), expiresAt: view.expiresAt, address: view.url !== null })
      res.status(201).json({ key, ...listing() } satisfies ApiKeyMade & ApiKeyList)
    } catch (err) {
      next(ApiError.badRequest(err instanceof Error ? err.message : 'The key was not made.'))
    }
  })
  router.delete('/:id', (req, res, next) => {
    try {
      const view = keys.remove(String(req.params.id), req.user!.full_name)
      logger.info('api keys: key removed', { by: req.user!.id, id: view.id, name: view.name })
      res.json(listing())
    } catch (err) {
      next(ApiError.badRequest(err instanceof Error ? err.message : 'The key was not removed.'))
    }
  })
  // A removed or expired key, off the list for good (2 Dec 2026, the user: "why is it showing me delete it").
  router.delete('/:id/record', (req, res, next) => {
    try {
      const view = keys.forget(String(req.params.id))
      logger.info('api keys: key deleted from the list', { by: req.user!.id, id: view.id, name: view.name, was: view.state })
      res.json(listing())
    } catch (err) {
      next(ApiError.badRequest(err instanceof Error ? err.message : 'The key was not deleted.'))
    }
  })
  router.put('/:id/address', (req, res, next) => {
    try {
      const view = keys.setUrl(String(req.params.id), (req.body as { url?: unknown } | undefined)?.url)
      logger.info('api keys: address changed', { by: req.user!.id, id: view.id, set: view.url !== null })
      res.json(listing())
    } catch (err) {
      next(ApiError.badRequest(err instanceof Error ? err.message : 'The address was not saved.'))
    }
  })
  router.post('/:id/send', (req, res, next) => {
    feeds.run(String(req.params.id)).then(() => res.json(listing()), next)
  })
  return router
}

export interface ApiV1Deps {
  keys: ApiKeys
  data: DataStore
  accounts: AccountStore
  /** The CRM's own routers, answered as the administrator sees them. */
  presales: RequestHandler
  openJobs: RequestHandler
  scoreHistory: RequestHandler
  logger: Logger
}

/** The key from the header, checked. */
function requireKey(keys: ApiKeys, logger: Logger): RequestHandler {
  return (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const raw = req.get(API_KEY_HEADER)
    const key = keys.check(raw)
    if (!key) {
      logger.warn('api v1: refused', { path: req.path, reason: raw ? 'unknown, expired or removed key' : 'no key' })
      next(ApiError.unauthorized(raw ? 'That API key is not valid, has expired or was removed.' : `Send the API key in the ${API_KEY_HEADER} header.`))
      return
    }
    req.apiKey = key
    res.on('finish', () => logger.info('api v1: used', { key: key.id, name: key.name, method: req.method, path: req.path, status: res.statusCode }))
    next()
  }
}

const canRead = (req: Request, scope: string) => Boolean(req.apiKey?.scopes[scope])
const need = (scope: string): RequestHandler => (req, _res, next) => {
  if (canRead(req, scope)) return next()
  const s = API_SCOPES.find((x) => x.id === scope)!
  next(ApiError.forbidden(`This API key does not have ${s.module}: ${s.label}.`))
}

/** Hands the request to one of the CRM's own GET routes, as the administrator would ask it. */
function asAdmin(handler: RequestHandler, path: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const user: AuthUser = {
      id: `api-key:${req.apiKey!.id}`, username: req.apiKey!.id, email: '', full_name: `API key: ${req.apiKey!.name}`,
      role: 'admin', module: null as unknown as AuthUser['module'], relation_manager_name: null, builtIn: false, created_at: '', updated_at: '',
    }
    req.user = user
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
    req.url = path + query
    handler(req, res, next)
  }
}

export function apiV1Routes(deps: ApiV1Deps): Router {
  const router = Router()
  router.use(requireKey(deps.keys, deps.logger))
  // Reading only, except the approvals below.
  router.use((req, _res, next) => {
    if (req.method === 'GET' || (req.method === 'POST' && /^\/approvals\/[^/]+\/(approve|reject)$/.test(req.path))) return next()
    next(ApiError.notFound('Not found.'))
  })
  const snap = () => deps.data.snapshot()
  const list = <T>(rows: T[] | undefined) => ({ count: rows?.length ?? 0, rows: rows ?? [] })

  router.get('/me', (req, res) => {
    const k = req.apiKey!
    res.json({
      name: k.name, expiresAt: k.expiresAt,
      scopes: Object.entries(k.scopes).map(([id, access]) => {
        const s = API_SCOPES.find((x) => x.id === id)
        return { id, access, module: s?.module, label: s?.label, path: s ? `/api/v1${s.path}` : null }
      }),
    })
  })

  router.get('/active-payments/invoices', need('active.invoices'), (_req, res) => res.json(list(snap().companies)))
  router.get('/active-payments/followups', need('active.followups'), (_req, res) => res.json(list(snap().followups?.filter((f) => f.entity_type === 'company'))))
  router.get('/overdue/customers', need('overdue.customers'), (_req, res) => res.json(list(snap().overduePayments)))
  router.get('/overdue/followups', need('overdue.followups'), (_req, res) => res.json(list(snap().followups?.filter((f) => f.entity_type === 'overdue_payment'))))
  router.get('/rfd/lines', need('rfd.lines'), (_req, res) => res.json({ ...list(snap().rfdRows), marks: snap().rfdMarks ?? [] }))
  router.get('/quotations', need('quotations'), (_req, res) => res.json(list(snap().quotations)))
  router.get('/flexo', need('flexo'), (_req, res) => res.json({ sheets: snap().flexoRateSheets ?? [], rates: snap().flexoRates ?? [] }))
  router.get('/service/records', need('service.records'), (_req, res) => res.json({ ...list(snap().serviceRecords), targets: snap().serviceTargets ?? [] }))
  router.get('/self-leads', need('self_leads'), (_req, res) => res.json(list(snap().selfLeads)))
  router.get('/robi/plans', need('robi.plans'), (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : ''
    const to = typeof req.query.to === 'string' ? req.query.to : '9999'
    res.json(list(snap().dailyPlans?.filter((p) => p.date >= from && p.date <= to)))
  })
  router.get('/robi/proofs', need('robi.proofs'), (_req, res) => res.json(list(snap().proofRequests)))
  router.get('/staff', need('staff'), (_req, res) => {
    const rows = deps.accounts.roster().map((u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, team: u.module ?? null, disabled: Boolean(u.disabled) }))
    res.json(list(rows))
  })
  router.get('/pre-sales', need('pre_sales'), asAdmin(deps.presales, '/'))
  router.get('/service/customer-updates', need('service.customer_updates'), asAdmin(deps.openJobs, '/'))
  router.get('/scores', need('scores'), asAdmin(deps.scoreHistory, '/'))

  /* ── Approvals: the pending and decided requests the key's submodules cover ── */
  router.get('/approvals', (req, res, next) => {
    const kind = typeof req.query.kind === 'string' ? req.query.kind : null
    const status = typeof req.query.status === 'string' ? req.query.status : null
    const allowed = (snap().decisionRequests ?? []).filter((r) => canRead(req, approvalScope(r.kind)))
    if (!API_SCOPES.some((s) => s.canAct && canRead(req, s.id))) return next(ApiError.forbidden('This API key does not have any approval.'))
    const rows = allowed.filter((r) => (!kind || (kind === 'rfd' ? r.kind.startsWith('rfd_') : r.kind === kind)) && (!status || r.status === status))
    res.json(list(rows))
  })
  router.post('/approvals/:id/:decision', async (req, res, next) => {
    try {
      const request = (snap().decisionRequests ?? []).find((r) => r.id === req.params.id)
      if (!request || !canRead(req, approvalScope(request.kind))) throw ApiError.notFound('That request was not found.')
      const scope = API_SCOPES.find((s) => s.id === approvalScope(request.kind))!
      if (req.apiKey!.scopes[scope.id] !== 'act') throw ApiError.forbidden(`This API key may only read ${scope.module}: ${scope.label}.`)
      if (request.status !== 'pending') throw ApiError.badRequest(`That request is already ${request.status}.`)
      const by = `API key: ${req.apiKey!.name}`
      const note = typeof (req.body as { note?: unknown } | undefined)?.note === 'string' ? (req.body as { note: string }).note.trim().slice(0, 500) : ''
      if (req.params.decision === 'approve') await deps.data.apply(() => applyApproval(request, by))
      else await deps.data.apply(() => applyRejection(request, by, note || null))
      deps.logger.info('api v1: request decided', { key: req.apiKey!.id, request: request.id, kind: request.kind, decision: req.params.decision })
      res.json({ request: (snap().decisionRequests ?? []).find((r) => r.id === request.id) })
    } catch (err) {
      next(err)
    }
  })

  router.use((_req, _res, next) => next(ApiError.notFound('Not found.')))
  return router
}
