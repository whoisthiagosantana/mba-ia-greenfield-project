---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: nestjs-project/test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/:publicId/upload/complete Test Plan

## Application Overview

Closes the multipart upload after checking the parts, moves the video to `processing` and publishes the processing job.

## Test Scenarios

### 1. POST /videos/:publicId/upload/complete

**Setup:** bootstrap `AppModule` only (no worker), so jobs stay in the test queue; real PostgreSQL, MinIO and Redis; clean tables and obliterate the test queue in `beforeEach`; owner starts an upload.

#### 1.1. completes-and-enqueues

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner sends every part and POSTs complete
    - expect: 202 with `status: "processing"`
    - expect: the object exists in storage with the declared size
    - expect: one waiting job with data `{ videoId }`

#### 1.2. refuses-missing-part

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner POSTs complete with one part missing
    - expect: 409 `UPLOAD_INCOMPLETE`; video stays `draft`; no job

#### 1.3. refuses-size-mismatch

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner declares a size, uploads a last part of a different size and POSTs complete
    - expect: 409 `UPLOAD_SIZE_MISMATCH`; video stays `draft`; no job

#### 1.4. is-idempotent-while-processing

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner POSTs complete twice
    - expect: both answer 202; the queue holds a single job

#### 1.5. refuses-terminal-status

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Set the video to `ready`, POST complete; set it to `failed`, POST complete
    - expect: 409 `INVALID_UPLOAD_STATE` on both

#### 1.6. recovers-from-enqueue-failure

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. With the producer failing once (spy on the real provider), POST complete
    - expect: 5xx and the video stays `processing`
  2. POST complete again
    - expect: 202 and one job in the queue

_Why a spy here:_ every other dependency is real; stopping the shared Redis service in the middle of a suite would
break the other suites, so only the single enqueue call is forced to fail.

#### 1.7. refuses-parts-rejected-by-storage

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner declares more than 64 MiB, sends a first part smaller than 5 MiB and a last part completing the exact sum, then POSTs complete
    - expect: 409 `UPLOAD_INVALID_PARTS`; video stays `draft`; no job
