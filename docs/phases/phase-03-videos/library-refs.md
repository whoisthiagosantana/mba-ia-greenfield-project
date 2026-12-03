---
libs:
  "@nestjs/bullmq":
    version: "^11.0.4"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-03"
  "bullmq":
    version: "^5"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-03"
  "@aws-sdk/client-s3":
    version: "^3"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-03"
  "@aws-sdk/s3-request-presigner":
    version: "^3"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-03"
  "ffmpeg (Debian system package)":
    version: "distribution package of the dev image base (node:25.6.0-slim)"
    context7_id: "/websites/ffmpeg_ffmpeg-all"
    fetched_at: "2026-12-03"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-03T08:55:21-03:00"
---

# Library references — phase-03-videos

Versions resolved at installation (SI-03.1, `npm ls`): `@nestjs/bullmq` 11.0.5, `bullmq` 5.81.6,
`@aws-sdk/client-s3` 3.1184.0, `@aws-sdk/s3-request-presigner` 3.1184.0; `ffmpeg`/`ffprobe` 5.1.9 (Debian 12
package). BullMQ API re-checked in context7 against v5.81: `enableOfflineQueue: false` on the producer connection
makes `add` fail fast when Redis is down.

## Version discrepancies to watch

| Library | Pinned | Latest on npm | Context7 served | Note |
|---------|--------|---------------|-----------------|------|
| `@nestjs/bullmq` | ^11.0.4 | 12.0.2 | repo docs mentioning 12.0.1 | 11.0.4 peers: Nest `^10 \|\| ^11`, bullmq `^3 \|\| ^4 \|\| ^5`. Stays on the Nest 11 line. |
| `bullmq` | ^5 | 6.7.12 | current repo docs (may describe v6) | Verify each API used against the installed 5.x types. |
| `@aws-sdk/client-s3` / presigner | ^3 | 3.1184.0 | current repo | `engines.node >= 20`; keep both on the same version. |

### @nestjs/bullmq

- Root: `BullModule.forRootAsync({ inject: [queueConfig.KEY], useFactory: (cfg) => ({ connection: { host, port }, prefix }) })`.
- Queue: `BullModule.registerQueue({ name })`; inject with `@InjectQueue(name)`; test token `getQueueToken(name)` → `BullQueue_<name>`.
- Consumer: `@Processor(name, workerOptions) class X extends WorkerHost { async process(job: Job) {} }`.
- Events: `@OnWorkerEvent('failed') onFailed(job: Job, err: Error)` binds to the `Worker` of that processor.
- A `@Processor` only runs in applications that register it as a provider (register it in the worker module only).

### bullmq

- Retries are off by default: `queue.add(name, data, { attempts: 3, backoff: { type: 'exponential', delay } })`.
- `jobId` deduplicates only while the job still exists; with `removeOnComplete`/`removeOnFail` a removed job can be added again.
- `UnrecoverableError` fails a job without further attempts.
- Stalled jobs go back to waiting; beyond `maxStalledCount` (default 1) they fail with "job stalled more than allowable limit".
- Redis must run with `maxmemory-policy noeviction`.
- `prefix` namespaces all keys of a queue.

### @aws-sdk/client-s3

- Client for MinIO: `new S3Client({ endpoint, region, credentials, forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' })`.
- Multipart: `CreateMultipartUploadCommand` → `UploadPartCommand` (per part) → `ListPartsCommand` → `CompleteMultipartUploadCommand` with `{ ETag, PartNumber }` sorted by `PartNumber`.
- `ListParts` is paginated (`PartNumberMarker`, `IsTruncated`).
- Bucket bootstrap: `HeadBucketCommand`, then `CreateBucketCommand` when missing.
- Other commands used: `HeadObjectCommand` (real size), `GetObjectCommand` (stream/download/thumbnail URLs), `PutObjectCommand` (thumbnail), `DeleteObjectCommand` (rejected upload).

### @aws-sdk/s3-request-presigner

- `getSignedUrl(client, command, { expiresIn })`.
- The presigner marks the payload `UNSIGNED-PAYLOAD` and leaves `content-type` unsigned.
- With default checksum calculation (`WHEN_SUPPORTED`) a checksum is added to part commands; hence `WHEN_REQUIRED` above.
- `GetObjectCommand({ ResponseContentDisposition: 'attachment; filename="..."' })` produces the download URL.
- The URL embeds the signing host: sign client-facing URLs with the public endpoint.
- A browser client needs the `ETag` header exposed by CORS only if it reads ETags; this plan reads them server-side with `ListParts`.

### ffmpeg (Debian system package)

- Metadata: `ffprobe -v error -print_format json -show_format -show_streams <url>`.
- Thumbnail: `ffmpeg -ss <seconds> -i <url> -frames:v 1 -vf scale=1280:-2 -y <out.jpg>` (`-ss` before `-i` seeks the input).
- Network guard for HTTP input: `-rw_timeout <microseconds>` before `-i`; the process also gets a Node-side timeout.
