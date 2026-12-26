import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: ['./vitest.setup.ts'],
    // Every test file's `beforeEach` wipes all rows in the shared test
    // database (users/teams/incidents/...). Vitest's default is to run
    // separate test files in parallel workers — fine when each file has
    // its own isolated state, but a real correctness problem here: two
    // files running concurrently against the same physical database
    // would wipe data out from under each other mid-test.
    fileParallelism: false,
  },
})
