import { test, expect } from '@playwright/test'
import { assertLocalDatabase } from './helpers/testDb'

// No browser needed — this exercises the guard function directly. It's
// the thing standing between this test-only helper and ever running an
// INSERT against a hosted database, so it gets its own direct test
// rather than only being exercised incidentally by the tests that use it
// against a real local Postgres.
test('testDb guard rejects a Supabase-style hosted connection string without leaking the password', () => {
  const hosted = 'postgresql://postgres:super-secret-password@db.abcdefghijkl.supabase.co:5432/postgres'
  let thrown: unknown
  try {
    assertLocalDatabase(hosted)
  } catch (err) {
    thrown = err
  }
  expect(thrown).toBeInstanceOf(Error)
  expect((thrown as Error).message).not.toContain('super-secret-password')
  expect((thrown as Error).message).not.toContain(hosted)
})

test('testDb guard rejects a pooler-style hosted hostname', () => {
  const hosted = 'postgresql://postgres:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres'
  expect(() => assertLocalDatabase(hosted)).toThrow()
})

test('testDb guard rejects an unset connection string', () => {
  expect(() => assertLocalDatabase(undefined)).toThrow(/DATABASE_URL is not set/)
})

test('testDb guard rejects an unparseable connection string', () => {
  expect(() => assertLocalDatabase('not a url')).toThrow(/not a parseable connection string/)
})

test('testDb guard accepts a local Postgres connection string', () => {
  expect(() =>
    assertLocalDatabase('postgresql://postgres:postgres@localhost:5432/incidentops'),
  ).not.toThrow()
  expect(() =>
    assertLocalDatabase('postgresql://postgres:postgres@127.0.0.1:5432/incidentops'),
  ).not.toThrow()
})
