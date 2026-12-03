---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-03T08:33:07-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-03T08:55:21-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-03T08:33:07-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-03T08:33:07-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-03T08:33:07-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-03T08:33:07-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** video UI in `next-frontend/` (challenge statement: backend delivery); editing, categories, publication flow and public/unlisted visibility (Fase 04); player page and view counting (Fase 05).

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/`

**Sequencing notes:** Depende de: Fase 01, Fase 02.

**Neighbors (for boundary detection only):**

- **Fase 02:** Cadastro, Login e Gerenciamento de Conta.
- **Fase 04:** Gerenciamento de Vídeos e Canal.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Background Processing Queue | decided | A (BullMQ on Redis) | @nestjs/bullmq@^11.0.4, bullmq@^5 |
| phase-03-videos/TD-02 | phase | Cross-layer | Upload Strategy for Files up to 10GB | decided | A (S3 presigned multipart) | — |
| phase-03-videos/TD-03 | phase | Backend | Storage Layout, Client Library and Endpoints | decided | A (AWS SDK v3, one private bucket, public signing endpoint) | @aws-sdk/client-s3@^3, @aws-sdk/s3-request-presigner@^3 |
| phase-03-videos/TD-04 | phase | Repo-wide | Local MinIO Distribution | decided | A (pgsty/silo pinned) | — |
| └─ Last revision: 2026-12-03 — image renamed to `pgsty/silo`, tag updated | | | | | | |
| phase-03-videos/TD-05 | phase | Repo-wide | Video Worker Runtime | decided | A (second entrypoint, `video-worker` service) | — |
| phase-03-videos/TD-06 | phase | Backend | FFmpeg/ffprobe Invocation and Input Access | decided | A (child_process + presigned URL) | — |
| phase-03-videos/TD-07 | phase | Cross-layer | Unique Video URL Identifier | decided | A (11-char base64url) | — |
| phase-03-videos/TD-08 | phase | Cross-layer | Streaming and Download Delivery | decided | A (302 to presigned GET) | — |
| phase-03-videos/TD-09 | phase | Backend | Video Status Lifecycle and Processing Failure | decided | A (4 states, bounded retries) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03, phase-03-videos/TD-04 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-05 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-09 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-05, phase-03-videos/TD-06, phase-03-videos/TD-09 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-06 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-07 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-08 |
| Download do vídeo pelo usuário | phase-03-videos/TD-08 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ — retry, backoff, stalled recovery and long-job locking come ready, which is exactly the failure surface of video processing; the transactional gap is closed by an idempotent "complete upload" operation (TD-09).

**Libraries:** @nestjs/bullmq@^11.0.4, bullmq@^5

### phase-03-videos/TD-02

**Recommendation:** Presigned multipart — only option that meets the 10GB size, resume and "API never carries the file" together. Contract: maximum size 10 GiB (10,737,418,240 bytes), fixed part size of 64 MiB (160 parts for the maximum), part URLs requested in batches, ETags read from storage by the API on completion, and the real object size checked against the declared size and the limit before processing.

**Libraries:** —

### phase-03-videos/TD-03

**Recommendation:** AWS SDK v3, one private bucket — keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`; internal client uses `S3_ENDPOINT`, a second client used only to sign uses `S3_PUBLIC_ENDPOINT`; checksums set to `WHEN_REQUIRED`. The object key never contains the user's file name; every read is a presigned URL.

**Libraries:** @aws-sdk/client-s3@^3, @aws-sdk/s3-request-presigner@^3

### phase-03-videos/TD-04

**Recommendation:** `pgsty/silo:RELEASE.2026-11-12T00-00-00Z` — PGSTY fork with a pinned, published version tag; production uses S3. Pulled and started before implementation; healthcheck `mcli ready local`.

**Libraries:** —

**Revisions:**
- 2026-12-03 — Image changed from `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` to `pgsty/silo:RELEASE.2026-11-12T00-00-00Z`. Rationale: repository renamed and old tag frozen.

### phase-03-videos/TD-05

**Recommendation:** Second entrypoint `src/worker.ts` booting a `WorkerModule` with `createApplicationContext`; Compose service `video-worker` on the same dev image with FFmpeg; processor registered only in the worker module; `QUEUE_PREFIX` configurable so tests never share jobs with the running worker.

**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** System FFmpeg through `child_process` with argument arrays and timeouts, reading a presigned internal URL; `ffprobe` JSON for metadata; one JPEG frame at 10% of the duration, 1280px wide.

**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** 8 random bytes as 11-character base64url in `videos.public_id` with a unique constraint; each insert retry uses a new transaction or SAVEPOINT.

**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** `GET /videos/:publicId/stream` and `/download` check the video and answer 302 to a short-lived presigned GET; storage serves Range/206; download signs `response-content-disposition=attachment`. The original file is served as uploaded (no transcoding).

**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** `draft → processing → ready | failed`. "Complete upload" sets `processing` and enqueues with `jobId = videoId`; calling it again while `processing` re-adds the same job. 3 attempts with exponential backoff; invalid media fails immediately; terminal failure sets `failed` with an error code; status updates are conditional. `ready` is not publication (Fase 04).

**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** @nestjs/config — official, NestJS 11 compatible; the `registerAs()` factory is both DI token and plain importable function.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Joi — first-class integration with `@nestjs/config` via `validationSchema`, native string-to-number coercion.

**Libraries:** `joi` (installed `^18.1.2`; the TD text says `^17.x`)

### phase-01-configuracao-base/TD-03

**Recommendation:** Namespaced configs with `registerAs`, one file per domain; storage config was explicitly anticipated.

**Libraries:** —

### phase-02-auth/TD-02

**Recommendation:** Decided: custom guards with `@nestjs/jwt` only (no Passport).

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-06

**Recommendation:** class-validator + class-transformer — documented NestJS approach.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Custom Domain Exception Filter — `{ statusCode, error, message }` with domain codes.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** @nestjs/throttler — native guard integration; in-memory storage. The text describes it as scoped to `AuthModule`, but the code registers `ThrottlerGuard` as `APP_GUARD` (`src/auth/auth.module.ts`) with 10 requests / 60 s, which applies to every route of the application.

**Libraries:** `@nestjs/throttler@^6.x`

**Revisions:**
- 2026-12-03 — Videos controller: owner routes use `@SkipThrottle()`; anonymous read routes keep the guard with 300 requests / 60 s.

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` + CLI plugin with `classValidatorShim`, reusing the existing `class-validator` decorators.

**Libraries:** `@nestjs/swagger`

### openapi-docs-nestjs/TD-02

**Recommendation:** Runtime Swagger UI plus an exported, committed `openapi.json`.

**Libraries:** `@nestjs/swagger`

### openapi-docs-nestjs/TD-03

**Recommendation:** Swagger UI only in dev/staging, behind an env flag.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs` factories, one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by the Joi schema in `src/config/env.validation.ts`. _(from phase 01)_
- Config is injected via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`. _(from phase 01)_
- `data-source.ts` loads `.env` and calls `databaseConfig` as a plain function; connection parameters are never duplicated. _(from phase 01)_
- `TypeOrmModule.forRootAsync` with `autoLoadEntities: true`, `synchronize: false`; schema changes only by migration. _(from phase 01)_
- JWT guard is global (`APP_GUARD`); public routes opt out with `@Public()`. _(from phase 02, `.claude/rules/nestjs-controllers.md`)_
- Services throw `DomainException` subclasses (`src/common/exceptions/domain.exception.ts`); filters produce the `{ statusCode, error, message }` envelope. _(from phase 02)_
- Entities: explicit table name, UUID primary key, snake_case columns, `created_at`/`updated_at`. _(from phase 02 code)_
- Every controller is documented with `@nestjs/swagger` decorators and `ApiErrorEnvelope`. _(from `.claude/rules/nestjs-controllers.md`)_
- Tests: `*.spec.ts` unit, `*.integration-spec.ts` real services, `test/*.e2e-spec.ts` supertest; DB suites share one database and must run in band. _(from `nestjs-project/CLAUDE.md`)_
- Containers reach each other by Compose service name, never `localhost`. _(from `CLAUDE.md`)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | Frontend-only; UI starts in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | Frontend-only. |
| Confirmação de conta via e-mail com link de ativação | deferred | phase-02-auth-frontend | Frontend-only (landing screen). |
| Logout | deferred | phase-02-auth-frontend | Frontend-only (button in authenticated chrome). |
| Recuperação de senha (destination screen / set-new-password) | deferred | phase-02-auth-frontend | Frontend-only. |

## Resolved Clarifications

_Recorded by `plan-resolve` (non-interactive session; decided by the coding agent from the cited evidence)._

- **Storage and queue in tests (IC-1):** this phase tests against the real MinIO and Redis services of the Compose stack; the guide's local-filesystem section is updated by the plan. Evidence: challenge statement ("Não mocke o que dá para testar de verdade"; "Infra real, testada").
- **Throttling (IC-2):** the authenticated owner routes of the videos controller use `@SkipThrottle()`; the anonymous read routes keep the throttler with 300 requests / 60 s; recorded as revisions of phase-02-auth/TD-08. Evidence: that TD is about auth endpoints; the code applies the guard globally; independent plan review.
- **Access rule (AMB-1):** metadata, stream, download and thumbnail routes are public and answer only for `ready` videos; any other status answers `404 VIDEO_NOT_FOUND`. Upload routes require the JWT of the owner; the owner follows status and failure through the upload status route. Evidence: `docs/project-plan.md` ("Usuários anônimos podem assistir livremente"); visibility/publication are Fase 04.
- **Metadata and input (AMB-2):** persisted: duration, width, height, video codec, audio codec, container format, bit rate, real size. Input: declared `contentType` must start with `video/`, `sizeBytes` between 1 and 10 GiB; a file in which `ffprobe` finds no video stream becomes `failed`. Evidence: capability wording ("duração e metadados"), TD-06, TD-09.
- **Channel of the user (DG-1):** `ChannelsService` gains a lookup by `user_id`; the videos module consumes it and never queries channels itself. Evidence: `CLAUDE.md` § Single Responsibility; channel relation 1:1.
- **In-band tests (DG-2):** enforced in configuration (`maxWorkers: 1` in the Jest config of `package.json` and in `test/jest-e2e.json`). Evidence: `nestjs-project/CLAUDE.md` § Test execution.

- **Public signing endpoint (ICC-1):** services always reach storage through `S3_ENDPOINT=http://minio:9000`. `S3_PUBLIC_ENDPOINT` is not a service-to-service address: it is the host written into URLs handed to the API client. `.env.example` sets `http://localhost:9000` for a developer on the host (same idea as `APP_URL`); when unset it falls back to `S3_ENDPOINT`; test setup forces it to `S3_ENDPOINT` because tests run inside the Compose network. Evidence: `CLAUDE.md` § Docker Networking; TD-03.
- **Worker start-up (AMB-3):** `docker compose up -d` must bring the worker up, while the current dev flow installs dependencies afterwards by hand. The `video-worker` command waits until `node_modules/.package-lock.json` exists and then runs the worker with `ts-node` (no writes to `dist/`, which the API watch mode owns), with `restart: unless-stopped`. Migrations keep being run manually, as in Fase 02. Evidence: `nestjs-project/CLAUDE.md` § Development Environment; `compose.yaml`; TD-05.

- **Media step dependencies (DG-3):** extracting metadata and thumbnail depends on FFmpeg in the image, on the test environment setup (`jest-env`) and on the storage service that signs the internal URL. Evidence: TD-06 (input is a presigned internal URL).
- **Failure after the multipart is finalized (AMB-4):** once the parts are validated and the multipart is completed, the video moves to `processing`; if the enqueue fails, the error propagates and the video **stays** `processing` (calling complete again re-adds the job, as in TD-09) — there is no `processing → draft` transition. If a failure leaves a `draft` whose multipart is already finalized: the status route reports every part as uploaded (sizes derived from the stored object), the part-URL route answers `409 INVALID_UPLOAD_STATE`, and complete continues from the stored object. If neither multipart nor object exists, status reports no parts, part URLs answer `409 INVALID_UPLOAD_STATE` and complete answers `409 UPLOAD_INCOMPLETE`. Evidence: TD-09 (idempotent complete); S3 answers `NoSuchUpload` for a finalized multipart.
- **Rejected multipart completion (AMB-5):** `EntityTooSmall`, `InvalidPart` and `InvalidPartOrder` from `CompleteMultipartUpload` map to `409 UPLOAD_INVALID_PARTS`; the video stays `draft` and parts can be re-sent. Evidence: S3 multipart limits (every part but the last has at least 5 MiB), phase-02-auth/TD-07.
- **Disk floor for the 10 GiB proof (AMB-6):** the filesystem that holds the storage data must have at least 25 GiB free and more than 15% free before the run; the system disk `/` must stay at 12% free or more during it; the test object is deleted afterwards. Evidence: implementation briefing and machine policy.

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

_From `testing-guide-nestjs-project` §3 and `references/external-systems.md`._

| Artifact type | Required layers |
|---------------|-----------------|
| Entity | Integration: constraints, defaults |
| Service with branching + DB | Unit (mock repo) + Integration (real DB) |
| Service with DB only | Integration |
| Service with configured lib | Unit with real lib and test config |
| Service with side-effect dependency (storage, queue, email) | Integration against a real service or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only |
| DTO | E2E: one validation wiring test per endpoint |
| Guard | E2E (+ unit if complex) |
| Exception filter / domain errors | Unit + E2E |
| Pipe | Unit |

_Guide statement on object storage:_ `references/external-systems.md` § "Object Storage — Local Filesystem" prescribes a local-filesystem adapter in development and tests, S3 in production.
_Guide statement on the queue:_ real broker in Docker; technology TBD.

_Runner observation:_ `package.json` `test` has no `--runInBand` and `test/jest-e2e.json` sets no `maxWorkers`, although `nestjs-project/CLAUDE.md` says DB suites must run in band and calls e2e "already configured".

### next-frontend

_Deferred subproject — no testing requirements in this phase._
