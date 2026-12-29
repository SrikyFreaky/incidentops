import { Client } from 'pg'
import { deliverLocally, INCIDENT_UPDATES_CHANNEL } from './incidentStream'

// `NOTIFY`/`LISTEN` needs a real session-scoped connection, not a
// transaction-pooled one — a transaction pooler (e.g. Supabase's default
// pooler on DATABASE_URL, port 6543) hands the underlying connection back
// to the pool after every statement, so it can never deliver an
// asynchronous notification to a client sitting idle between requests.
// This dedicated connection needs Supabase's *session*-mode pooler
// instead (port 5432 on the pooler host) — set as LISTEN_DATABASE_URL,
// separate from the app's normal DATABASE_URL. Locally there's no pooler
// at all, so DATABASE_URL already works for this and no extra env var is
// needed.
function resolveListenConnectionString(): string {
  const explicit = process.env.LISTEN_DATABASE_URL
  const fallback = process.env.DATABASE_URL
  if (process.env.NODE_ENV === 'production' && !explicit) {
    throw new Error(
      'LISTEN_DATABASE_URL must be set in production. The normal DATABASE_URL goes through a ' +
        "transaction-mode pooler that can't hold a LISTEN session open — this needs Supabase's " +
        'session-mode pooler connection string instead.',
    )
  }
  const connectionString = explicit ?? fallback
  if (!connectionString) {
    throw new Error('LISTEN_DATABASE_URL (or DATABASE_URL) must be set to start the incident listener.')
  }
  return connectionString
}

const RECONNECT_DELAY_MS = 2000

let client: Client | undefined
let reconnecting = false
let reconnectTimer: ReturnType<typeof setTimeout> | undefined

// Only ever logs a message/code pair, never the error object itself or
// anything from the client's own config — a driver-level error object
// can carry arbitrary extra fields, and the one thing that must never
// happen here is a connection string or password reaching the logs.
function describeError(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code
    return code ? `${err.message} (${code})` : err.message
  }
  return 'unknown error'
}

export async function startIncidentListener(): Promise<void> {
  if (client) return

  const connectionString = resolveListenConnectionString()
  const c = new Client({ connectionString })

  c.on('notification', (msg) => {
    if (msg.channel === INCIDENT_UPDATES_CHANNEL && msg.payload) {
      deliverLocally(msg.payload)
    }
  })

  // The connection can drop (network blip, pooler recycling it, etc.)
  // without the process crashing — reconnect rather than silently going
  // deaf to every other instance's updates for the rest of this
  // process's life.
  c.on('error', (err) => {
    console.error('incident listener connection error:', describeError(err))
    scheduleReconnect()
  })
  c.on('end', () => {
    scheduleReconnect()
  })

  await c.connect()
  await c.query(`LISTEN ${INCIDENT_UPDATES_CHANNEL}`)
  client = c
}

function scheduleReconnect(): void {
  if (reconnecting) return
  reconnecting = true
  const dead = client
  client = undefined
  dead?.removeAllListeners()
  dead?.end().catch(() => {})

  reconnectTimer = setTimeout(() => {
    reconnecting = false
    reconnectTimer = undefined
    startIncidentListener().catch((err) => {
      console.error('failed to reconnect incident listener:', describeError(err))
      scheduleReconnect()
    })
  }, RECONNECT_DELAY_MS)
}

export async function stopIncidentListener(): Promise<void> {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }
  reconnecting = false

  const c = client
  client = undefined
  if (!c) return
  c.removeAllListeners()
  await c.end()
}

// Test-only: proves a real reconnect actually happened (the listener's
// backend connection changed), and lets a test force a drop by
// terminating this specific backend from a second connection.
export async function __getListenerBackendPidForTests(): Promise<number | undefined> {
  if (!client) return undefined
  const result = await client.query('SELECT pg_backend_pid() AS pid')
  return result.rows[0]?.pid
}
