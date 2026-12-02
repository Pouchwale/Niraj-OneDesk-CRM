/**
 * The API, assembled once and used by both worlds.
 *
 * The same router is mounted into the Vite dev server and served by the
 * standalone production process, so a route behaves identically in
 * development and in production. Dev/prod drift in an API layer is the kind of
 * bug that only ever shows up in front of a customer.
 */

import express, { type Express, type Router } from 'express'
import compression from 'compression'
import helmet from 'helmet'
import { API_PREFIX } from '../shared/api'
import type { ServerConfig } from './config'
import { errorHandler, notFoundHandler } from './http/errors'
import { aiRateLimiter, cors, requestId, requestLogger } from './http/middleware'
import type { Logger } from './logger'
import { createAiService, type AiService, type AiServiceDeps } from './modules/ai/service'
import { aiRoutes } from './modules/ai/routes'
import { createExcelService } from './modules/excel/service'
import { excelRoutes } from './modules/excel/routes'
import { healthRoutes } from './modules/health/routes'
import { createSnapshotStore, type SnapshotStore } from './modules/snapshots/store'
import { snapshotRoutes } from './modules/snapshots/routes'
import { startAutoSave } from './modules/snapshots/auto-save'
import { createAgeingTrendStore, startMonthCloses } from './modules/ageing-trend/store'
import { ageingTrendRoutes } from './modules/ageing-trend/routes'
import { createScoreHistoryStore, startScoreLocks } from './modules/score-history/store'
import { scoreInputs } from './modules/score-history/inputs'
import { scoreHistoryRoutes } from './modules/score-history/routes'
import { feedContent } from './modules/score-feed/payload'
import { createScoreSender } from './modules/score-feed/sender'
import { keysBetween } from '../src/lib/score-history'
import { toLocalISODate } from '../src/lib/utils'
import { createOtifReportsStore } from './modules/otif-reports/store'
import { otifReportRoutes } from './modules/otif-reports/routes'
import { presalesRoutes } from './modules/presales/routes'
import { createStaffNamesSource, startStaffNameReads } from './modules/staff-names/source'
import { createPoRfdStore, startRfdReads } from './modules/open-jobs/rfd-store'
import { createOtifCustomerSource } from './modules/service-otif/source'
import { serviceOtifRoutes } from './modules/service-otif/routes'
import { createServicePoFile, servicePoRoutes } from './modules/service-po/lookup'
import { createOpenJobsSource } from './modules/open-jobs/source'
import { openJobsRoutes } from './modules/open-jobs/routes'
import { createApiKeys } from './modules/api-keys/keys'
import { createApiFeeds, startApiFeeds } from './modules/api-keys/feed'
import { apiKeyAdminRoutes, apiV1Routes } from './modules/api-keys/routes'
import { startPgMirror, type MirrorStatus } from './modules/pg-mirror/mirror'
import { createAccountStore, type AccountStore } from './modules/auth/accounts'
import { createSessionSigner, loadSessionSecret } from './modules/auth/sessions'
import { requireRole, requireSession } from './modules/auth/middleware'
import { authRoutes } from './modules/auth/routes'
import { createPortalSignIn, startPortalReads, type PortalSignIn } from './modules/auth/portal'
import { createDataStore, type DataStore } from './modules/data/store'
import { dataRoutes } from './modules/data/routes'
import { proofRoutes } from './modules/proofs/routes'
import { join } from 'node:path'

export interface ApiDeps {
  ai?: AiServiceDeps
  /** Made by the caller when it needs to reconfigure it later. */
  aiService?: AiService
  version?: string
  /** Swapped in tests for a store in a temporary folder. */
  snapshots?: SnapshotStore
  /** The same, for the accounts. */
  accounts?: AccountStore
  /** A pretend portal, in tests. */
  portal?: PortalSignIn
  /** The same, for the shared working dataset. */
  data?: DataStore
  /** Save Monday's Overdue day by itself (Weekly KPI). On by default in production. */
  weeklyAutoSave?: boolean
  /** Keep the PostgreSQL copy in step. On by default in production when DATABASE_URL is set. */
  pgMirror?: boolean
  /** How the API key sender reads /api/v1, in tests (the port is not known there). */
  apiFeedRead?: (key: string, path: string) => Promise<unknown>
}

/**
 * The whole API in one mountable piece: middleware, routes and its own error
 * handling. Self-contained on purpose, so wherever it is mounted it behaves
 * the same and cannot leak a raw stack trace into someone else's response.
 */
export function createApiRouter(config: ServerConfig, logger: Logger, deps: ApiDeps = {}): Router {
  const router = express.Router()
  const ai = deps.aiService ?? createAiService(config.ai, logger, deps.ai)
  const excel = createExcelService(config.excel)

  // An id first, so every line logged after this point can be correlated.
  router.use(requestId())
  router.use(requestLogger(logger))
  // Before the body parser: a preflight carries no body worth reading.
  router.use(cors(config))

  // Staff names as the GPP User Master portal writes them (30 Nov 2026): the saved ones at once, the portal's soon after.
  const staffNames = createStaffNamesSource({ config: config.masterApi, dir: config.snapshotDir, logger })
  if (config.masterApi && (deps.weeklyAutoSave ?? config.isProduction)) startStaffNameReads(staffNames)

  /*
   * Who is asking. The browser used to decide that for itself — the roster and
   * the session both sat in localStorage — so every route below was open to
   * anyone who could reach the port.
   */
  // Portal logins for the linked accounts (30 Nov 2026), only where MASTER_SIGN_IN=on.
  const portal =
    deps.portal ??
    (config.portalSignIn && config.masterApi ? createPortalSignIn({ config: config.masterApi, dir: config.authDir, logger }) : undefined)
  if (portal && !deps.portal && (deps.weeklyAutoSave ?? config.isProduction)) startPortalReads(portal)
  const accountStore = deps.accounts ?? createAccountStore(config.authDir)
  const accounts: AccountStore = portal ? { ...accountStore, blocked: portal.isBlocked } : accountStore
  const sessions = createSessionSigner(
    loadSessionSecret(config.authDir, config.sessionSecret),
    config.sessionHours
  )
  // The one copy of the CRM everybody shares.
  const data = deps.data ?? createDataStore(config.dataDir)

  const snapshots = deps.snapshots ?? createSnapshotStore(config.snapshotDir)
  // Weekly KPI's Monday day, saved without anyone pressing the button.
  if (deps.weeklyAutoSave ?? config.isProduction) {
    startAutoSave({
      snapshots,
      overduePayments: () => data.snapshot().overduePayments,
      nameOf: (id) => accounts.roster().find((u) => u.id === id)?.full_name ?? id,
      fileModifiedAt: () => excel.status('overdue').modifiedAt,
      logger,
    })
  }

  // The PostgreSQL copy of everything, kept in step every few seconds.
  let pgStatus: (() => MirrorStatus) | null = null
  if (config.databaseUrl && (deps.pgMirror ?? config.isProduction)) {
    const listResults = () =>
      snapshots.listResults().map((m) => snapshots.getResult(m.id)).filter((r): r is NonNullable<typeof r> => r !== null)
    const listDays = () => snapshots.listDays().map((m) => ({ ...m, table: snapshots.getDay(m.id)?.table }))
    pgStatus = startPgMirror({
      databaseUrl: config.databaseUrl,
      logger,
      source: () => ({ store: data.snapshot(), users: accounts.roster(), kpiDays: listDays(), kpiResults: listResults() }),
      signature: () =>
        [
          data.version(),
          JSON.stringify(accounts.roster().map((u) => [u.id, u.updated_at, u.role, u.full_name])),
          snapshots.listDays().map((d) => d.id).join(','),
          snapshots.listResults().map((r) => r.id).join(','),
        ].join('|'),
    }).status
  }

  // A saved day carries the whole Overdue book — a few hundred kilobytes — so
  // these routes read their own, larger bodies and sit before the 1 MB limit.
  router.use(
    '/snapshots',
    requireSession(accounts, sessions),
    requireRole('team_leader'),
    snapshotRoutes(snapshots, logger)
  )
  // The same saved days, summed week by week for Overdue Payments' Trends tab,
  // and each month's close summed from the live book every half hour.
  // Everyone signed in; a coordinator gets only their own figures.
  const ageingTrend = createAgeingTrendStore(config.snapshotDir, snapshots)
  if (deps.weeklyAutoSave ?? config.isProduction) {
    startMonthCloses(ageingTrend, () => data.snapshot().overduePayments, (err) =>
      logger.error('ageing trend: month close not recorded', { error: err instanceof Error ? err.message : String(err) })
    )
  }
  router.use('/ageing-trend', requireSession(accounts, sessions), ageingTrendRoutes(ageingTrend))

  // Every module's scores by week, month and year: each period locked two days
  // after it ends (the first run fills in the past). Everyone signed in reads
  // it; a coordinator gets only their own lines.
  // The Service score's Total Customers from November 2026: each coordinator's customers in the OTIF file.
  // Each PO's RFD date from the inventory app, kept for the Service score after the PO closes (30 Nov 2026).
  const poRfd = createPoRfdStore(config.snapshotDir)
  const otifCustomers = createOtifCustomerSource({
    rfd: poRfd,
    excel,
    config: config.excel.otif,
    coordinators: () => accounts.roster().filter((u) => u.role === 'coordinator').map((u) => ({ id: u.id, name: u.full_name })),
    logger,
  })
  const scoreHistory = createScoreHistoryStore(
    config.snapshotDir,
    () =>
      scoreInputs(data, snapshots, () => accounts.roster(), undefined, () => {
        const otif = otifCustomers.get()
        return otif.counts && otif.weeks ? { months: otif.counts, weeks: otif.weeks, pos: otif.pos } : null
      }),
    () => new Date(),
    () =>
      [
        data.version(),
        snapshots.listResults().map((r) => r.id).join(','),
        accounts.roster().map((u) => u.id + u.role + u.full_name).join(','),
        excel.status('otif').modifiedAt ?? '',
        poRfd.version(),
      ].join('|'),
    // Whose weightage plan each coordinator is on: their own, else their team's (27 Nov 2026).
    () => accounts.roster().filter((u) => u.role === 'coordinator').map((u) => ({ id: u.id, team: u.module ?? null }))
  )
  if (deps.weeklyAutoSave ?? config.isProduction) {
    startScoreLocks(
      scoreHistory,
      (ids) => logger.info('score history: periods locked', { count: ids.length, last: ids[ids.length - 1] }),
      (err) => logger.error('score history: locking failed', { error: err instanceof Error ? err.message : String(err) })
    )
  }
  /*
   * Master API keys (2 Dec 2026): the administrator makes them in the Admin
   * Panel. The CRM sends each key's app its ticked submodules every ten minutes
   * (the user: "like score card"), and apps on the office network may also ask
   * /api/v1. Scores go as the score sender always sent them (1 Dec 2026): every
   * week, month and year with the weightage, as the Final score page shows them.
   */
  const apiKeys = createApiKeys(config.authDir)
  const apiFeeds = createApiFeeds({
    keys: apiKeys,
    dir: config.snapshotDir,
    logger,
    read:
      deps.apiFeedRead ??
      (async (key, path) => {
        const res = await fetch(`http://127.0.0.1:${config.port}${API_PREFIX}/v1${path}`, { headers: { 'X-API-Key': key }, signal: AbortSignal.timeout(60_000) })
        if (!res.ok) throw new Error(`The CRM could not read ${path.split('?')[0]} just now (HTTP ${res.status}).`)
        return res.json()
      }),
    scoreSender: (settings, dir) =>
      createScoreSender({
        settings,
        dir,
        logger,
        // Read off the main thread, and no scores go out while the Service score cannot be worked out.
        prepare: async () => {
          if (!(await otifCustomers.prepare()) || otifCustomers.get().error) throw new Error('The OTIF Excel file could not be read just now, so no scores were sent.')
        },
        source: () => {
          const roster = accounts.roster()
          const access = data.snapshot().moduleAccess ?? []
          const today = toLocalISODate(new Date())
          const found = (['week', 'month', 'year'] as const)
            .flatMap((kind) => scoreHistory.periods(kind, keysBetween(kind, scoreHistory.weighting().from, today).length))
            .map((p) => feedContent(p, roster, access))
            .filter((x): x is NonNullable<typeof x> => x !== null)
          return { contents: found.map((x) => x.content), noPlan: [...new Set(found.flatMap((x) => x.noPlan))].sort() }
        },
      }),
  })
  if (deps.weeklyAutoSave ?? config.isProduction) startApiFeeds(apiFeeds)

  /*
   * The working dataset is mounted first, with a body limit of its own: a day's
   * import arrives as one batch of a few thousand rows, which is megabytes, and
   * every other route should stay on the tight 1mb limit below.
   */
  router.use(
    '/data',
    express.json({ limit: '64mb' }),
    requireSession(accounts, sessions),
    dataRoutes(data, logger)
  )

  // Proof screenshots read their own image bodies, so they sit before the JSON limit.
  router.use('/proofs', requireSession(accounts, sessions), proofRoutes(join(config.dataDir, 'proofs')))

  // Saved OTIF reports (14 Nov 2026): every order of their dates, so their own body limit, before the 1mb one.
  router.use('/otif-reports', requireSession(accounts, sessions), otifReportRoutes(createOtifReportsStore(config.snapshotDir), logger))

  router.use(express.json({ limit: '1mb' }))

  router.use(healthRoutes(config, ai, excel, deps.version ?? 'dev', () => pgStatus?.() ?? null))
  // Only the model route is rate limited: it is the one that costs money.
  // The budget guards the route that spends money. Asking whether a key is
  // configured costs nothing, and metering it only made the assistant report
  // itself offline for a minute after a handful of quick page loads.
  router.use('/ai/chat', aiRateLimiter(config))
  // The only routes that answer without a session: signing in, and asking
  // whether this browser already has one.
  router.use('/auth', authRoutes(accounts, sessions, logger, portal))
  router.use('/ai', requireSession(accounts, sessions), aiRoutes(ai))
  router.use('/excel', requireSession(accounts, sessions), excelRoutes(excel, logger))
  const scoreHistoryRouter = scoreHistoryRoutes(scoreHistory, logger)
  router.use('/score-history', requireSession(accounts, sessions), scoreHistoryRouter)
  router.use('/service-otif', requireSession(accounts, sessions), serviceOtifRoutes(otifCustomers))
  // Service form: one PO's details from Service-AutoPO (the sheet itself is never sent).
  const servicePoFile = createServicePoFile(config.servicePoPath, logger)
  router.use('/service-po', requireSession(accounts, sessions), servicePoRoutes(config.servicePoPath, logger, servicePoFile))
  // Service → customer updates (27 Nov 2026): the inventory app's open jobs, read by the server with its key.
  const openJobs = createOpenJobsSource({
    config: config.inventoryApi,
    servicePo: servicePoFile,
    onRead: (jobs, at) => {
      const changed = poRfd.save(jobs, at)
      if (changed) logger.info('open jobs: RFD dates saved', { changed })
    },
    coordinators: () => accounts.roster().filter((u) => u.role === 'coordinator').map((u) => ({ id: u.id, name: u.full_name })),
    logger,
  })
  if (config.inventoryApi && (deps.weeklyAutoSave ?? config.isProduction)) {
    startRfdReads(openJobs, (err) => logger.error('open jobs: RFD read failed', { error: err instanceof Error ? err.message : String(err) }))
  }
  const openJobsRouter = openJobsRoutes(openJobs, () => data.snapshot().moduleAccess)
  router.use('/open-jobs', requireSession(accounts, sessions), openJobsRouter)
  // Pre Sales Analysis (14 Nov 2026): the server reads the workbook and sends each coordinator only their customers.
  // The Active Payments file's Coordinator decides the owner (21 Nov 2026), then the CRM account, then the Pre-Sales file.
  const presalesRouter = presalesRoutes({
      excel,
      config: config.excel.presales,
      paymentsConfig: config.excel.companies,
      assigned: () => {
        const map = new Map<string, string | null>()
        const snap = data.snapshot()
        for (const p of snap.overduePayments ?? []) {
          const code = String(p.bp_code ?? '').trim().toUpperCase()
          if (code && p.assigned_coordinator_id) map.set(code, p.assigned_coordinator_id)
        }
        // Active Payments speaks last: it is the current book.
        for (const c of snap.companies ?? []) {
          const code = String(c.sap_bp_code ?? '').trim().toUpperCase()
          if (code && c.assigned_coordinator_id) map.set(code, c.assigned_coordinator_id)
        }
        return map
      },
      coordinators: () => accounts.roster().filter((u) => u.role === 'coordinator').map((u) => ({ id: u.id, name: u.full_name, disabled: Boolean(u.disabled) })),
      switchedOff: (userId) => (data.snapshot().moduleAccess ?? []).some((a) => a.coordinatorId === userId && a.off.includes('pre_sales')),
      snapshotDir: config.snapshotDir,
      logger,
    })
  router.use('/presales', requireSession(accounts, sessions), presalesRouter)

  // Master API keys (2 Dec 2026): the administrator makes them; apps on the office network read with them.
  router.use('/api-keys', requireSession(accounts, sessions), requireRole(), apiKeyAdminRoutes(apiKeys, apiFeeds, logger))
  router.use('/v1', apiV1Routes({ keys: apiKeys, data, accounts, presales: presalesRouter, openJobs: openJobsRouter, scoreHistory: scoreHistoryRouter, logger }))

  router.use(notFoundHandler)
  router.use(errorHandler(logger))
  return router
}

/** The API as a standalone app, for mounting inside another server in dev. */
export function createApiApp(config: ServerConfig, logger: Logger, deps: ApiDeps = {}): Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(API_PREFIX, createApiRouter(config, logger, deps))
  return app
}

/**
 * The production server: the API, and the built front end alongside it.
 *
 * Serving both from one origin means no CORS to configure, no third-party
 * cookie problems, and one thing to deploy.
 */
export function createApp(
  config: ServerConfig,
  logger: Logger,
  deps: ApiDeps & { staticDir?: string } = {}
): Express {
  const app = express()

  // Behind a load balancer the client address and protocol come from the proxy
  // headers. Without this the rate limiter would see one address for everyone.
  app.set('trust proxy', 1)
  app.disable('x-powered-by')

  app.use(
    helmet({
      // The app is a single-page bundle served from this origin; a default CSP
      // would block its own styles and the fonts it loads.
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  )
  app.use(compression())

  app.use(API_PREFIX, createApiRouter(config, logger, deps))

  if (deps.staticDir) {
    const root = deps.staticDir
    // Hashed asset names are safe to cache forever; index.html never is, or a
    // deploy leaves browsers running the previous bundle.
    app.use(
      express.static(root, {
        index: false,
        maxAge: '1y',
        setHeaders: (res, file) => {
          if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache')
        },
      })
    )
    // Client-side routing: any path that is not a file is one of the app's own.
    app.get(/.*/, (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile('index.html', { root }, (err) => {
        if (err) next(err)
      })
    })
  }

  app.use(errorHandler(logger))
  return app
}
