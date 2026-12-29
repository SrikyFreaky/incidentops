import cors from 'cors'
import express from 'express'
import { createSessionMiddleware } from './auth/session'
import { ApiError } from './errors'
import { errorHandler, notFoundHandler } from './middleware/errorHandler'
import { requireTrustedOrigin, resolveAllowedOrigins } from './middleware/origin'
import { requestLogger } from './middleware/requestLogger'
import { authRouter } from './routes/auth'
import { incidentsRouter } from './routes/incidents'
import { teamsRouter } from './routes/teams'

export function createApp() {
  const app = express()

  // Render (and most PaaS hosts) terminate TLS at a reverse proxy and
  // forward plain HTTP internally, setting `X-Forwarded-Proto` to say
  // the original request was https. Without this, Express thinks every
  // request is plain HTTP, and the session cookie's `secure: true` in
  // production would mean the cookie never gets set at all.
  if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1)
  }

  // An exact allowlist, not `origin: true` (which reflected any Origin
  // header back with `credentials: true` — a browser on any site could
  // then make a credentialed request here and have the response trusted).
  // Fails closed in production: see resolveAllowedOrigins.
  const allowedOrigins = resolveAllowedOrigins()

  app.use(
    cors({
      origin(origin, callback) {
        // No Origin header at all — same-origin requests and non-browser
        // clients (curl, server-to-server) don't send one. This check is
        // about what a browser enforces for cross-origin reads, not about
        // requiring every caller to be a browser.
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true)
          return
        }
        callback(ApiError.forbidden('Origin not allowed by CORS.'))
      },
      credentials: true,
    }),
  )
  app.use(express.json())
  app.use(createSessionMiddleware())
  app.use(requestLogger)
  // CORS alone doesn't stop a cross-site page from *sending* a simple
  // credentialed POST — only from reading the response. This closes that
  // gap for every mutating route. See middleware/origin.ts.
  app.use(requireTrustedOrigin(allowedOrigins))

  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }))
  app.use('/api/v1/auth', authRouter)
  app.use('/api/v1/teams', teamsRouter)
  app.use('/api/v1/teams/:teamId/incidents', incidentsRouter)

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
