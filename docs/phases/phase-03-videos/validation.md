---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 5
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-03T08:42:37-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-03T08:41:36-03:00"
issues:
  - { id: IC-1, status: resolved, summary: "Testing guide prescribes filesystem storage; phase requires real MinIO", resolved_by: clarification }
  - { id: IC-2, status: resolved, summary: "Global 10 req/min throttle collides with upload parts and playback routes", resolved_by: phase-02-auth/TD-08 }
  - { id: AMB-1, status: resolved, summary: "Access rule for reading and streaming videos in Phase 03 not stated", resolved_by: clarification }
  - { id: AMB-2, status: resolved, summary: "Which metadata and which input file types are in scope", resolved_by: clarification }
  - { id: DG-1, status: resolved, summary: "No way to resolve the channel of the authenticated user", resolved_by: clarification }
  - { id: DG-2, status: resolved, summary: "DB test suites are not forced to run in band", resolved_by: clarification }
  - { id: OQ-1, status: resolved, summary: "TD-01 pending — queue", resolved_by: phase-03-videos/TD-01 }
  - { id: OQ-2, status: resolved, summary: "TD-02 pending — upload strategy", resolved_by: phase-03-videos/TD-02 }
  - { id: OQ-3, status: resolved, summary: "TD-03 pending — storage layout, client, endpoints", resolved_by: phase-03-videos/TD-03 }
  - { id: OQ-4, status: resolved, summary: "TD-04 pending — local MinIO distribution", resolved_by: phase-03-videos/TD-04 }
  - { id: OQ-5, status: resolved, summary: "TD-05 pending — worker runtime", resolved_by: phase-03-videos/TD-05 }
  - { id: OQ-6, status: resolved, summary: "TD-06 pending — FFmpeg invocation and input", resolved_by: phase-03-videos/TD-06 }
  - { id: OQ-7, status: resolved, summary: "TD-07 pending — unique URL identifier", resolved_by: phase-03-videos/TD-07 }
  - { id: OQ-8, status: resolved, summary: "TD-08 pending — streaming and download", resolved_by: phase-03-videos/TD-08 }
  - { id: OQ-9, status: resolved, summary: "TD-09 pending — status lifecycle and failure", resolved_by: phase-03-videos/TD-09 }
  - { id: ICC-1, status: resolved, summary: "Client-facing storage URL vs 'never localhost' networking rule", resolved_by: clarification }
  - { id: AMB-3, status: resolved, summary: "How video-worker comes up before dependencies are installed", resolved_by: clarification }
  - { id: IC-3, status: open, summary: "TD-04 pins pgsty/minio, renamed to pgsty/silo; tag is frozen" }
  - { id: DG-3, status: open, summary: "MediaService depends on StorageService and jest env, not only on FFmpeg" }
  - { id: AMB-4, status: open, summary: "State after multipart is finalized but enqueue or DB step fails" }
  - { id: AMB-5, status: open, summary: "CompleteMultipartUpload errors (EntityTooSmall, InvalidPart) undefined" }
  - { id: AMB-6, status: open, summary: "10 GiB proof has no explicit free-disk floor" }
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

- **IC-3** — TD-04 pins `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` and calls it a "maintained rebuild", but the
  repository was renamed to `pgsty/silo` on 2026-08-06 and that tag is frozen. Explicit choice: (a) revise TD-04 to
  the current `pgsty/silo` tag; (b) keep the frozen tag; (c) build from source.

### Ambiguities

- **AMB-4** — "Complete upload" finalizes the multipart before the status change and the enqueue; the behaviour of the
  upload routes after a failure in between is not defined (`ListParts` answers `NoSuchUpload`). Explicit choice:
  (a) keep `processing` when the enqueue fails and make upload routes tolerate a finalized multipart; (b) revert to
  `draft` and re-create the multipart.
- **AMB-5** — A rejected `CompleteMultipartUpload` (`EntityTooSmall`, `InvalidPart`) has no domain error. Explicit
  choice: (a) map to a 409 domain code; (b) leave as 500.
- **AMB-6** — The 10 GiB proof states no minimum free space. Explicit choice: set the floor on the disk that holds the
  storage data.

### Missing Decisions

_None._

### Dependency Gaps

- **DG-3** — "Geração automática de thumbnail" reads objects through a presigned internal URL, so the media step needs
  the storage service and the test environment setup besides FFmpeg; that ordering is not documented. Explicit choice:
  declare both as dependencies of the media step.

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

_UI scope: not applicable. The literal substring rule of `plan-context` Step 0.5 would match "ui" inside
"arquivos"; no capability of this phase asks for a screen and the challenge statement defines a backend delivery._

## Validation rounds

| Round | Verdict | New issues | Followed by |
|-------|---------|------------|-------------|
| 1 | dirty | IC-1, IC-2, AMB-1, AMB-2, DG-1, DG-2, OQ-1…OQ-9 (15) | resolve: nine TDs decided, library-refs written, six clarifications, revision on phase-02-auth/TD-08 |
| 2 | dirty | ICC-1, AMB-3 (2, both raised by the decisions of round 1) | resolve: two clarifications in context.md |
| 3 | clean | — | plan-build |
| 4 | dirty | IC-3, DG-3, AMB-4, AMB-5, AMB-6 (5, from the independent plan review) | resolve (round 5) |

_Rounds 1–3 were run by the agent that wrote the artifacts, without shell access. Round 4 ran with shell access (real
mtimes) and ingests the findings of an independent read-only review of the plan._

## Resolved Issues

- **IC-1** _(resolved_by clarification)_ — Real MinIO/Redis rule this phase; guide section updated by SI-03.1.
- **IC-2** _(resolved_by phase-02-auth/TD-08 revision)_ — Videos controller uses `@SkipThrottle()`.
- **AMB-1** _(resolved_by clarification)_ — Public reads only for `ready`; others `404 VIDEO_NOT_FOUND`.
- **AMB-2** _(resolved_by clarification)_ — Metadata set and input rules fixed.
- **DG-1** _(resolved_by clarification)_ — Channel lookup added to `ChannelsService`.
- **DG-2** _(resolved_by clarification)_ — `maxWorkers: 1` in both Jest configs.
- **OQ-1 … OQ-9** _(resolved_by phase-03-videos/TD-01 … TD-09)_ — TDs decided.
- **ICC-1** _(resolved_by clarification)_ — `S3_PUBLIC_ENDPOINT` is a client-facing URL host, not a service address.
- **AMB-3** _(resolved_by clarification)_ — Worker command waits for installed dependencies; migrations stay manual.
