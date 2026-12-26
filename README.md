# IncidentOps

A small incident management tool for teams to track outages in real time.

## What it does

- Teams create incidents when something breaks
- Responders claim roles and post updates to a timeline as things happen
- Everyone watching sees updates live, no refreshing
- Incidents get resolved and follow-up actions get tracked

## Why

Most incident tools are either too heavy (PagerDuty, big Slack integrations) or
just a spreadsheet. This is a smaller, focused version that only does the
timeline + roles + live updates part.

## Live demo

- App: https://incidentops-client.onrender.com
- API: https://incidentops-api-1o19.onrender.com

Demo login: `demo@example.com` / `demo password 123` (or sign up your own
account and create a team). Both services are on free-tier hosting and spin
down after inactivity, so the first request after a while may take ~30s to
wake up.

## Stack

- React + Vite + TypeScript (frontend)
- Node.js + Express + Prisma (backend API)
- PostgreSQL (database)

## Status

Core workflow is deployed and working end to end: sign up, create a team,
report an incident, change its status, see it persist — all backed by a
real hosted Postgres database. See [Live demo](#live-demo) above.

## Running locally

Requires a local PostgreSQL instance.

### 1. Database

Create a database and a role for the app to use, then create a second
database for Prisma's shadow database (used only for generating migrations):

```sql
CREATE ROLE incidentops_app WITH LOGIN PASSWORD 'choose-a-password';
CREATE DATABASE incidentops OWNER incidentops_app;
CREATE DATABASE incidentops_shadow OWNER postgres;
```

### 2. Server

```
cd server
npm install
cp .env.example .env   # fill in DATABASE_URL, SHADOW_DATABASE_URL, SESSION_SECRET
npx prisma migrate deploy
npm run seed            # creates a demo user + team + sample incident
npm run dev              # http://localhost:4000
```

Demo login after seeding: `demo@example.com` / `demo password 123`.

### 3. Client

```
cd client
npm install
cp .env.example .env    # defaults to http://localhost:4000, change if needed
npm run dev              # http://localhost:5173
```

### Running tests

The server has its own test database — see `server/.env.example` for the
shape, point `DATABASE_URL` in `server/.env.test` at a separate database
before running:

```
cd server
npm test
```

There's also an end-to-end suite covering real-time updates across two
browser windows (comment/role-claim/delete propagation, and reconnect
catch-up after a dropped connection). It starts the client and server
for you, so just make sure your local Postgres (and `server/.env`) are
set up first:

```
cd e2e
npm install
npm test
```
