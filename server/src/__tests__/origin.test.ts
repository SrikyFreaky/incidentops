import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createApp } from '../app'
import { prisma } from '../db'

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
function nextSignupBody() {
  userCounter += 1
  return {
    email: `origin-test-${userCounter}@example.com`,
    password: 'correct horse battery staple',
    displayName: `Origin Tester ${userCounter}`,
  }
}

describe('CORS + Origin allowlist (outside production)', () => {
  it('allows a credentialed request with no Origin header (non-browser client)', async () => {
    const app = createApp()
    const res = await request(app).post('/api/v1/auth/signup').send(nextSignupBody())
    expect(res.status).toBe(201)
  })

  it('allows a credentialed request from the trusted local dev origin', async () => {
    const app = createApp()
    const res = await request(app)
      .post('/api/v1/auth/signup')
      .set('Origin', 'http://localhost:5173')
      .send(nextSignupBody())
    expect(res.status).toBe(201)
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173')
  })

  it('blocks CORS for a disallowed origin', async () => {
    const app = createApp()
    const res = await request(app)
      .post('/api/v1/auth/signup')
      .set('Origin', 'https://evil.example.com')
      .send(nextSignupBody())
    expect(res.status).toBe(403)
  })
})

describe('CORS + Origin allowlist (production)', () => {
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

  it('fails closed at startup when CLIENT_ORIGINS is unset', () => {
    delete process.env.CLIENT_ORIGINS
    expect(() => createApp()).toThrow(/CLIENT_ORIGINS/)
  })

  it('allows a credentialed mutation from the allowed production origin', async () => {
    const app = createApp()
    const res = await request(app)
      .post('/api/v1/auth/signup')
      .set('Origin', PROD_CLIENT_ORIGIN)
      .send(nextSignupBody())
    expect(res.status).toBe(201)
  })

  it('rejects a mutation from a disallowed origin with 403', async () => {
    const app = createApp()
    const res = await request(app)
      .post('/api/v1/auth/signup')
      .set('Origin', 'https://evil.example.com')
      .send(nextSignupBody())
    expect(res.status).toBe(403)
  })

  it('rejects a mutation with no Origin or Referer header at all', async () => {
    const app = createApp()
    const res = await request(app).post('/api/v1/auth/signup').send(nextSignupBody())
    expect(res.status).toBe(403)
  })

  it('still allows a non-mutating request (health check) with no Origin header', async () => {
    const app = createApp()
    const res = await request(app).get('/health')
    expect(res.status).toBe(200)
  })

  it('allows the SSE stream endpoint (a GET) for the allowed client origin', async () => {
    const app = createApp()
    const agent = request.agent(app)
    const signupBody = nextSignupBody()
    await agent.post('/api/v1/auth/signup').set('Origin', PROD_CLIENT_ORIGIN).send(signupBody)
    const teamRes = await agent
      .post('/api/v1/teams')
      .set('Origin', PROD_CLIENT_ORIGIN)
      .send({ name: 'Origin Prod Team' })
    const incidentRes = await agent
      .post(`/api/v1/teams/${teamRes.body.id}/incidents`)
      .set('Origin', PROD_CLIENT_ORIGIN)
      .send({ title: 'Prod origin incident', description: '', severity: 'low' })

    // The stream endpoint itself is a GET (not a mutating method), so the
    // Origin check doesn't gate it — only CORS does, which allows it for
    // the configured client origin. We don't keep the connection open
    // here (that's covered end-to-end in stream.test.ts); just confirm
    // the request isn't rejected by the CORS/Origin layer.
    const res = await agent
      .get(`/api/v1/teams/${teamRes.body.id}/incidents/${incidentRes.body.id}/stream`)
      .set('Origin', PROD_CLIENT_ORIGIN)
      .buffer(false)
      .parse((streamRes, callback) => {
        streamRes.destroy()
        callback(null, undefined)
      })
    expect(res.status).toBe(200)
  })
})
