---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-03
scope_description: "Video upload and processing: background queue, direct-to-storage upload of files up to 10GB, S3-compatible storage layout, video worker with FFmpeg/ffprobe, unique video URL, streaming/download and processing status lifecycle."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers the video module, the storage service, the processing queue, the video worker and the new Compose services.
- `next-frontend/` — no open decision in this document: the challenge statement defines Phase 03 as backend only (API, worker, infrastructure); video UI is out of scope. TD-02 and TD-08 are marked `Cross-layer` because they define the contract a future frontend will consume.

_Not reopened here:_ object storage is already decided (S3-compatible; MinIO locally, S3 in production — `docs/diagrams/software-arch.mermaid` and the challenge statement). Auth, error envelope, validation, config and rate limiting come from Phase 01/02 decisions.

---

## TD-01: Background Processing Queue

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the Message Queue as `TBD`. The API publishes a job when an upload completes; a separate worker consumes it. Jobs are long (FFmpeg over files of up to 10GB), must be retried on transient failure and must not be lost if the worker dies.

**Options:**

### Option A: BullMQ on Redis (`@nestjs/bullmq`)
- Redis service added to Compose; API injects a `Queue`, worker runs a `@Processor` extending `WorkerHost`.
- **Pros:** official NestJS integration; built-in attempts, exponential backoff, stalled-job recovery, lock renewal for long jobs, deterministic `jobId`; already the example used by the project's `nestjs-best-practices` and testing guide.
- **Cons:** one more infrastructure service; Redis must run with `maxmemory-policy=noeviction`; enqueue is not in the same transaction as the PostgreSQL write.

### Option B: pg-boss on the existing PostgreSQL
- Jobs live in a dedicated schema of the current database; worker polls it.
- **Pros:** no new service; the job can be enqueued in the same transaction that changes the video status.
- **Cons:** no official NestJS module (own wrapper and lifecycle); queue polling and job churn share the application database; its schema is managed outside the project's TypeORM migrations.

### Option C: RabbitMQ (`@nestjs/microservices` or `amqplib`)
- AMQP broker with durable queues and acknowledgements.
- **Pros:** mature broker; strong routing; language-agnostic consumers.
- **Cons:** retry with backoff and attempt limits must be assembled by hand (dead-letter exchanges/TTL); consumer acknowledgement timeouts need tuning for long jobs; heaviest option for a single job type.

**Recommendation:** Option A (BullMQ) — retry, backoff, stalled recovery and long-job locking come ready, which is exactly the failure surface of video processing; the transactional gap is closed by an idempotent "complete upload" operation (TD-09).

**Decision:** A (BullMQ on Redis)
**Libraries:** @nestjs/bullmq@^11.0.4, bullmq@^5

**Note:** Chosen as recommended. Evidence: retries/backoff/stalled recovery documented in context7 (`/taskforcesh/bullmq`); `@nestjs/bullmq@11.0.4` declares peers `@nestjs/common ^10 || ^11` and `bullmq ^3 || ^4 || ^5`, matching the installed NestJS 11 line.

---

## TD-02: Upload Strategy for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** The file must not hold the API while it is sent, and `docs/project-plan.md` § Pontos de Atenção asks that an upload can be resumed after a connection failure. S3 limits a single PUT to 5GB; multipart allows 10,000 parts of 5MiB–5GiB. The handshake is a contract between client and API.

**Options:**

### Option A: S3 multipart upload with presigned part URLs
- API creates the draft video and the multipart upload, signs one `UploadPart` URL per part; the client PUTs parts straight to storage and then calls "complete". Resume = `ListParts` + re-sign the missing ones.
- **Pros:** zero video bytes through the API; supports 10GB; parallel and resumable; identical on MinIO and S3.
- **Cons:** client has to slice the file and orchestrate parts; abandoned uploads leave parts in storage until expired.

### Option B: Single presigned PUT
- API signs one URL; client sends the whole file in one request.
- **Pros:** simplest client and API.
- **Cons:** cannot reach 10GB (5GB single-PUT limit); no resume.

### Option C: tus protocol (`@tus/server` with S3 store)
- Resumable upload protocol served by the Node application, which forwards chunks to storage.
- **Pros:** standard resumable protocol with ready-made clients.
- **Cons:** the bytes go through the API process (what the capability asks to avoid) unless a separate tus service is operated; new protocol surface.

**Recommendation:** Option A (presigned multipart) — only option that meets the 10GB size, resume and "API never carries the file" together. Contract: maximum size 10 GiB (10,737,418,240 bytes), fixed part size of 64 MiB (160 parts for the maximum), part URLs requested in batches, ETags read from storage by the API on completion (the client does not have to send them), and the real object size checked against the declared size and the limit before processing.

**Decision:** A (S3 presigned multipart upload)

**Note:** Chosen as recommended: B cannot reach 10GB and C routes the bytes through Node, which the statement lists as an automatic fail when it blocks the system.

---

## TD-03: Storage Layout, Client Library and Endpoints

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** Storage is S3-compatible by decision; what is open is how to use it: bucket/key organization, which client talks to it, and how presigned URLs stay reachable by a client outside the Compose network while services inside it use service names.

**Options:**

### Option A: AWS SDK v3, one private bucket, per-video key prefix, separate public endpoint for signing
- `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`; keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`; internal client uses `S3_ENDPOINT=http://minio:9000`, a second client used only to sign uses `S3_PUBLIC_ENDPOINT`.
- **Pros:** same code on MinIO and S3; one bucket policy; deleting or inspecting a video is one prefix; presigned URLs are valid for whoever consumes them.
- **Cons:** two client instances and two env keys; SDK default checksums must be set to `WHEN_REQUIRED` for presigned part URLs.

### Option B: AWS SDK v3, separate `videos` and `thumbnails` buckets
- Same libraries; one bucket per asset type.
- **Pros:** independent lifecycle and access policy per type (e.g. public thumbnails later).
- **Cons:** more bootstrap and configuration with no Phase 03 requirement that needs different policies.

### Option C: `minio` JavaScript client
- MinIO's own SDK for the same S3 API.
- **Pros:** compact API for presigned URLs.
- **Cons:** production target is S3; presigned multipart is less direct; ties the code to a vendor whose community distribution was discontinued (TD-04).

**Recommendation:** Option A — keeps the "swap MinIO for S3" promise with configuration only and solves the internal/public hostname problem explicitly. The object key never contains the user's file name. The bucket is private; every read is a presigned URL.

**Decision:** A (AWS SDK v3, one private bucket, separate public signing endpoint)
**Libraries:** @aws-sdk/client-s3@^3, @aws-sdk/s3-request-presigner@^3

**Note:** Chosen as recommended: no Phase 03 requirement calls for per-type buckets, and the production target is S3.

---

## TD-04: Local MinIO Distribution

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** MinIO is the decided local storage, but MinIO stopped publishing community container images (October 2025), archived the repository (2026) and, according to third-party reports, removed `minio/minio` from Docker Hub in September 2026. The Docker Hub tags API for `minio/minio` returned 401 and the Quay tags API returned 404 when checked on 2026-12-03. The Compose file needs an image that can actually be pulled.

**Options:**

### Option A: PGSTY community fork of MinIO, pinned release tag
- Fork of MinIO (AGPL) published by PGSTY, same server command and S3 API. The repository `pgsty/minio` was renamed to `pgsty/silo` on 2026-08-06; the current tag is `pgsty/silo:RELEASE.2026-11-12T00-00-00Z`.
- **Pros:** keeps "MinIO locally"; drop-in server command and `MINIO_ROOT_*` variables; pinned and pullable.
- **Cons:** third-party publisher; local development only.

### Option B: `cgr.dev/chainguard/minio`
- Chainguard's free MinIO image.
- **Pros:** security-focused publisher.
- **Cons:** free tier offers floating tags; the Docker Hub mirror listing did not expose a pinnable version tag when checked.

### Option C: Build MinIO from source in a project Dockerfile
- Compile a pinned source tag.
- **Pros:** no third-party image.
- **Cons:** slow build (Go toolchain) and maintenance for a dev dependency.

**Recommendation:** Option A — the only checked option with a pinned, published version tag. Production uses S3, so the publisher risk is confined to development. Depends on TD-03.

**Decision:** A (`pgsty/silo:RELEASE.2026-11-12T00-00-00Z`)

**Revisions:**
- 2026-12-03 — Image changed from `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` to `pgsty/silo:RELEASE.2026-11-12T00-00-00Z`. Rationale: repository renamed on 2026-08-06 and the old tag is frozen (independent plan review). Verified with `docker pull` and `docker run`: the server starts with `server /data --console-address ":9001"` and `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`; the image ships `sh`, `bash`, `curl`, `mc` and `mcli`; `mcli ready local` reports ready and is the healthcheck.

**Note:** Chosen as recommended. The pinned image was pulled and started before implementation; Option C was not needed.

---

## TD-05: Video Worker Runtime

**Scope:** Repo-wide

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The architecture diagram shows the Video Worker as its own container. It needs the same entity, config and storage code as the API, and it must come up with the backend stack.

**Options:**

### Option A: Second entrypoint in `nestjs-project/`, own Compose service
- `src/worker.ts` boots a `WorkerModule` with `NestFactory.createApplicationContext` (no HTTP); Compose service `video-worker` uses the same dev image with FFmpeg installed.
- **Pros:** reuses entities, config, storage service and migrations; separate process and container, scalable independently; one image gives the test container FFmpeg too.
- **Cons:** API and worker share dependencies and image; the processor must be registered only in the worker module.

### Option B: Separate subproject `video-worker/`
- Own `package.json` and Dockerfile.
- **Pros:** hard isolation; smaller worker image.
- **Cons:** duplicates entity and storage code or requires monorepo tooling the project does not have.

### Option C: Processor inside the API process
- Register the `@Processor` in `AppModule`.
- **Pros:** no extra service.
- **Cons:** FFmpeg competes with HTTP traffic; contradicts the diagram and the requirement of a worker in Compose.

**Recommendation:** Option A — satisfies the separate-container architecture with no code duplication. The queue prefix is configurable (`QUEUE_PREFIX`) so test runs never share jobs with the running `video-worker`.

**Decision:** A (second entrypoint in `nestjs-project/`, `video-worker` Compose service)

**Note:** Chosen as recommended: the diagram shows a separate worker container and the project has no monorepo tooling for a second package.

---

## TD-06: FFmpeg/ffprobe Invocation and Input Access

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The worker must read duration and metadata and extract one frame from objects of up to 10GB. Two things are open: how Node calls FFmpeg and how FFmpeg reaches the file.

**Options:**

### Option A: System FFmpeg via `child_process`, reading a presigned internal URL
- Debian `ffmpeg` package in the dev image; `ffprobe -print_format json` for metadata, `ffmpeg -ss <t> -i <url> -frames:v 1` for the thumbnail; only the thumbnail is written to local temp disk.
- **Pros:** no wrapper dependency; HTTP range reads avoid downloading 10GB; no worker disk sizing problem.
- **Cons:** argument building and JSON parsing are project code; processing depends on storage availability during the whole run.

### Option B: System FFmpeg via `child_process`, downloading the object first
- Stream the whole object to a temp file, then run the same commands.
- **Pros:** deterministic local reads.
- **Cons:** needs more than 10GB of free disk per concurrent job and adds transfer time before any metadata exists.

### Option C: Wrapper libraries (`fluent-ffmpeg`, `ffmpeg-static`)
- Fluent API over the binary and/or a binary shipped through npm.
- **Pros:** less argument plumbing.
- **Cons:** `fluent-ffmpeg` is marked deprecated on npm; `ffmpeg-static` ties the binary to npm install.

**Recommendation:** Option A — two well-defined commands do not justify a wrapper, and reading by URL keeps the worker independent of file size. Thumbnail frame at 10% of the duration, JPEG, 1280px wide; processes are always spawned with an argument array (never a shell string) and a timeout.

**Decision:** A (system FFmpeg via `child_process`, presigned internal URL as input)

**Note:** Chosen as recommended: B requires more than 10GB of free disk per job, and C starts from a deprecated wrapper.

---

## TD-07: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** § Pontos de Atenção asks for a short, unique URL that never conflicts. The identifier appears in API routes and later in frontend page URLs — a shared contract.

**Options:**

### Option A: Random 11-character base64url from `node:crypto` + unique constraint
- 8 random bytes (64 bits) encoded as base64url, stored in `videos.public_id`; on unique violation, generate again.
- **Pros:** short, non-guessable, no dependency; the database guarantees uniqueness.
- **Cons:** needs a retry path; random index values.

### Option B: Expose the UUID primary key
- Use `videos.id` in URLs.
- **Pros:** nothing new to generate.
- **Cons:** 36 characters — not the short URL the plan asks for; couples public URLs to the primary key.

### Option C: `nanoid`
- Library generating URL-safe ids.
- **Pros:** configurable alphabet and length.
- **Cons:** current major is ESM-only in a project that runs Jest/ts-jest on CommonJS; adds a dependency for one line of `crypto`.

**Recommendation:** Option A — meets "short and unique" with the platform's own crypto and a constraint. Each insert retry must use a new transaction or a SAVEPOINT (`.claude/rules/typeorm-queries.md`).

**Decision:** A (11-character base64url from `node:crypto` + unique constraint)

**Note:** Chosen as recommended: short and collision-safe without a new dependency.

---

## TD-08: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Playback must start without downloading the whole file (HTTP Range / 206) and the user must be able to download it. Anonymous users watch freely. The diagram shows the frontend streaming from Object Storage.

**Options:**

### Option A: API redirects (302) to a short-lived presigned GET URL
- `GET /videos/:publicId/stream` and `/download` check the video and redirect; storage serves Range requests with `206`; download signs `response-content-disposition=attachment`.
- **Pros:** native Range support; no video bytes through the API; matches the diagram; same mechanism for thumbnails.
- **Cons:** URL expires (a very long session must request a new one); anyone holding the URL can read until expiry.

### Option B: API proxies the object, implementing Range/206
- API parses `Range`, requests the slice from storage and pipes it back.
- **Pros:** per-request authorization; storage never exposed.
- **Cons:** all playback traffic occupies the API; range handling becomes project code.

### Option C: HLS transcoding with segmented delivery
- Worker produces renditions and playlists.
- **Pros:** adaptive bitrate; broad player support.
- **Cons:** transcoding is not a capability of this phase; multiplies processing time and storage.

**Recommendation:** Option A — progressive playback with Range comes from storage, and the API stays out of the data path. The original file is served as uploaded (no transcoding), so playability depends on the browser supporting the uploaded container/codec.

**Decision:** A (302 redirect to a short-lived presigned GET URL)

**Note:** Chosen as recommended: B puts all playback traffic on the API and C adds transcoding that no capability of this phase asks for.

---

## TD-09: Video Status Lifecycle and Processing Failure

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The video is born as a draft when the upload starts and must reflect processing and failure in the database. The database write and the enqueue are two systems (TD-01), and the worker may fail transiently (storage, network) or permanently (not a video).

**Options:**

### Option A: Four states with bounded retries, driven by the application
- `draft → processing → ready | failed`. "Complete upload" sets `processing` and enqueues with `jobId = videoId`; calling it again while `processing` re-adds the same job (deduplicated). Worker: 3 attempts with exponential backoff; invalid media fails immediately; on terminal failure the video becomes `failed` with an error code. Status updates are conditional on the current status.
- **Pros:** matches the cycle in the statement; recoverable from a lost enqueue; no extra tables.
- **Cons:** no automatic reconciliation of a video left in `processing` if nobody retries.

### Option B: Option A plus a transactional outbox
- Status change and an outbox row in one transaction; a relay publishes to the queue.
- **Pros:** no dual-write gap.
- **Cons:** new table and relay process for a single event.

### Option C: Storage event notification triggers processing
- MinIO/S3 bucket notification enqueues the job when the object appears.
- **Pros:** processing starts even if the client never calls "complete".
- **Cons:** a multipart object only appears after "complete"; notification wiring differs between MinIO and S3.

**Recommendation:** Option A — smallest design that keeps the database truthful and gives a deterministic way to recover. `ready` is a processing state, not publication: draft→publish and visibility belong to Phase 04.

**Decision:** A (four states, bounded retries, idempotent "complete upload")

**Note:** Chosen as recommended: a transactional outbox (B) adds a table and a relay for one event, and storage notifications (C) do not fire before a multipart upload is completed.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Background Processing Queue | BullMQ on Redis | A |
| TD-02 | Cross-layer | Upload Strategy up to 10GB | S3 presigned multipart | A |
| TD-03 | Backend | Storage Layout, Client and Endpoints | AWS SDK v3, one private bucket, public signing endpoint | A |
| TD-04 | Repo-wide | Local MinIO Distribution | PGSTY fork (`pgsty/silo`) pinned tag | A |
| TD-05 | Repo-wide | Video Worker Runtime | Second entrypoint + `video-worker` service | A |
| TD-06 | Backend | FFmpeg/ffprobe Invocation and Input | `child_process` + presigned URL | A |
| TD-07 | Cross-layer | Unique Video URL Identifier | 11-char base64url + unique constraint | A |
| TD-08 | Cross-layer | Streaming and Download Delivery | 302 to presigned GET | A |
| TD-09 | Backend | Status Lifecycle and Failure | 4 states, bounded retries, idempotent complete | A |

_Decisions were taken by the coding agent from the evidence in each TD: the session was non-interactive (no human available to answer `plan-resolve`)._

## Sources

- npm registry (checked 2026-12-03): `@nestjs/bullmq` 11.0.4 / 12.0.2, `bullmq` 6.7.12, `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` 3.1184.0, `pg-boss` 12.40.1.
- context7: `/nestjs/bull`, `/taskforcesh/bullmq`, `/aws/aws-sdk-js-v3`.
- MinIO distribution (third-party reports): <https://github.com/lobehub/lobehub/issues/9845>, <https://www.stablebuild.com/blog/minio-images-disappeared-from-docker-hub>; tag list: <https://hub.docker.com/r/pgsty/silo/tags>; rename: <https://github.com/pgsty/minio>.
- `fluent-ffmpeg` deprecation notice: <https://npmjs.com/package/fluent-ffmpeg>.
