# Deploying GhostRelay on a single VPS

Stack: **Caddy** (automatic HTTPS) → **web** (Next.js) → **api** (FastAPI) → **PostgreSQL 18 + pgvector**, all in Docker Compose. Only ports 80 and 443 are published. Idle memory is about 240 MB (measured locally, `docs/test-reports/2026-12-03-deploy-resources-local.txt`).

What this deployment serves, honestly: sign-in, workspaces, members and devices, audit log, and the Knowledge Hub (lexical search, extractive answers, no AI model) run on the server. Blackout Labs, FieldOps, TwinForge, FlowEngine, GhostMind and the evidence verifier run in the visitor's browser and keep their data there. Redis, NATS, MQTT, S3 and the observability stack are **not** part of this deployment.

Tested before you start (all on a Docker host, from a clean clone, with a self-signed local certificate): image builds, migrations, smoke test, sign-up and Knowledge flow, browser check, backup, restore, restart persistence, failure modes. See `docs/test-reports/2026-12-03-deploy-*`. **Not tested:** a real Let's Encrypt certificate, a real public IP, and a small VM. Section 9 explains how to find out quickly.

Replace `ghostrelay.example.com` below with your host name (for example `ghostrelay.faizanmalik.me`).

---

## 0. What you need

| Item | Requirement |
| --- | --- |
| VM | Ubuntu 24.04 or 26.04, 2 vCPU and **4 GB RAM** (building the web image needs about 2–3 GB; not measured on a small VM), 20 GB disk |
| DNS | An **A record** `ghostrelay` → the VM's public IPv4 (Namecheap → Advanced DNS). Check: `nslookup ghostrelay.example.com` shows your IP |
| Cloud firewall | TCP **80** and **443** open to the internet. On Google Cloud: VM details → Edit → tick *Allow HTTP traffic* and *Allow HTTPS traffic*, or add a firewall rule for `tcp:80,443`. Port 22 (SSH) only from your IP if you can |
| Access | SSH with a key (not a password) |

## 1. Log in and prepare the server (about 5 minutes)

```bash
ssh YOUR_USER@YOUR_VM_IP
sudo apt update && sudo apt -y upgrade
sudo apt -y install git ca-certificates curl
```

Add swap so the image build cannot run out of memory (skip if `free -h` already shows 2 GB or more swap):

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

## 2. Install Docker Engine

These are the official steps for Ubuntu from <https://docs.docker.com/engine/install/ubuntu/> (read 2026-12-03).

```bash
sudo apt remove $(dpkg --get-selections docker.io docker-compose docker-compose-v2 docker-doc podman-docker containerd runc 2>/dev/null | cut -f1) 2>/dev/null || true
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and back in (so the `docker` group applies), then check:

```bash
docker run --rm hello-world
docker compose version
```

## 3. Get the code

```bash
sudo mkdir -p /opt/ghostrelay && sudo chown "$USER": /opt/ghostrelay
git clone --branch deploy/vps https://github.com/Faizanmal/GhostRelay.git /opt/ghostrelay
cd /opt/ghostrelay
git log --oneline -1
```

(`deploy/vps` is the branch with the deployment files. Once you merge it into `main`, drop `--branch deploy/vps`.)

## 4. Create the secrets file

```bash
./scripts/deploy/make-env.sh ghostrelay.example.com
```

This writes `.env.production` (mode 600) with a random database password and a random 32-byte encryption key. It refuses to overwrite an existing file, because the key encrypts the database.

**Back it up now, away from this server** (password manager, or from your own computer):

```bash
scp YOUR_USER@YOUR_VM_IP:/opt/ghostrelay/.env.production ./ghostrelay-env-backup
```

Without `GR_KEY_ENCRYPTION_KEY` a database backup cannot be used. Never commit this file or paste it into chat.

## 5. Start it (first build takes about 5–10 minutes)

To create the demo account in the next step, start with signup open:

```bash
sed -i 's/^GR_SIGNUP_ENABLED=.*/GR_SIGNUP_ENABLED=true/' .env.production
docker compose -f infra/compose.prod.yaml --env-file .env.production up -d --build
docker compose -f infra/compose.prod.yaml --env-file .env.production ps
```

Expected: `postgres`, `api`, `web` healthy; `caddy` up; `migrate` exited (0). If a build is killed with exit code 137, it ran out of memory: see section 9.

Caddy requests the HTTPS certificate on the first start (about 30 seconds). Watch it:

```bash
docker compose -f infra/compose.prod.yaml --env-file .env.production logs caddy --tail 30
```

Look for a line containing `certificate obtained successfully`.

## 6. Check it from the outside

From your own computer (or the server):

```bash
./scripts/deploy/smoke-test.sh https://ghostrelay.example.com
```

Every line should say `PASS` (the last line says `INFO`). Then open `https://ghostrelay.example.com` in a browser: the home page should show `hub-api up`. Open `/lab` and run **Site Partition and Heal**: it should end with `Report: PASS`.

Optional, deeper check (needs signup open, creates one throwaway account):

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh        # installs uv, once
cd services/api && uv run python ../../scripts/deploy/flow-test.py https://ghostrelay.example.com; cd ../..
```

## 7. Create the demo account, then close signup

1. Open `https://ghostrelay.example.com/signup` and create the account judges will use. Use a password you can share on Devpost only (not in the public repo).
2. Create a workspace and, if you like, upload a sample document in the Knowledge Hub (for example from `datasets/knowledge-eval/documents/`).
3. Close signup so strangers cannot create accounts:

```bash
sed -i 's/^GR_SIGNUP_ENABLED=.*/GR_SIGNUP_ENABLED=false/' .env.production
docker compose -f infra/compose.prod.yaml --env-file .env.production up -d api
./scripts/deploy/smoke-test.sh https://ghostrelay.example.com   # the INFO line should now say 403
```

Put the URL and the demo login in the Devpost **testing instructions** field. Do not put the password in the README.

## 8. Backups (do this before you tell anyone the URL)

```bash
./scripts/deploy/backup.sh            # makes ~/ghostrelay-backups/ghostrelay-<time>.dump and checks it
crontab -e
```

Add this line to run it every night at 03:00 and keep 7 days:

```
0 3 * * * cd /opt/ghostrelay && ./scripts/deploy/backup.sh >> $HOME/ghostrelay-backup.log 2>&1
```

Copy a dump off the server at least once: `scp YOUR_USER@YOUR_VM_IP:ghostrelay-backups/*.dump .`

**Restore** (replaces the whole database; same server or a new one, with the same `.env.production`):

```bash
./scripts/deploy/restore.sh ~/ghostrelay-backups/ghostrelay-<time>.dump --i-understand
```

It refuses without the flag and refuses a file that is not a dump, before anything is dropped.

## 9. If something fails

| Symptom | Likely cause and fix |
| --- | --- |
| Caddy log says `challenge failed` / no certificate | DNS does not point at this VM yet (`nslookup`), or port 80/443 is blocked by the cloud firewall. Fix it, then `docker compose ... restart caddy`. Let's Encrypt limits retries, so do not loop |
| Browser says connection refused | Cloud firewall closed on 80/443, or the stack is not running (`ps`) |
| Build ends with `Killed` or exit code 137 | Out of memory. Add swap (section 1) or use a 4 GB VM; retry `up -d --build` |
| `migrate` exited with a non-zero code | `docker compose ... logs migrate`. Usually a wrong or missing value in `.env.production` (the message names the variable and never prints the value) |
| `api` unhealthy | `docker compose ... logs api --tail 50` |
| Home page says `degraded` or `down` | The API is not reachable: check `api` health, then `web` logs |
| Signup says 403 | That is the closed state. Open it only for the account step in section 7 |

All commands above use `docker compose -f infra/compose.prod.yaml --env-file .env.production`. A short alias for your shell session:

```bash
alias gr='docker compose -f /opt/ghostrelay/infra/compose.prod.yaml --env-file /opt/ghostrelay/.env.production'
gr ps ; gr logs api --tail 50
```

## 10. Update, stop, remove

```bash
cd /opt/ghostrelay && git pull && gr up -d --build     # update; the database volume is kept
gr stop                                                # stop, keep data
gr down                                                # remove containers, keep data (volumes stay)
gr down -v                                             # DELETES THE DATABASE. Back up first.
```

## 11. Security notes

- Only Caddy publishes ports. PostgreSQL, the API and the web app are not reachable from outside. Docker bypasses `ufw` for published ports, so rely on the cloud firewall (80/443 open, 22 restricted) and publish nothing else.
- The API runs with `GR_ENV=production`: it refuses weak database passwords, a missing encryption key, debug mode and insecure cookies. Session cookies are `__Host-`, `Secure`, `HttpOnly`.
- Signup is closed by default. The login and signup rate limits live in the API process: all browsers share the web proxy's address, so one client can use up the shared failed-login budget for a few minutes (see `docs/blockers.md`).
- Keep the server patched: `sudo apt update && sudo apt -y upgrade` weekly, and reboot when asked.
- No secret is stored in git. `.env.production` is ignored; only `.env.production.example` is committed.

## 12. After it works

1. Merge `deploy/vps` into `main` (the branch passed unit, lint and type checks; CI runs on the merge).
2. Add the URL to the README (`## Demo`) and the Devpost form.
3. Run the smoke test once more from a different network (for example your phone's mobile data).
