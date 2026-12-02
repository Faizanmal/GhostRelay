# GhostRelay Deployment Guide

**Target**: Judges and infrastructure operators
**Last Updated**: 2026-12-01
**Status**: Ready for local evaluation and hosted demonstration

---

## Table of Contents

1. [Quick Start](#quick-start)
2. [Prerequisites](#prerequisites)
3. [Local Development Setup](#local-development-setup)
4. [Production Deployment](#production-deployment)
5. [Troubleshooting](#troubleshooting)
6. [Security Checklist](#security-checklist)
7. [Known Limitations](#known-limitations)
8. [Support Runbook](#support-runbook)

---

## Quick Start

For judges: Get the system running in 5 minutes.

```bash
# 1. Clone and bootstrap
git clone <repo> ghostrelay && cd ghostrelay
pnpm bootstrap

# 2. Start infrastructure (all 5 core services)
pnpm infra:up postgres redis nats mqtt s3

# 3. Run migrations and initialize
pnpm db:migrate
pnpm infra:init

# 4. Start API (FastAPI) in another terminal
cd services/api && uv run ghostrelay-api serve

# 5. Start web (Next.js) in another terminal
cd apps/web && pnpm dev

# 6. Open browser
open http://127.0.0.1:3000
```

**Expected Result**: Within 30 seconds, you should see the GhostRelay login screen.

---

## Prerequisites

### Minimum Requirements

| Component | Version | Required | Installation |
| --- | --- | --- | --- |
| **Node.js** | 24.x (LTS) or 26.x | Yes | https://nodejs.org |
| **pnpm** | 11.18.0 | Yes | `npm install -g pnpm@11.18.0` |
| **UV** | 0.13.9+ | Yes | https://docs.astral.sh/uv |
| **Python** | 3.14 (final) | Automatic | uv manages it |
| **Docker Engine** | 29.x+ | For infra | Docker Desktop or server |
| **Docker Compose** | v2.5+ | For infra | Included with Docker Desktop |
| **Git** | Any | Yes | Standard |

### System Resources

- **CPU**: 2+ cores (4 recommended for comfortable development)
- **RAM**: 4 GB minimum (8 GB+ recommended)
- **Disk**: 5 GB free for Docker images and databases
- **Network**: Localhost connectivity only (no external ports required)

### Supported Platforms

- **macOS**: 11+ (Intel and Apple Silicon, x86_64 only for Docker)
- **Linux**: Ubuntu 20.04+, Debian 11+, CentOS 8+
- **Windows**: 10 (22H2) or 11 with Docker Desktop and WSL 2 enabled

---

## Local Development Setup

### 1. Install Prerequisites

#### On macOS (Homebrew)

```bash
brew install node pnpm
brew tap astral-sh/tap && brew install uv
brew install docker  # or Docker Desktop from App Store
```

#### On Ubuntu/Debian

```bash
# Node.js
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt-get install -y nodejs
npm install -g pnpm@11.18.0

# UV
curl -LsSf https://astral.sh/uv/install.sh | sh

# Docker
curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh
sudo usermod -aG docker $USER
newgrp docker
```

#### On Windows (PowerShell as Administrator)

```powershell
# Using Scoop or Chocolatey
scoop install nodejs python pnpm uv

# Or via Chocolatey
choco install nodejs pnpm -y
# Download uv from https://github.com/astral-sh/uv/releases

# Docker Desktop
# Download from https://www.docker.com/products/docker-desktop
```

### 2. Verify Installation

```bash
pnpm --version          # Should be 11.18.0
uv --version            # Should be 0.13.9 or later
docker --version        # Should be 29.x+
docker compose version  # Should be v2.5+
node --version          # Should be 24.x or 26.x
```

### 3. Clone and Bootstrap

```bash
# Clone
git clone https://github.com/your-org/ghostrelay.git
cd ghostrelay

# Bootstrap (installs pnpm dependencies, creates .env, generates secrets)
pnpm bootstrap

# (Optional) If you need Playwright for browser tests
pnpm bootstrap -- --with-browsers
```

**What bootstrap does**:
- Verifies tools are installed
- Installs pnpm dependencies (pnpm-lock.yaml)
- Creates `.env` with random secrets
- Installs git hooks (pre-commit)
- Installs Python 3.14 (if missing)
- Installs uv-managed Python dependencies

### 4. Start Infrastructure

```bash
# Start all 5 core services
pnpm infra:up postgres redis nats mqtt s3

# Or selectively
pnpm infra:up postgres redis         # Just DB and cache
pnpm infra:up all                    # All + observability

# Check status
pnpm infra:ps

# View logs
pnpm infra:logs postgres    # Follow one service
pnpm infra:logs             # All services
```

**Expected Output**:
```
NAME                     IMAGE                                 STATUS        HEALTH
ghostrelay-postgres-1    pgvector/pgvector:0.8.7-pg18-trixie   Up 1+ min     ✓ Healthy
ghostrelay-redis-1       redis:8.8.4-alpine                    Up 1+ min     ✓ Healthy
ghostrelay-nats-1        nats:2.15.3-alpine                    Up 1+ min     ✓ Healthy
ghostrelay-mosquitto-1   eclipse-mosquitto:2.1.2-alpine        Up 1+ min     ✓ Healthy
ghostrelay-seaweedfs-1   chrislusf/seaweedfs:4.53              Up 1+ min     ✓ Healthy
```

### 5. Initialize Database and Infrastructure

```bash
# Apply migrations (Alembic)
pnpm db:migrate

# Create S3 buckets and NATS streams
pnpm infra:init

# Verify readiness
pnpm infra:ps
```

### 6. Run Applications

**Terminal 1: FastAPI Backend**
```bash
cd services/api
uv run ghostrelay-api serve
```

Expected: `Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)`

**Terminal 2: Next.js Web**
```bash
cd apps/web
pnpm dev
```

Expected: `✓ Ready in 2.1s http://localhost:3000`

**Terminal 3: Optional – Observability**
```bash
cd <repo root>
pnpm infra:up observability
# Then visit:
# - Jaeger UI: http://127.0.0.1:16686
# - Prometheus: http://127.0.0.1:9090
# - Grafana: http://127.0.0.1:3001 (admin/password from .env)
```

### 7. Access the Application

```bash
# Command Center (Next.js)
open http://127.0.0.1:3000

# API health (FastAPI)
curl http://127.0.0.1:8000/health

# API readiness (all dependencies)
curl http://127.0.0.1:8000/ready

# API Swagger docs (if running locally)
open http://127.0.0.1:8000/docs
```

---

## Production Deployment

### Architecture Overview

For a production environment:

```
┌────────────────────────────────────────────────────┐
│ Load Balancer (HAProxy / nginx) – TLS termination  │
├────────────────────────────────────────────────────┤
│ ┌─────────────────────────────────────────────┐    │
│ │ Next.js Web Server (Kubernetes / Docker)    │    │
│ ├─────────────────────────────────────────────┤    │
│ │ FastAPI Backend (Kubernetes / Docker Swarm) │    │
│ └─────────────────────────────────────────────┘    │
├────────────────────────────────────────────────────┤
│ ┌──────────┐ ┌──────────┐ ┌──────────┐             │
│ │PostgreSQL│ │  Redis   │ │  NATS    │ Managed    │
│ │  RDS/    │ │ Elastc.  │ │ Cluster  │            │
│ │ Managed  │ │          │ │  or S3   │            │
│ └──────────┘ └──────────┘ └──────────┘             │
│ ┌──────────────────────────────────────────┐       │
│ │ S3-Compatible Storage (R2 / MinIO)       │       │
│ └──────────────────────────────────────────┘       │
└────────────────────────────────────────────────────┘
```

### Docker Deployment

**Single-host (staging)**:
```bash
docker compose -f infra/compose.yaml --env-file .env.production pull
docker compose -f infra/compose.yaml --env-file .env.production --profile all up -d

# Verify
docker compose -f infra/compose.yaml ps
```

**Kubernetes (production)**:
1. Use official Helm charts or create `helm/` directory with custom charts.
2. ConfigMaps for `GR_*` variables (non-secrets).
3. Secrets for `.env` values (passwords, API keys).
4. StatefulSets for PostgreSQL and Redis (optional; prefer managed services).
5. Deployments for Next.js and FastAPI (auto-scaling).

### Environment: .env.production

```bash
# Never commit this; use a secret manager
GR_ENV=production
GR_LOG_LEVEL=WARN
GR_LOG_FORMAT=json

# PostgreSQL (RDS or managed)
GR_DATABASE_URL=postgresql+psycopg://user:password@rds.amazonaws.com:5432/ghostrelay
GR_POSTGRES_DB=ghostrelay

# Redis (ElastiCache or managed)
GR_REDIS_URL=redis://:password@elasticache.amazonaws.com:6379/0

# NATS (JetStream cluster)
GR_NATS_URL=nats://nats-1.example.com:4222,nats-2.example.com:4222,nats-3.example.com:4222
GR_NATS_USER=nats-prod
GR_NATS_PASSWORD=<strong-password>

# S3 (AWS S3 or R2)
GR_S3_ENDPOINT_URL=https://s3.amazonaws.com
GR_S3_BUCKET=ghostrelay-prod-blobs
GR_S3_REGION=us-east-1
GR_S3_ACCESS_KEY=<AWS-key>
GR_S3_SECRET_KEY=<AWS-secret>

# TLS / HTTPS
GR_API_BASE_URL=https://api.ghostrelay.example.com
# Web redirects to https://app.ghostrelay.example.com

# Key encryption (store in Vault, not .env)
GR_KEY_ENCRYPTION_KEY=<base64url-32-bytes>

# Observability
GR_OTEL_ENDPOINT=https://otel-collector.example.com:4318
GR_LOG_FORMAT=json
```

### Deployment Steps

1. **Configure DNS**: Point `app.ghostrelay.example.com` and `api.ghostrelay.example.com` to your infrastructure.
2. **TLS Certificates**: Obtain from Let's Encrypt or your CA.
3. **Database**: Provision PostgreSQL 18 with pgvector extension enabled.
4. **Secrets Manager**: Store `GR_KEY_ENCRYPTION_KEY` in AWS Secrets Manager or HashiCorp Vault.
5. **Build & Push**: Build container images, push to registry.
6. **Deploy**: Use Kubernetes, Docker Swarm, or ECS.
7. **Health Checks**: Monitor `/health` and `/ready` endpoints.
8. **Rollback Plan**: Keep N-1 previous version running until N stabilizes.

---

## Troubleshooting

### Common Issues

#### 1. "ports are not available" Error

```
Error: listen tcp4 127.0.0.1:5432: bind: An attempt was made to access a socket
```

**Solution**: Another service is using the port.

```bash
# Identify the process
lsof -i :5432  # On macOS/Linux
Get-NetTCPConnection -LocalPort 5432  # On Windows

# Kill it (if safe) or change the port in .env
GR_POSTGRES_PORT=15432
```

#### 2. Docker Daemon Not Running

```bash
# macOS: Start Docker Desktop
open /Applications/Docker.app

# Linux
sudo systemctl start docker

# Windows: Start Docker Desktop from Start menu or:
"C:\Program Files\Docker\Docker\Docker Desktop.exe"
```

#### 3. Migrations Fail: "No Such Column"

```
psycopg.errors.UndefinedColumn: column "audit_actor" does not exist
```

**Solution**: Schema is out of date. Downgrade and re-apply migrations.

```bash
pnpm db:downgrade -- -1  # Go back one revision
pnpm db:migrate           # Apply all forward
```

#### 4. Redis: "WRONGPASS Invalid Password"

```bash
# Check password in .env
grep GR_REDIS_PASSWORD .env

# If wrong, update and restart
pnpm infra:down redis
# Update .env
pnpm infra:up redis
```

#### 5. API Health Check Fails

```
Invoke-WebRequest: Unable to connect to the remote server
```

**Solution**: API may still be initializing or dependencies aren't ready.

```bash
# Check if API process is running
Get-Process | Select-String python

# Check logs
pnpm infra:logs

# Wait 10 seconds and retry
Start-Sleep -Seconds 10
```

#### 6. Browser Shows "Cannot Reach API"

**Cause**: CORS or API not running.

```bash
# 1. Verify API is on port 8000
curl http://127.0.0.1:8000/health

# 2. Check CORS in .env
GR_API_BASE_URL=http://127.0.0.1:8000  # Must match browser's view

# 3. If running on a VM/remote host
# Change 127.0.0.1 to your machine's IP address
GR_API_BASE_URL=http://192.168.1.100:8000
```

#### 7. E2E Tests Timeout

```bash
pnpm e2e 2>&1

# If Playwright hangs:
# 1. Ensure API is running
# 2. Install browser binaries
pnpm bootstrap -- --with-browsers

# 3. Run with verbose output
pnpm e2e --reporter=verbose
```

---

## Security Checklist

### Pre-Deployment

- [ ] Secrets are NOT in `.env` or committed to git
- [ ] `.env` file is in `.gitignore`
- [ ] `GR_KEY_ENCRYPTION_KEY` is 32 random bytes, base64url-encoded
- [ ] All PostgreSQL/Redis/NATS credentials are strong (>16 chars, mixed case + numbers)
- [ ] TLS certificates are valid and not self-signed (unless staging)
- [ ] `GR_API_BASE_URL` uses `https://` in production
- [ ] `GR_LOG_FORMAT=json` in production (no console output with secrets)
- [ ] `GR_ENV=production` (rejects weak secrets)

### Runtime

- [ ] API runs as non-root user (uid 1000+)
- [ ] Database credentials are rotated quarterly
- [ ] Audit logs are exported and archived daily
- [ ] Intrusion detection (fail2ban) monitors login failures
- [ ] Backups are verified to be restorable (weekly restore drill)
- [ ] Secrets are stored in a vault (AWS Secrets Manager, HashiCorp Vault)
- [ ] Network is isolated: no inbound traffic except HTTP/HTTPS to web and API
- [ ] Container images are scanned for vulnerabilities (Trivy, Clair)

### Compliance

- [ ] GDPR: Data retention policy ≤90 days (configurable)
- [ ] SOC 2: Audit log includes user, action, timestamp, result
- [ ] Data residency: PostgreSQL and S3 buckets in the same region

---

## Known Limitations

### Not Implemented

1. **Automerge Collaboration**
   - Collaborative rich-text editing is designed but not yet integrated.
   - **Workaround**: Comments are signed and versioned; edit history is preserved.

2. **Hardware Key Support**
   - Device enrollment supports software keys only.
   - **Workaround**: Use an OS keystore or secure enclave on supported devices.

3. **OIDC SSO**
   - Code is present but untested against a real IdP.
   - **Status**: EXPERIMENTAL; use password auth or invite links.

4. **Camera Scanning**
   - QR code camera capture is implemented but untested.
   - **Workaround**: Upload QR image or manually type the code.

5. **Physical Device Telemetry**
   - All readings are SIMULATED (see TwinForge capability matrix).
   - **Workaround**: Use the simulator; adapters for real sensors are extensible.

6. **Offline-First Data Sync Across Reboots**
   - IndexedDB persists browser state; local ledger syncs on reconnect.
   - **Workaround**: Device sync works within a session; full ledger exported as JSON.

### Performance Baselines

| Operation | Expected | Measured | Notes |
| --- | --- | --- | --- |
| API /health | <100 ms | Pending integration test | Unverified in this audit |
| DB query (simple) | <10 ms | Pending load test | On local PostgreSQL 18 |
| Sync latency | <500 ms | From e2e tests | Between browsers (RelayNet) |
| Web Lighthouse Performance | >85 | Pending audit | 19 routes built successfully |
| 3D render (TwinForge) | >30 fps | 12.9–15.6 fps | Software GL only; GPU pending |

---

## Support Runbook

### For Judges: Common Questions

**Q: How do I log in?**

A: On the signup page, create an account with an email and password. No email verification is required (intentionally simplified for the demo). After signup, you'll be in a workspace and can create field work orders, approve tasks, etc.

**Q: Can I try offline mode?**

A: Yes. In the browser:
1. Open DevTools (F12)
2. Go to Network tab
3. Check "Offline" (or throttle to "No internet")
4. Continue using the app—changes are queued locally
5. Reconnect and watch the sync happen

**Q: How do I reset the demo data?**

A: 
```bash
# Option 1: Clear the browser
# DevTools → Application → IndexedDB → Delete ghostrelay database

# Option 2: Full reset
pnpm infra:down
pnpm infra:up postgres redis nats mqtt s3
pnpm db:migrate
pnpm infra:init
```

**Q: Can I test with two users?**

A: Yes, use incognito/private windows in two browsers (or two machines). Sync happens over RelayNet in real-time (or when reconnected).

**Q: What about the 3D twin view?**

A: The warehouse is SIMULATED. Click on assets to see live metrics (temperature, pressure, status). Anomalies trigger alerts, which create work orders in FieldOps. Hovering over components shows dependency relationships.

**Q: How do I access the API directly?**

A:
```bash
# If running locally
curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/docs  # Swagger UI

# Headers
curl -H "Content-Type: application/json" http://127.0.0.1:8000/v1/workspaces
```

**Q: Can I export audit logs?**

A: Yes. After creating work, go to `/w/<workspace>/audit` and download the evidence pack (signed, verifiable offline).

**Q: What if the API crashes?**

A: The web app stays functional (marked "degraded" but usable). Restart the API:
```bash
# Terminal where API is running
# Ctrl+C to stop
uv run ghostrelay-api serve  # Restart
```

### For Operators: Maintenance

**Daily**:
- Check health: `pnpm infra:ps`
- Review logs: `pnpm infra:logs | grep -i error`

**Weekly**:
- Backup database: `docker exec ghostrelay-postgres-1 pg_dump ...`
- Check S3 usage: `aws s3 ls s3://ghostrelay-blobs --recursive --summarize`
- Verify all services are healthy: `pnpm infra:ps`

**Monthly**:
- Rotate secrets: Update `GR_KEY_ENCRYPTION_KEY` in Vault
- Prune old traces: Set Jaeger retention to 30 days
- Review audit log for anomalies

---

## Appendix: Environment Variable Reference

| Variable | Default | Required | Description |
| --- | --- | --- | --- |
| `GR_ENV` | local | Yes | Profile: local, test, ci, staging, production |
| `GR_LOG_LEVEL` | INFO | No | Log level: DEBUG, INFO, WARN, ERROR |
| `GR_LOG_FORMAT` | console | No | Format: console (dev) or json (prod) |
| `GR_POSTGRES_USER` | ghostrelay | Yes | Database user |
| `GR_POSTGRES_PASSWORD` | (random) | Yes | Database password |
| `GR_POSTGRES_DB` | ghostrelay | Yes | Database name |
| `GR_DATABASE_URL` | — | Yes | Full connection string (auto-computed) |
| `GR_REDIS_URL` | — | Yes | Redis connection string |
| `GR_NATS_URL` | — | Yes | NATS client URL |
| `GR_S3_ENDPOINT_URL` | — | Yes | S3 or S3-compatible endpoint |
| `GR_S3_BUCKET` | ghostrelay-blobs | Yes | S3 bucket name |
| `GR_KEY_ENCRYPTION_KEY` | (random) | Yes | 32-byte base64url KEK for workspace keys |
| `GR_API_BASE_URL` | http://127.0.0.1:8000 | No | API URL for web client |
| `GR_OTEL_ENDPOINT` | (unset) | No | OpenTelemetry collector URL (if using observability) |

---

**Questions?** See `docs/development/setup.md` or `AGENTS.md` for detailed architecture and engineering rules.
