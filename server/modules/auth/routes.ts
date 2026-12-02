/**
 * Signing in, signing out, and managing accounts.
 *
 * Login is the one route that answers before a session exists, so it is the one
 * that has to be careful: the same answer for a wrong username as for a wrong
 * password, and a limit on how fast they can be guessed.
 */

import { Router, type Request } from 'express'
import {
  SESSION_COOKIE,
  type PasswordRequest,
  type SessionResponse,
  type UserDraftRequest,
} from '../../../shared/auth'
import { currentStaffNames } from '../../../shared/staff-names'
import { ApiError } from '../../http/errors'
import type { Logger } from '../../logger'
import { AccountError, type AccountStore } from './accounts'
import { requireRole, requireSession, sessionUser } from './middleware'
import type { PortalSignIn } from './portal'
import type { SessionSigner } from './sessions'

/** Guessing limit: attempts per window, per client and account (or, for an unknown one, what was typed). */
const MAX_ATTEMPTS = 8
const WINDOW_MS = 10 * 60_000

interface Attempts {
  count: number
  firstAt: number
}

export function authRoutes(accounts: AccountStore, sessions: SessionSigner, logger: Logger, portal?: PortalSignIn): Router {
  const router = Router()
  const attempts = new Map<string, Attempts>()

  const keyOf = (req: Request, who: string) => `${req.ip ?? 'unknown'}|${who.trim().toLowerCase()}`

  /** The account an ID names: a CRM username or email first, then a linked portal username. */
  const accountFor = (login: string) => {
    const own = accounts.findByLogin(login)
    if (own) return own
    const linked = portal?.accountIdFor(login)
    return linked ? accounts.find(linked) : null
  }

  /** How long they must wait, or 0 if they may try. */
  const waitFor = (key: string, now: number): number => {
    const record = attempts.get(key)
    if (!record) return 0
    if (now - record.firstAt > WINDOW_MS) {
      attempts.delete(key)
      return 0
    }
    if (record.count < MAX_ATTEMPTS) return 0
    return Math.ceil((record.firstAt + WINDOW_MS - now) / 1000)
  }

  const countFailure = (key: string, now: number) => {
    const record = attempts.get(key)
    if (!record || now - record.firstAt > WINDOW_MS) {
      attempts.set(key, { count: 1, firstAt: now })
      return
    }
    record.count++
  }

  const body = (user: ReturnType<AccountStore['find']>): SessionResponse => ({
    user: user!,
    roster: accounts.roster(),
    staffNames: currentStaffNames(),
  })

  router.post('/login', async (req, res, next) => {
    const { username, password } = (req.body ?? {}) as { username?: unknown; password?: unknown }
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      next(ApiError.badRequest('Enter your username and password.'))
      return
    }

    const now = Date.now()
    const account = accountFor(username)
    // One count per account, whichever of its IDs is typed.
    const key = keyOf(req, account?.id ?? username)
    const wait = waitFor(key, now)
    if (wait > 0) {
      logger.warn('auth: too many attempts', { username, ip: req.ip })
      next(new ApiError('rate_limited', `Too many attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`))
      return
    }

    let user = accounts.verify(account?.username ?? username, password)
    if (!user) {
      // Counted before the portal is asked, so tries sent together cannot slip past the limit.
      countFailure(key, now)
      // Only a linked account that may sign in ever reaches the portal.
      if (portal && account && !account.disabled && !portal.isBlocked(account.id) && (await portal.check(account.id, password))) {
        // As it is now: it may have been switched off or removed while the portal answered.
        user = accounts.find(account.id)
      }
    }
    if (!user) {
      logger.warn('auth: sign-in refused', { username, ip: req.ip })
      // Deliberately the same wording whichever half was wrong.
      next(ApiError.unauthorized('That username and password do not match an account.'))
      return
    }

    attempts.delete(key)
    // Said only after the right password, so it tells a stranger nothing.
    if (user.disabled) {
      logger.warn('auth: disabled account refused', { user: user.id })
      next(ApiError.forbidden('This account is disabled. Ask the administrator.'))
      return
    }
    if (accounts.blocked?.(user.id)) {
      logger.warn('auth: account suspended in the portal refused', { user: user.id })
      next(ApiError.forbidden('This account is suspended in the GPP portal. Ask the administrator.'))
      return
    }
    res.cookie(SESSION_COOKIE, sessions.sign(user.id), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: sessions.ttlMs,
    })
    logger.info('auth: signed in', { user: user.id, role: user.role })
    res.json(body(user))
  })

  router.post('/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: '/' })
    res.json({ signedOut: true })
  })

  router.get('/me', (req, res) => {
    const user = sessionUser(req, accounts, sessions)
    if (!user) {
      // Not a refusal: the login page asks this on every visit, and a 401 there
      // is a red line in the console for something entirely normal.
      res.json({ user: null, roster: [] } satisfies SessionResponse)
      return
    }

    /*
     * A sliding session: someone working all day is not signed out mid-sentence,
     * while a browser left untouched still expires.
     */
    res.cookie(SESSION_COOKIE, sessions.sign(user.id), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: sessions.ttlMs,
    })
    res.json(body(user))
  })

  /* ===== Accounts: the administrator's, except a password of one's own ===== */

  const handle = (fn: () => void) => {
    try {
      fn()
    } catch (err) {
      if (err instanceof AccountError) throw ApiError.badRequest(err.message)
      throw err
    }
  }

  router.post('/users', requireSession(accounts, sessions), requireRole(), (req, res, next) => {
    try {
      let created
      handle(() => {
        created = accounts.create(req.body as UserDraftRequest)
      })
      logger.info('auth: account created', { by: req.user!.id })
      res.status(201).json({ user: created, roster: accounts.roster() })
    } catch (err) {
      next(err)
    }
  })

  router.put('/users/:id', requireSession(accounts, sessions), requireRole(), (req, res, next) => {
    try {
      let updated
      handle(() => {
        updated = accounts.update(String(req.params.id), req.body as UserDraftRequest)
      })
      res.json({ user: updated, roster: accounts.roster() })
    } catch (err) {
      next(err)
    }
  })

  router.delete('/users/:id', requireSession(accounts, sessions), requireRole(), (req, res, next) => {
    try {
      handle(() => accounts.remove(String(req.params.id), req.user!.id))
      logger.info('auth: account removed', { id: req.params.id, by: req.user!.id })
      res.json({ roster: accounts.roster() })
    } catch (err) {
      next(err)
    }
  })

  // Switching an account off or on: the administrator only (requireRole() lets only the admin through).
  router.put('/users/:id/disabled', requireSession(accounts, sessions), requireRole(), (req, res, next) => {
    try {
      let updated
      const disabled = Boolean((req.body ?? {}).disabled)
      handle(() => {
        updated = accounts.setDisabled(String(req.params.id), disabled, req.user!.id)
      })
      logger.info(disabled ? 'auth: account disabled' : 'auth: account enabled', { id: req.params.id, by: req.user!.id })
      res.json({ user: updated, roster: accounts.roster() })
    } catch (err) {
      next(err)
    }
  })

  router.put('/users/:id/password', requireSession(accounts, sessions), (req, res, next) => {
    const id = String(req.params.id)
    const me = req.user!
    const { currentPassword, newPassword } = (req.body ?? {}) as PasswordRequest

    // An administrator may set anyone's password. Anybody else may change their
    // own, and only by proving they know the current one.
    if (me.role !== 'admin' && me.id !== id) {
      next(ApiError.forbidden('You can only change your own password.'))
      return
    }
    try {
      handle(() =>
        accounts.setPassword(id, newPassword, me.role === 'admin' && me.id !== id ? {} : { currentPassword: currentPassword ?? '' })
      )
      logger.info('auth: password changed', { id, by: me.id })
      res.json({ changed: true })
    } catch (err) {
      next(err)
    }
  })

  return router
}
