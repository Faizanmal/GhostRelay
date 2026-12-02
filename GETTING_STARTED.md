# Getting Started with GhostRelay

> Bootstrap a local GhostRelay environment in 10 minutes. Then explore offline mode, sync behavior, and audit trails.

**Table of Contents:**
1. [Requirements](#requirements)
2. [Quick Start (10 min)](#quick-start-10-min)
3. [Troubleshooting](#troubleshooting)
4. [Next Steps](#next-steps)

---

## Requirements

| Tool | Min Version | Why |
| --- | --- | --- |
| **Node.js** | 24 | Runtime for Turbo, build tools, Edge node |
| **pnpm** | 11 | Monorepo package manager (faster than npm) |
| **Docker** | 20 | Infrastructure: Postgres, Redis, NATS, S3 |
| **uv** | 0.13.9 | Python dependency manager (fast, deterministic) |
| **Git** | any | Clone & commits |

**Check what you have:**

```bash
node --version    # Expect 26.x (or ≥24)
pnpm --version    # Expect 11.x
docker --version  # Expect 20.10+
uv --version      # Expect 0.13.9+
```

**Don't have them?**

- **Node:** Download from https://nodejs.org/ (LTS 26 recommended)
- **pnpm:** `npm install -g pnpm@11`
- **Docker:** https://www.docker.com/products/docker-desktop/
- **uv:** `curl -LsSf https://astral.sh/uv/install.sh | sh` (or download from GitHub releases)

---

## Quick Start (10 min)

### Step 1: Clone the repo

```bash
git clone https://github.com/ghostrelay/ghostrelay.git
cd ghostrelay
```

### Step 2: Bootstrap (checks tools, generates secrets, installs dependencies)

```bash
pnpm bootstrap
```

**What this does:**
- Checks Node, pnpm, Docker, uv versions
- Creates `.env` with random secrets (never commit this file)
- Installs JavaScript dependencies (`pnpm install`)
- Installs Python dependencies (`uv sync` in services/api/)
- Sets up Git hooks (pre-commit, linting)

**Expected output:**
```
✓ Node 26.x installed
✓ pnpm 11.18.0 installed
✓ Docker available
✓ uv 0.13.9 installed
✓ Dependencies installed
✓ Git hooks configured
Bootstrap complete. Run: pnpm infra:up
```

If `pnpm bootstrap` fails, see [Troubleshooting](#troubleshooting).

### Step 3: Start infrastructure

```bash
pnpm infra:up postgres redis nats
```

**What this does:**
- Starts Docker containers for PostgreSQL, Redis, NATS (via docker-compose)
- Wait ~20 seconds for services to be ready

**To check status:**
```bash
pnpm infra:ps   # Lists running containers
docker logs ghostrelay-postgres  # View logs
```

**To stop later:**
```bash
pnpm infra:down
```

### Step 4: Migrate database

```bash
pnpm db:migrate
```

**What this does:**
- Runs Alembic migrations against PostgreSQL
- Creates tables: users, devices, workspaces, work_orders, tasks, etc.

### Step 5: Initialize infrastructure

```bash
pnpm infra:init
```

**What this does:**
- Creates S3 bucket (via SeaweedFS)
- Creates NATS streams
- Seeds demo data (optional; prompts you)

### Step 6: Start the dev server

```bash
pnpm dev
```

**What this does:**
- Starts Next.js dev server on `http://127.0.0.1:3000`
- Starts FastAPI server on `http://127.0.0.1:8000`
- Rebuilds on file changes

**Expected output:**
```
  ▲ Next.js 16.4.6
  - Local:        http://127.0.0.1:3000
  - Environments: .env

▲ uvicorn running on http://127.0.0.1:8000
INFO: Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
```

### Step 7: Open in browser

Navigate to: **http://127.0.0.1:3000**

**First time:**
1. Sign up with an email and password (or use the demo account if seeds were loaded)
2. Create or join a workspace
3. Enroll a device (browser will generate an Ed25519 key)
4. You're in!

---

## Try These Next

### 🌐 Explore Offline Mode

**Goal:** Create work offline, then sync.

1. In the browser dev tools, open **Network** tab
2. Set to **Offline** mode
3. Navigate to **FieldOps** → **Assets**
4. Create a new asset (name, location, description)
5. Create a work order assigned to yourself
6. Notice the status bar shows "🔴 Offline" and "Unsynced: 2"
7. Go back to **Network** tab, set to **Online**
8. The status changes to "✅ Synced"; the work order appears on other tabs/devices

**What's happening:**
- Changes are written to IndexedDB (local storage)
- When online, RelayNet syncs them to the hub
- Try opening a second browser window in a different profile; you'll see your offline changes appear as they sync

### 🔄 Multi-Device Sync

**Goal:** See real-time sync between two browsers.

1. Open two browser windows (or tabs in incognito mode)
2. In **Window A**, create a work order
3. In **Window B**, watch it appear in real time
4. In **Window B**, approve the work order
5. In **Window A**, the approval appears instantly

**What's happening:**
- Both browsers are connected to the same hub
- Events flow through NATS pub/sub
- The UI updates via WebSocket from the hub

### 🔐 Audit & Evidence

**Goal:** Verify an event's signature and export an evidence pack.

1. Navigate to **Audit & Evidence** tab
2. Find a recent event (e.g., the work order you created)
3. Hover over the event; you'll see **Verify** button
4. Click **Verify** to check the signature and timestamp
5. Click **Export Pack** to download an evidence bundle
6. The bundle is encrypted and can be shared with auditors
7. Auditors can verify offline using: `ghost verify pack.bundle`

**What's happening:**
- Every event is signed with the creating device's Ed25519 private key
- Verification happens locally; no hub needed
- Evidence packs use XChaCha20-Poly1305 encryption with a passphrase

### 🤖 Try a Workflow

**Goal:** Create and execute an approval workflow.

1. Navigate to **Workflows** tab
2. Click **New Workflow** → select a template (e.g., "Incident Response")
3. The designer shows a graph: Incident → Diagnosis → Approval → FieldOps Task
4. Modify inputs if desired
5. Click **Publish** (workflow is now saved)
6. Click **Test Run** to execute with test data
7. When a step reaches **Approval**, you'll see a panel showing:
   - What will happen next
   - Risk level
   - Params hash (tamper-evident ID)
   - **Approve** or **Reject** button
8. Click **Approve** (your browser signs the approval with your device key)
9. The workflow continues; FieldOps generates a work order

**What's happening:**
- Workflows are deterministic; replaying the same events always produces the same plan
- Approvals require human attestation (device key signature)
- No agent can execute an action without approval

### 🌍 Twin Exploration

**Goal:** View a digital twin and inspect telemetry.

1. Navigate to **TwinForge** tab
2. You'll see a 3D/2D view of a demo warehouse (or switch to 2D if 3D is unavailable)
3. Click on a pump or tank
4. Inspector panel shows:
   - Live readings (pressure, temperature, flow)
   - Thresholds and rule status
   - Activity log
5. Click on a threshold rule to see the formula
6. Notice the **SIMULATED** badge on each reading (this telemetry is synthetic for demo)

**What's happening:**
- Telemetry is generated by a deterministic simulator
- Rules (thresholds, EWMA, CUSUM) fire when conditions are met
- Impact analysis traces downstream dependencies
- When offline, the 3D canvas still renders with last-known data

### 🧪 Run Tests

**Goal:** Verify your environment with the full test suite.

```bash
pnpm verify
```

**What this does:**
- Lint (ESLint + Ruff)
- Typecheck (TypeScript strict mode)
- Build (Next.js, Vite, Python)
- Unit tests (Vitest + pytest)
- E2E tests (Playwright)
- Outputs a report to `docs/test-reports/YYYY-MM-DDTHH-MM-SS-verify.md`

**Expected result:** All pass ✓ or failures are documented.

---

## Troubleshooting

### "pnpm bootstrap" fails

**Error:** `Command not found: pnpm`

```bash
# Install pnpm globally
npm install -g pnpm@11
```

**Error:** `Command not found: docker`

```bash
# Install Docker Desktop from https://www.docker.com/products/docker-desktop/
# Then restart the terminal
```

**Error:** `Docker daemon is not running`

```bash
# macOS: Open Docker Desktop app
# Linux: sudo systemctl start docker
# Windows: Start Docker Desktop
```

### "pnpm dev" fails to start

**Error:** `EADDRINUSE: address already in use :::3000`

```bash
# Port 3000 is in use. Kill the process or use a different port:
pnpm dev --port 3001
```

**Error:** `Connection refused: 127.0.0.1:5432`

```bash
# PostgreSQL is not running. Start it:
pnpm infra:up postgres
# Then wait 10 seconds and try again
```

### Tests fail with "Cannot find module"

**Error:** `Cannot find module '@ghostrelay/kernel'`

```bash
# Reinstall dependencies
pnpm install
pnpm lint  # Also run lint to check for import cycles
```

### Browser shows "Offline" but I'm connected

**Solution:** Check the WebSocket connection in Network tab (Dev Tools → Network → WS filter).

If the WebSocket is `closed` or `connecting`, the hub might not be running:

```bash
pnpm infra:ps  # Check if postgres, redis, nats are running
pnpm infra:up postgres redis nats  # Restart them
```

### "Cannot login" / "Signup fails"

**Check logs:**

```bash
# Web logs
docker logs ghostrelay-postgres

# API logs
# (should be visible in the terminal where you ran `pnpm dev`)
```

If the problem persists, reset the database:

```bash
pnpm infra:down
pnpm infra:up postgres redis nats
pnpm db:migrate
pnpm infra:init  # Recreate demo data
```

### Docker runs out of disk space

**Check:**

```bash
docker system df
```

**Clean up:**

```bash
docker system prune -a  # Remove unused images and containers
# WARNING: This will delete all stopped containers and unused images
```

### Python tests fail

**Error:** `ModuleNotFoundError: No module named 'ghostrelay'`

```bash
# Reinstall Python dependencies
cd services/api
uv sync --locked
cd ../..
```

**Error:** `python: command not found`

```bash
# uv should provide Python. Try:
uv python list   # List available Pythons
uv python install 3.14  # Install Python 3.14
```

### Still stuck?

Check the logs and docs:

```bash
# Full verification report
pnpm verify

# Dev setup guide
cat docs/development/setup.md

# Architecture overview
cat docs/architecture/README.md

# Blockers and known issues
cat docs/blockers.md
```

---

## Next Steps

### 1. Read the Architecture

Understand the design and philosophy:

```bash
cat ARCHITECTURE_GUIDE.md
```

### 2. Explore the Code

- **Frontend:** `apps/web/src/` (Next.js, React components)
- **Backend API:** `services/api/` (FastAPI, database models)
- **Kernel:** `packages/kernel/` (Ledger, event sourcing)
- **FieldOps:** `packages/fieldops/` (Domain logic)
- **Sync:** `packages/relaynet/` (Transport, protocol)

### 3. Run an E2E Test

See a real end-to-end scenario:

```bash
pnpm e2e
```

This runs Playwright tests that exercise offline work, sync, and verification.

### 4. Try the CLI

Verify an evidence pack without the web UI:

```bash
# Build the CLI
pnpm --filter @ghostrelay/trustvault build

# Generate a test evidence pack (from tests)
# Then verify it
npx ts-node packages/trustvault/src/cli.ts verify path/to/pack.bundle
```

### 5. Add a Feature

Pick a spec from [`.kiro/specs/`](.kiro/specs/):

1. Read the requirements, design, and tasks
2. Implement a tier-M (must-have) task
3. Write tests
4. Submit a PR

For contribution guidelines, see [`AGENTS.md`](AGENTS.md).

### 6. Deployment

Ready to deploy? See [`docs/architecture/10-deployment.md`](docs/architecture/10-deployment.md) for topologies, containerization, and operations.

---

## Tips & Tricks

### Speed Up Builds

```bash
# Use Turbo's caching (enabled by default)
pnpm build

# Skip tests if you just want to build
pnpm build --filter=@ghostrelay/web
```

### Watch Mode

```bash
# Tests watch
pnpm test -- --watch

# Type checking watch (only TS)
pnpm typecheck --watch
```

### Database Inspection

```bash
# Connect to PostgreSQL
psql -h 127.0.0.1 -U ghostrelay -d ghostrelay
# (password in .env as GR_DATABASE_PASSWORD)

# List tables
\dt

# Run a query
SELECT id, name FROM workspaces LIMIT 5;
```

### S3 Inspection

```bash
# SeaweedFS console
open http://127.0.0.1:8111

# Or use AWS CLI (configure endpoint)
aws s3 --endpoint-url=http://127.0.0.1:8111 ls
```

### View Logs in Real-Time

```bash
# API logs
docker logs -f ghostrelay-api

# PostgreSQL
docker logs -f ghostrelay-postgres
```

---

## What's Next After Setup?

- 📖 [Architecture Guide](ARCHITECTURE_GUIDE.md) — deep dive into design
- 🏗 [Architecture Docs](docs/architecture/README.md) — invariants, state machines, testing
- 🛡 [Threat Model](docs/security/threat-model.md) — security properties and attack surface
- 🧪 [Test Reports](docs/test-reports/) — raw evidence from property tests and E2E runs
- 📋 [Capability Matrix](docs/capability-matrix.md) — what's REAL, SIMULATED, EXPERIMENTAL, UNIMPLEMENTED
- 🚀 [Deployment](docs/architecture/10-deployment.md) — how to run this in production

---

## Questions?

- **For bugs or questions:** Open an issue on GitHub
- **For architecture discussion:** Read the ADRs in [`docs/adr/`](docs/adr/)
- **For testing strategy:** See [`docs/architecture/11-observability-testing.md`](docs/architecture/11-observability-testing.md)

---

**Happy building! 🚀**
