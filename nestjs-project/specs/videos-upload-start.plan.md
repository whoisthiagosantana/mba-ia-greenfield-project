---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: nestjs-project/test/videos-upload-start.e2e-spec.ts
---

# POST /videos/uploads Test Plan

## Application Overview

Starts a video upload: pre-registers the video as a draft in the user's channel, opens the multipart upload in object storage and returns the identifier, the video URL and the part layout. No file bytes reach the API.

## Test Scenarios

### 1. POST /videos/uploads

**Setup:** bootstrap `AppModule` as in `test/auth.e2e-spec.ts` (same pipes and filters as `main.ts`); real PostgreSQL, MinIO and Redis; clean tables in `beforeEach`; register, confirm and log in a user to obtain a token.

#### 1.1. creates-draft-and-returns-part-layout

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-03T00:00:00Z

**Steps:**
  1. POST /videos/uploads with the token and `{ fileName: "clip.mp4", contentType: "video/mp4", sizeBytes: 70000000 }`
    - expect: 201; `publicId` matches `^[A-Za-z0-9_-]{11}$`; `url` ends with `/videos/{publicId}`
    - expect: `status` is `draft`, `title` is `clip`, `partSize` is 67108864, `partCount` is 2
    - expect: one `videos` row in `draft` linked to the user's channel, with `upload_id` filled

#### 1.2. accepts-exactly-10-gib

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-03T00:00:00Z

**Steps:**
  1. POST /videos/uploads with `sizeBytes: 10737418240`
    - expect: 201 and `partCount` is 160

#### 1.3. rejects-invalid-body

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-03T00:00:00Z

**Steps:**
  1. POST /videos/uploads with `sizeBytes: 10737418241`, then with `sizeBytes: 0`, then with `contentType: "image/png"`
    - expect: each answers 400 with `error: "VALIDATION_ERROR"`
    - expect: no `videos` row is created

#### 1.4. requires-authentication

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-03T00:00:00Z

**Steps:**
  1. POST /videos/uploads with a valid body and no token
    - expect: 401

#### 1.5. is-not-throttled

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-03T00:00:00Z

**Steps:**
  1. POST /videos/uploads eleven times within one minute
    - expect: every response is 201, none is 429
