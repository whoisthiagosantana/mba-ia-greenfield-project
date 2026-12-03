# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, storage, queue) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

`docker compose up -d` also brings up the `nestjs-api` container (idle, used to run commands) and the `video-worker` service, which consumes the processing queue on its own.

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Object storage:** `docker compose exec minio mcli ready local` — expect `The cluster 'local' is ready`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only; video-worker waits for it)
docker compose exec nestjs-api npm install

# Apply database migrations
docker compose exec nestjs-api npm run migration:run

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `video-worker` — queue consumer (`npm run start:worker`) with FFmpeg; same image and source volume as `nestjs-api`, no port
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `minio` — S3-compatible storage (`pgsty/silo`), API `9000`, console `9001`, user `streamtube` / `streamtube-secret`; the bucket is created on application start
- `redis` — processing queue (`maxmemory-policy noeviction`), port `6379` inside the Compose network only
- `mailpit` — SMTP `1025`, web UI `8025`

The `video-worker` runs `ts-node` without watch mode: **restart it after changing code it uses** (`docker compose restart video-worker`). The image (with FFmpeg) is built once, by `nestjs-api` (`docker compose build nestjs-api`).

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs video-worker
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker                     # Video worker (what the video-worker service runs)
npm run migration:run                    # Apply database migrations
npm run openapi:export                   # Regenerate openapi.json

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose logs video-worker
docker compose exec db pg_isready -U streamtube
docker compose exec minio mcli ready local
docker compose exec redis redis-cli ping
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** run in band, which both Jest configs enforce (`maxWorkers: 1`):

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

Tests use the real PostgreSQL, MinIO, Redis and FFmpeg. `src/test/jest-env.ts` gives them their own queue prefix (`streamtube-test`) and bucket (`streamtube-test`), so a running `video-worker` never takes a test job. The database is the development one: suites wipe its tables.

### Large upload check

Operational proof of the 10 GiB upload, not part of any test suite. Needs the API and `video-worker` running, about 25 GiB free for storage and a file path outside the system disk if that one is tight. Run it inside the Compose network; the API must sign URLs reachable from there (`S3_PUBLIC_ENDPOINT` unset or `http://minio:9000`):

```bash
docker compose run --rm --no-deps nestjs-api npx ts-node -r tsconfig-paths/register \
  src/scripts/verify-large-upload.ts --size 10737418240 --file /path/in/container/large.mp4
```

It leaves the test file and the uploaded object behind; delete both afterwards.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config", ...jest-env.ts]` — without the first, `.env` is not loaded inside the Jest process (`DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS); the second isolates the test queue and bucket and keeps presigned URLs reachable from the container.
- `maxWorkers: 1` and `testTimeout: 30000` — suites share infrastructure and some drive FFmpeg and the queue.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

Storage and queue variables (defaults in `.env.example`): `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT` (optional; host of the URLs given to clients, defaults to `S3_ENDPOINT`), `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_UPLOAD_URL_TTL_SECONDS`, `S3_STREAM_URL_TTL_SECONDS`, `S3_DOWNLOAD_URL_TTL_SECONDS`, `REDIS_HOST`, `REDIS_PORT`, `QUEUE_PREFIX`.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Two entrypoints: `src/main.ts` (`AppModule`, HTTP API, publishes jobs) and `src/worker.ts` (`WorkerModule`, no HTTP, consumes them). `VideoProcessingModule` is imported only by the worker
- `StorageModule` is the only code that talks to object storage; FFmpeg is only run by `MediaService`, with argument arrays and time limits
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
