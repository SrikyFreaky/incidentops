import { createApp } from './app'
import { stopIncidentStreamRevalidation } from './realtime/incidentStream'
import { startIncidentListener, stopIncidentListener } from './realtime/pgListener'

const port = Number(process.env.PORT ?? 4000)

async function main() {
  // Must be listening before the app starts serving traffic — a request
  // that triggers a broadcast before this connects would publish a
  // NOTIFY with nobody around yet to hear it on this instance.
  await startIncidentListener()

  const server = createApp().listen(port, () => {
    console.log(`IncidentOps API listening on http://localhost:${port}`)
  })

  // Render sends SIGTERM before stopping/restarting an instance — close
  // the listener connection cleanly instead of leaving it to time out on
  // the database side.
  const shutdown = () => {
    server.close()
    stopIncidentStreamRevalidation()
    stopIncidentListener().finally(() => process.exit(0))
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

main().catch((err) => {
  console.error('failed to start server', err)
  process.exit(1)
})
