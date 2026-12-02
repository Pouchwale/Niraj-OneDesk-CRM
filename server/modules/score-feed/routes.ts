/**
 * Admin Panel → Scores to the other app: the API key, that app's address, how
 * the sending is going, and send now. Administrator only (app.ts).
 */

import { Router } from 'express'
import type { ScoreFeedKey, ScoreFeedStatus } from '../../../shared/score-feed'
import { ApiError } from '../../http/errors'
import type { Logger } from '../../logger'
import type { ScoreSender } from './sender'
import type { ScoresSettings } from './settings'

export function scoreFeedRoutes(sender: ScoreSender, settings: ScoresSettings, logger: Logger): Router {
  const router = Router()

  // Never kept by a browser or anything in between: one of these replies holds the key.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.get('/', (_req, res) => {
    res.json(sender.status())
  })

  router.post('/send', (_req, res, next) => {
    sender.run().then((status) => res.json(status), next)
  })

  router.put('/address', (req, res, next) => {
    try {
      settings.saveUrl((req.body as { url?: unknown } | undefined)?.url)
    } catch (err) {
      next(ApiError.badRequest(err instanceof Error ? err.message : 'That address cannot be used.'))
      return
    }
    logger.info('score feed: address changed', { by: req.user!.id, set: settings.view().url !== null })
    res.json(sender.status() satisfies ScoreFeedStatus)
  })

  router.post('/key', (req, res, next) => {
    try {
      const replaced = settings.view().key !== null
      const key = settings.makeKey(req.user!.full_name)
      logger.info('score feed: API key made', { by: req.user!.id, replaced })
      res.status(201).json({ key, status: sender.status() } satisfies ScoreFeedKey)
    } catch (err) {
      next(err)
    }
  })

  router.delete('/key', (req, res, next) => {
    try {
      settings.removeKey()
      logger.info('score feed: API key removed', { by: req.user!.id })
      res.json(sender.status() satisfies ScoreFeedStatus)
    } catch (err) {
      next(err)
    }
  })

  return router
}
