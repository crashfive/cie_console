# CIE Console — Phase 1

Node.js backend that replaces the v2.15.2 hardcoded JavaScript arrays with a
real REST API over SQL Server 2019 Express. The UI is byte-for-byte identical
to the prototype; every page reads from `/api/*` endpoints instead of inline
data. Auth, real WinRM dispatch, real package scans, and real rollbacks are
explicitly deferred to Phases 2–4.

See `CIE_Console_Phase1_Plan.md` for the full contract.

## Scaffold status

This branch is the pre-install scaffold — everything compiles into `npm ci`
once the dependency approvals land. `npm install` has **not** been run; the
version strings in `package.json` for packages still pending exact-version
lock are placeholders (`0.0.0-REPLACE-AT-INSTALL`) and must be overwritten
with real pinned versions before install.

## Install on SRV-01

1. Install **Node.js 24 LTS ("Krypton")** and **SQL Server 2019 Express**.
2. Clone this repository to `C:\AppManager`.
3. Before `npm install`, replace every `0.0.0-REPLACE-AT-INSTALL` in
   `package.json` with the exact version resolved for approval. Commit both
   `package.json` and the resulting `package-lock.json`.
4. Install dependencies with a clean, reproducible install:
   ```powershell
   npm ci
   npm run sbom    # writes sbom.json; commit this too
   ```
5. Create the database and schema:
   ```powershell
   sqlcmd -S .\SQLEXPRESS -E -Q "IF DB_ID('CIEConsole') IS NULL CREATE DATABASE CIEConsole;"
   sqlcmd -S .\SQLEXPRESS -d CIEConsole -E -i src\db\schema.sql
   ```
6. Seed the reference data from the v2.15.2 HTML:
   ```powershell
   node src\db\seed.js
   ```
7. Copy `.env.example` to `.env` and edit secrets/overrides. Do **not** commit
   `.env`.
8. Start under PM2:
   ```powershell
   pm2 start server.js --name cie-console
   pm2 save
   pm2-startup install
   ```
9. Configure IIS:
   - Install URL Rewrite 2.1+ and Application Request Routing 3.0+; enable
     proxy in ARR server settings.
   - Create an IIS site (or application under an existing site) whose content
     path points at `C:\AppManager\public`. IIS will load `public\web.config`.
   - Bind the site to HTTPS with a valid cert for `srv-01.corp.local`.
10. Browse to `https://srv-01.corp.local/appmanager/`.

## Directory layout

```
.
├── server.js                 Express app entrypoint
├── config.js                 Non-secret config (paths, ports, pool sizes)
├── package.json              Pinned dependencies (approval artifact)
├── public/
│   ├── app.html              v2.15.2 UI, unchanged visually
│   └── web.config            IIS reverse-proxy + SSE buffering rules
├── src/
│   ├── db/
│   │   ├── pool.js           mssql connection pool singleton
│   │   ├── schema.sql        CREATE TABLE + indexes
│   │   ├── seed.js           One-time seed from HTML's hardcoded arrays
│   │   └── migrations/       Numbered .sql files for future schema changes
│   ├── routes/               API handlers (assets, groups, packages, …)
│   ├── middleware/           requestLogger, errorHandler
│   └── lib/                  logger (winston), eventBus (SSE)
├── scripts/
│   └── setup.js              First-time setup helper (future phases)
├── logs/                     winston file transports land here
└── sessions/                 Reserved (express-session uses DB in Phase 1)
```

## API surface (Phase 1)

All endpoints return JSON. No auth — Phase 1 runs wide-open on an isolated
sandbox; Phase 2 adds AD-backed authentication without changing signatures.

| Method | Path | Notes |
|---|---|---|
| `GET`    | `/api/health` | Server + DB status |
| `GET`    | `/api/assets` | Filters: `status`, `os`, `search` |
| `GET`    | `/api/assets/:id` | Asset + installed apps |
| `POST`   | `/api/assets/scan` | Mock inventory scan with SSE progress |
| `GET`    | `/api/groups` | With manual member counts |
| `GET`    | `/api/groups/:id` | Group + manual members |
| `POST`   | `/api/groups` | Create |
| `PUT`    | `/api/groups/:id` | Update |
| `DELETE` | `/api/groups/:id` | Delete |
| `GET`    | `/api/packages` | Filters: `status`, `category`, `search` |
| `POST`   | `/api/packages/scan` | Phase 1 stub, logs intent |
| `GET`    | `/api/schedules` | Joined with package name/version |
| `POST`   | `/api/schedules` | Create |
| `DELETE` | `/api/schedules/:id` | Cancel |
| `GET`    | `/api/logs` | Filters: `level`, `category`, `host`, `code`, `since`, `limit` |
| `GET`    | `/api/changelog` | Paginated newest-first |
| `POST`   | `/api/changelog/:id/rollback` | Phase 1 no-op, logs intent |
| `GET`    | `/events` | SSE stream |

Every write endpoint writes a Changelog entry and an ActivityLog entry inside
the same transaction.

## SSE event names

```
scan:progress       per simulated scan step
scan:complete       scan finished
deploy:progress     per simulated deploy step
deploy:complete     deploy finished
log:new             new ActivityLog row (any source)
```

## Acceptance criteria (from the plan)

1. Fresh SRV-01 can install following the written steps above.
2. `https://srv-01.corp.local/appmanager/` renders the v2.15.2 UI unchanged.
3. All page data comes from SQL Server, not hardcoded arrays.
4. Creating/editing/deleting a group persists across server restart.
5. Scheduling a job from the Deploy modal persists across server restart.
6. Triggering a scan streams SSE progress in real time.
7. `npm sbom` output and `package-lock.json` are committed.
