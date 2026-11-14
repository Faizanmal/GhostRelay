# Clean checkout verification 2026-11-14

Raw output of: git clone . <tmp>; node scripts/bootstrap.mjs --skip-hooks; pnpm typecheck; pnpm build; pnpm test
Clone HEAD: 9bf9a73adc0c843565e73f3cdda805a231d228ab. Final exit code: 0. pnpm progress lines removed (no other edits).

```text
GhostRelay bootstrap

  node        v26.5.0
  pnpm        11.18.0
  uv          uv 0.8.3 (7e78f54e7 2025-07-24)
  docker      not found (optional)
  pre-commit  pre-commit 4.6.2

Created .env with generated development secrets (not committed).
$ pnpm install --frozen-lockfile
Scope: all 6 workspace projects
âœ“ Lockfile passes supply-chain policies (verified 7h ago)
Lockfile is up to date, resolution step is skipped
Packages: +421
++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++
Packages are hard linked from the content-addressable store to the virtual store.
  Content-addressable store is at: E:\.pnpm-store\v11
  Virtual store is at:             node_modules/.pnpm

devDependencies:
+ prettier 3.10.1
+ turbo 2.11.11

Done in 2m 2s using pnpm v11.18.0
$ uv sync --locked
Using CPython 3.13.1 interpreter at: c:\Users\atoz\AppData\Local\Programs\Python\Python313\python.exe
Creating virtual environment at: .venv
Resolved 81 packages in 46ms
   Building ghostrelay-api @ file:///E:/Hackathons/devpost/kiroween/.verify-clean/ghostrelay/services/api
      Built ghostrelay-api @ file:///E:/Hackathons/devpost/kiroween/.verify-clean/ghostrelay/services/api
Prepared 1 package in 332ms
warning: Failed to hardlink files; falling back to full copy. This may lead to degraded performance.
         If the cache and target directories are on different filesystems, hardlinking may not be supported.
         If this is intentional, set `export UV_LINK_MODE=copy` or use `--link-mode=copy` to suppress this warning.
Installed 80 packages in 1m 17s
 + aiomqtt==2.5.1
 + alembic==1.20.1
 + annotated-doc==0.0.6
 + annotated-types==0.8.0
 + anyio==4.16.0
 + asgiref==3.13.0
 + ast-serialize==0.13.1
 + boto3==1.44.3
 + botocore==1.44.3
 + botocore-stubs==1.43.126
 + certifi==2026.10.23
 + charset-normalizer==3.5.2
 + click==8.5.1
 + colorama==0.4.6
 + coverage==7.17.3
 + fastapi==0.162.7
 + ghostrelay-api==0.1.0 (from file:///E:/Hackathons/devpost/kiroween/.verify-clean/ghostrelay/services/api)
 + googleapis-common-protos==1.76.0
 + h11==0.16.0
 + httpcore==1.0.9
 + httptools==0.9.0
 + httpx==0.28.1
 + idna==3.20
 + iniconfig==2.3.1
 + jmespath==1.1.0
 + librt==0.16.0
 + mako==1.4.3
 + markupsafe==3.0.4
 + mypy==2.4.1
 + mypy-extensions==1.2.0
 + nats-py==2.16.0
 + opentelemetry-api==1.45.2
 + opentelemetry-exporter-http-transport==0.66b2
 + opentelemetry-exporter-otlp-common==0.66b2
 + opentelemetry-exporter-otlp-proto-common==1.45.2
 + opentelemetry-exporter-otlp-proto-http==1.45.2
 + opentelemetry-instrumentation==0.66b2
 + opentelemetry-instrumentation-asgi==0.66b2
 + opentelemetry-instrumentation-fastapi==0.66b2
 + opentelemetry-proto==1.45.2
 + opentelemetry-sdk==1.45.2
 + opentelemetry-semantic-conventions==0.66b2
 + opentelemetry-util-http==0.66b2
 + packaging==26.3
 + paho-mqtt==2.2.0
 + pathspec==1.1.1
 + pgvector==0.5.1
 + pluggy==1.7.0
 + protobuf==7.36.2
 + psycopg==3.3.9
 + psycopg-binary==3.3.9
 + pydantic==2.14.3
 + pydantic-core==2.50.4
 + pydantic-settings==2.16.3
 + pygments==2.21.0
 + pytest==9.2.0
 + pytest-asyncio==1.5.0
 + pytest-cov==7.1.0
 + python-dateutil==2.9.0.post0
 + python-dotenv==1.2.4
 + pyyaml==6.0.3
 + redis==8.1.0
 + requests==2.34.2
 + ruff==0.17.5
 + s3transfer==0.19.3
 + six==1.17.0
 + sqlalchemy==2.1.8
 + starlette==1.10.0
 + structlog==26.1.0
 + types-boto3==1.44.3
 + types-boto3-s3==1.44.0
 + types-s3transfer==0.19.3
 + typing-extensions==4.16.0
 + typing-inspection==0.4.5
 + tzdata==2026.6
 + urllib3==2.8.0
 + uvicorn==0.54.0
 + watchfiles==1.3.0
 + websockets==17.4
 + wrapt==2.5.2

Skipping git hook installation (--skip-hooks).

Next steps:
  pnpm infra:up            # start Postgres, Redis, NATS, MQTT, S3 (profiles from GR_COMPOSE_PROFILES)
  pnpm db:migrate          # apply database migrations
  pnpm infra:init          # create the S3 bucket and NATS stream
  pnpm dev                 # run web (http://127.0.0.1:3000) and API (http://127.0.0.1:8000)
  pnpm verify              # full verification suite

(node:23188) [DEP0190] DeprecationWarning: Passing args to a child process with shell option true can lead to security vulnerabilities, as the arguments are not escaped, only concatenated.
(Use `node --trace-deprecation ...` to show where the warning was created)
$ turbo run typecheck

   â€¢ turbo 2.11.11
   â€¢ Packages in scope: @ghostrelay/api, @ghostrelay/config, @ghostrelay/contracts, @ghostrelay/domain, @ghostrelay/web
   â€¢ Running typecheck in 5 packages
   â€¢ Remote caching disabled

@ghostrelay/api:typecheck: cache miss, executing 2084f2f72ce5d886
@ghostrelay/domain:typecheck: cache miss, executing c9c3d4af9957a9fa
@ghostrelay/contracts:typecheck: cache miss, executing ddf3886820e3ee15
@ghostrelay/config:typecheck: cache miss, executing 4c5c461be548df47
@ghostrelay/web:typecheck: cache miss, executing a621f8d763b4dcad
@ghostrelay/domain:typecheck: $ tsc -p tsconfig.json
@ghostrelay/contracts:typecheck: $ tsc -p tsconfig.json
@ghostrelay/api:typecheck: $ uv run mypy
@ghostrelay/web:typecheck: $ tsc --noEmit
@ghostrelay/config:typecheck: $ node -e "process.exit(0)"
@ghostrelay/api:typecheck: Success: no issues found in 22 source files

 Tasks:    5 successful, 5 total
Cached:    0 cached, 5 total
  Time:    4m29.71s 

$ turbo run build

   â€¢ turbo 2.11.11
   â€¢ Packages in scope: @ghostrelay/api, @ghostrelay/config, @ghostrelay/contracts, @ghostrelay/domain, @ghostrelay/web
   â€¢ Running build in 5 packages
   â€¢ Remote caching disabled

@ghostrelay/web:build: cache miss, executing 72e5567cc937ef0d
@ghostrelay/api:build: cache miss, executing da86e9da8175baf8
@ghostrelay/web:build: $ next build
@ghostrelay/api:build: $ uv sync --locked
@ghostrelay/api:build: Resolved 81 packages in 34ms
@ghostrelay/api:build: Audited 80 packages in 62ms
@ghostrelay/web:build: â–² Next.js 16.4.6 (Turbopack)
@ghostrelay/web:build: âš  Warning: Next.js ignored pnpm-workspace.yaml in E:\Hackathons\devpost\kiroween because it is outside the current Git repository (E:\Hackathons\devpost\kiroween\.verify-clean\ghostrelay).
@ghostrelay/web:build:  To use this directory, set `turbopack.root` in your Next.js config.
@ghostrelay/web:build: 
@ghostrelay/web:build: âœ“ Running next.config.ts took 960ms
@ghostrelay/web:build: 
@ghostrelay/web:build:   Creating an optimized production build ...
@ghostrelay/web:build: âœ“ Compiled successfully in 58s
@ghostrelay/web:build:   Running TypeScript ...
@ghostrelay/web:build:   Finished TypeScript in 42s ...
@ghostrelay/web:build:   Collecting page data using 3 workers ...
@ghostrelay/web:build:   Generating static pages using 3 workers (0/6) ...
@ghostrelay/web:build:   Generating static pages using 3 workers (1/6) 
@ghostrelay/web:build:   Generating static pages using 3 workers (2/6) 
@ghostrelay/web:build:   Generating static pages using 3 workers (4/6) 
@ghostrelay/web:build: âœ“ Generating static pages using 3 workers (6/6) in 9.0s
@ghostrelay/web:build:   Finalizing page optimization ...
@ghostrelay/web:build: 
@ghostrelay/web:build: Route (app)
@ghostrelay/web:build: â”Œ â—‹ /
@ghostrelay/web:build: â”œ â—‹ /_not-found
@ghostrelay/web:build: â”œ Æ’ /api/health
@ghostrelay/web:build: â”” Æ’ /api/ready
@ghostrelay/web:build: 
@ghostrelay/web:build: 
@ghostrelay/web:build: â—‹  (Static)   prerendered as static content
@ghostrelay/web:build: Æ’  (Dynamic)  server-rendered on demand
@ghostrelay/web:build: 

 Tasks:    2 successful, 2 total
Cached:    0 cached, 2 total
  Time:    3m5.36s 

$ turbo run test

   â€¢ turbo 2.11.11
   â€¢ Packages in scope: @ghostrelay/api, @ghostrelay/config, @ghostrelay/contracts, @ghostrelay/domain, @ghostrelay/web
   â€¢ Running test in 5 packages
   â€¢ Remote caching disabled

@ghostrelay/config:test: cache miss, executing a69ec57f6184e7be
@ghostrelay/api:test: cache miss, executing 26b1cfb26d17974e
@ghostrelay/domain:test: cache miss, executing 3f9a40b50dd9c43c
@ghostrelay/contracts:test: cache miss, executing 0cb21b640d7a1e70
@ghostrelay/web:test: cache miss, executing 11cb26451238480f
@ghostrelay/api:test: $ uv run pytest
@ghostrelay/config:test: $ node -e "process.exit(0)"
@ghostrelay/domain:test: $ vitest run
@ghostrelay/contracts:test: $ vitest run
@ghostrelay/web:test: $ vitest run
@ghostrelay/domain:test: 
@ghostrelay/domain:test:  RUN  v5.1.0 E:/Hackathons/devpost/kiroween/.verify-clean/ghostrelay/packages/domain
@ghostrelay/domain:test: 
@ghostrelay/contracts:test: 
@ghostrelay/contracts:test:  RUN  v5.1.0 E:/Hackathons/devpost/kiroween/.verify-clean/ghostrelay/packages/contracts
@ghostrelay/contracts:test: 
@ghostrelay/web:test: 
@ghostrelay/web:test:  RUN  v5.1.0 E:/Hackathons/devpost/kiroween/.verify-clean/ghostrelay/apps/web
@ghostrelay/web:test: 
@ghostrelay/contracts:test: 
@ghostrelay/contracts:test:  Test Files  1 passed (1)
@ghostrelay/contracts:test:       Tests  3 passed (3)
@ghostrelay/contracts:test:    Start at  23:32:27
@ghostrelay/contracts:test:    Duration  6.97s (transform 45%, tests 42%, import 10%, worker 3%)
@ghostrelay/contracts:test: 
@ghostrelay/domain:test: 
@ghostrelay/domain:test:  Test Files  1 passed (1)
@ghostrelay/domain:test:       Tests  8 passed (8)
@ghostrelay/domain:test:    Start at  23:32:26
@ghostrelay/domain:test:    Duration  10.50s (import 48%, transform 34%, tests 14%, worker 4%)
@ghostrelay/domain:test: 
@ghostrelay/web:test: 
@ghostrelay/web:test:  Test Files  2 passed (2)
@ghostrelay/web:test:       Tests  8 passed (8)
@ghostrelay/web:test:    Start at  23:32:28
@ghostrelay/web:test:    Duration  9.94s (import 76%, transform 15%, tests 5%, worker 3%, environment 1%)
@ghostrelay/web:test: 
@ghostrelay/api:test: ============================= test session starts =============================
@ghostrelay/api:test: platform win32 -- Python 3.13.1, pytest-9.2.0, pluggy-1.7.0
@ghostrelay/api:test: rootdir: E:\Hackathons\devpost\kiroween\.verify-clean\ghostrelay\services\api
@ghostrelay/api:test: configfile: pyproject.toml
@ghostrelay/api:test: testpaths: tests
@ghostrelay/api:test: plugins: anyio-4.16.0, asyncio-1.5.0, cov-7.1.0
@ghostrelay/api:test: asyncio: mode=Mode.AUTO, debug=False, asyncio_default_fixture_loop_scope=function, asyncio_default_test_loop_scope=function
@ghostrelay/api:test: collected 29 items / 4 deselected / 25 selected
@ghostrelay/api:test: 
@ghostrelay/api:test: tests\test_app.py ........                                               [ 32%]
@ghostrelay/api:test: tests\test_config.py ................                                    [ 96%]
@ghostrelay/api:test: tests\test_logs.py .                                                     [100%]
@ghostrelay/api:test: 
@ghostrelay/api:test: ================= 25 passed, 4 deselected in 86.56s (0:01:26) =================

 Tasks:    5 successful, 5 total
Cached:    0 cached, 5 total
  Time:    2m56.399s 

```n