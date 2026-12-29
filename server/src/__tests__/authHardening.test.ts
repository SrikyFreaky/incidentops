import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createApp } from '../app'
import { prisma } from '../db'

const app = createApp()

async function resetDb() {
  await prisma.incident.deleteMany()
  await prisma.teamMembership.deleteMany()
  await prisma.team.deleteMany()
  await prisma.user.deleteMany()
}

beforeEach(resetDb)

afterAll(async () => {
  await resetDb()
  await prisma.$disconnect()
})

let userCounter = 0
function nextUser() {
  userCounter += 1
  return {
    email: `auth-hardening-${userCounter}@example.com`,
    password: 'correct horse battery staple',
    displayName: `Auth Hardening ${userCounter}`,
  }
}

function sessionIdFromSetCookie(setCookie: string[] | undefined): string {
  const raw = setCookie?.find((c) => c.startsWith('connect.sid='))
  if (!raw) throw new Error('no connect.sid cookie in response')
  // connect.sid values are URL-encoded and signed (`s:<id>.<sig>`) — the
  // id prefix alone is enough to tell two sessions apart.
  return raw.split(';')[0]
}

describe('login/signup rate limiting', () => {
  it('returns 429 after exceeding the configured attempt limit for one IP+email', async () => {
    const { email } = nextUser()
    const maxAttempts = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10)

    let lastStatus = 0
    for (let i = 0; i < maxAttempts; i += 1) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: 'wrong password entirely' })
      lastStatus = res.status
    }
    expect(lastStatus).toBe(401) // attempts up to the limit still behave normally

    const limited = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong password entirely' })
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe('TOO_MANY_REQUESTS')
  })

  it('does not rate-limit a different email from hitting login normally', async () => {
    const blocked = nextUser()
    const maxAttempts = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10)
    for (let i = 0; i < maxAttempts + 1; i += 1) {
      await request(app).post('/api/v1/auth/login').send({ email: blocked.email, password: 'wrong' })
    }

    const other = nextUser()
    await request(app).post('/api/v1/auth/signup').send(other)
    const res = await request(app).post('/api/v1/auth/login').send(other)
    expect(res.status).toBe(200)
  })
})

describe('session regeneration', () => {
  it('issues a new session id on each login, and the user stays logged in', async () => {
    const user = nextUser()
    const agent = request.agent(app)

    const signupRes = await agent.post('/api/v1/auth/signup').send(user)
    const signupSid = sessionIdFromSetCookie(signupRes.headers['set-cookie'] as unknown as string[])

    const loginRes = await agent.post('/api/v1/auth/login').send(user)
    const loginSid = sessionIdFromSetCookie(loginRes.headers['set-cookie'] as unknown as string[])

    expect(loginSid).not.toBe(signupSid)

    const meRes = await agent.get('/api/v1/auth/me')
    expect(meRes.status).toBe(200)
    expect(meRes.body.email).toBe(user.email)
  })

  it('signup regenerates the session even if the request already carried a cookie', async () => {
    const userA = nextUser()
    const userB = nextUser()
    const agent = request.agent(app)

    const signupA = await agent.post('/api/v1/auth/signup').send(userA)
    const sidA = sessionIdFromSetCookie(signupA.headers['set-cookie'] as unknown as string[])

    // Same agent/cookie jar — this request carries userA's session cookie
    // into a second signup for a completely different account.
    const signupB = await agent.post('/api/v1/auth/signup').send(userB)
    const sidB = sessionIdFromSetCookie(signupB.headers['set-cookie'] as unknown as string[])

    expect(sidB).not.toBe(sidA)

    const meRes = await agent.get('/api/v1/auth/me')
    expect(meRes.status).toBe(200)
    expect(meRes.body.email).toBe(userB.email)
  })
})

describe('logout', () => {
  it('clears the session cookie and invalidates the session server-side', async () => {
    const user = nextUser()
    const agent = request.agent(app)
    await agent.post('/api/v1/auth/signup').send(user)

    const logoutRes = await agent.post('/api/v1/auth/logout')
    expect(logoutRes.status).toBe(204)

    const setCookie = (logoutRes.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) =>
      c.startsWith('connect.sid='),
    )
    expect(setCookie).toBeDefined()
    expect(setCookie).toMatch(/connect\.sid=;/)

    const meRes = await agent.get('/api/v1/auth/me')
    expect(meRes.status).toBe(401)
  })
})

describe('missing vs wrong password', () => {
  it('returns the same status and body for a nonexistent email and a wrong password on a real one', async () => {
    const user = nextUser()
    await request(app).post('/api/v1/auth/signup').send(user)

    const wrongPassword = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'definitely not it' })

    const nonexistentEmail = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: `no-such-user-${Date.now()}@example.com`, password: 'definitely not it' })

    expect(wrongPassword.status).toBe(nonexistentEmail.status)
    expect(wrongPassword.status).toBe(401)
    expect(wrongPassword.body).toEqual(nonexistentEmail.body)
  })
})

describe('session regeneration invalidates the old session id', () => {
  it('rejects the pre-login cookie once a new session has replaced it', async () => {
    const userA = nextUser()
    const agent = request.agent(app)

    const signupRes = await agent.post('/api/v1/auth/signup').send(userA)
    const oldCookie = (signupRes.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('connect.sid='),
    )!.split(';')[0]

    // Login again as the same user — regenerate() replaces the session,
    // and the old session row is destroyed, not just superseded in the
    // store.
    await agent.post('/api/v1/auth/login').send(userA)

    const usingOldCookie = await request(app).get('/api/v1/auth/me').set('Cookie', oldCookie)
    expect(usingOldCookie.status).toBe(401)

    const usingNewCookie = await agent.get('/api/v1/auth/me')
    expect(usingNewCookie.status).toBe(200)
  })
})

describe('rate limiting behind a trusted reverse proxy', () => {
  const PROD_CLIENT_ORIGIN = 'https://incidentops-client.example-test.com'
  const originalNodeEnv = process.env.NODE_ENV
  const originalClientOrigins = process.env.CLIENT_ORIGINS

  beforeEach(() => {
    process.env.NODE_ENV = 'production'
    process.env.CLIENT_ORIGINS = PROD_CLIENT_ORIGIN
  })

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv
    if (originalClientOrigins === undefined) delete process.env.CLIENT_ORIGINS
    else process.env.CLIENT_ORIGINS = originalClientOrigins
  })

  it('keys the rate limit by the resolved client IP, not the shared proxy socket, and ignores client-prepended X-Forwarded-For entries', async () => {
    const prodApp = createApp()
    const email = `trust-proxy-${Date.now()}@example.com`
    const maxAttempts = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10)

    const attempt = (xForwardedFor: string) =>
      request(prodApp)
        .post('/api/v1/auth/login')
        .set('Origin', PROD_CLIENT_ORIGIN)
        .set('X-Forwarded-For', xForwardedFor)
        .send({ email, password: 'wrong password entirely' })

    // Every one of these arrives at the real test server from the same
    // loopback socket — with `trust proxy` not resolving req.ip from
    // X-Forwarded-For (app.ts only sets it in production), every request
    // below would land in one shared bucket regardless of claimed IP.
    for (let i = 0; i < maxAttempts; i += 1) {
      const res = await attempt('203.0.113.10')
      expect(res.status).toBe(401)
    }

    // A client prepending extra, fake hops ahead of its real IP (the
    // entry Render's own edge would have appended) must not change which
    // bucket it lands in — only the last (closest-to-us) entry counts
    // with `trust proxy = 1`.
    const spoofedPrefix = await attempt('attacker-fake-hop, 203.0.113.10')
    expect(spoofedPrefix.status).toBe(429)

    // A different real client IP, same email, must not already be
    // blocked just because the first IP exhausted its budget.
    const otherClient = await attempt('203.0.113.20')
    expect(otherClient.status).toBe(401)
  })
})

describe('Origin check cannot be bypassed via Referer', () => {
  const PROD_CLIENT_ORIGIN = 'https://incidentops-client.example-test.com'
  const originalNodeEnv = process.env.NODE_ENV
  const originalClientOrigins = process.env.CLIENT_ORIGINS

  beforeEach(() => {
    process.env.NODE_ENV = 'production'
    process.env.CLIENT_ORIGINS = PROD_CLIENT_ORIGIN
  })

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv
    if (originalClientOrigins === undefined) delete process.env.CLIENT_ORIGINS
    else process.env.CLIENT_ORIGINS = originalClientOrigins
  })

  it('rejects a disallowed Origin even when Referer matches the allowlist', async () => {
    const prodApp = createApp()
    const res = await request(prodApp)
      .post('/api/v1/auth/signup')
      .set('Origin', 'https://evil.example.com')
      .set('Referer', `${PROD_CLIENT_ORIGIN}/some-page`)
      .send(nextUser())
    expect(res.status).toBe(403)
  })

  it('allows Referer to stand in for Origin only when its origin itself matches the allowlist', async () => {
    const prodApp = createApp()
    const allowed = await request(prodApp)
      .post('/api/v1/auth/signup')
      .set('Referer', `${PROD_CLIENT_ORIGIN}/some-page`)
      .send(nextUser())
    expect(allowed.status).toBe(201)

    const disallowed = await request(prodApp)
      .post('/api/v1/auth/signup')
      .set('Referer', 'https://evil.example.com/some-page')
      .send(nextUser())
    expect(disallowed.status).toBe(403)
  })
})
