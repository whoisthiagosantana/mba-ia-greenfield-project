---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: nestjs-project/test/videos-upload-parts.e2e-spec.ts
---

# Upload parts and status Test Plan

## Application Overview

Lets the owner obtain presigned URLs to send parts straight to storage, resume an interrupted upload and follow the video status.

## Test Scenarios

### 1. POST /videos/:publicId/upload/parts and GET /videos/:publicId/upload

**Setup:** bootstrap `AppModule`; real PostgreSQL, MinIO and Redis; clean tables in `beforeEach`; two confirmed and logged-in users (owner and other); owner starts an upload of two parts.

#### 1.1. signs-urls-that-accept-parts

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner POSTs `{ partNumbers: [1, 2] }` to the parts route
    - expect: 200 with two entries whose URL host is the one of `S3_PUBLIC_ENDPOINT`
  2. PUT the part bytes to each URL
    - expect: storage answers 200

#### 1.2. rejects-invalid-part-numbers

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner asks for part 3 of a two-part upload
    - expect: 400 `INVALID_PART_NUMBER`
  2. Owner asks for 21 part numbers
    - expect: 400 `VALIDATION_ERROR`

#### 1.3. hides-video-from-non-owner

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. The other user calls both routes for the owner's video
    - expect: 404 `VIDEO_NOT_FOUND` on both

#### 1.4. refuses-urls-outside-draft

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Set the video status to `processing`, then owner asks for part URLs
    - expect: 409 `INVALID_UPLOAD_STATE`

#### 1.5. reports-uploaded-parts

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner uploads part 1 only and GETs the upload status
    - expect: 200, `status: "draft"`, `partCount: 2`, `uploadedParts` has exactly part 1 with its size

#### 1.6. tolerates-a-finalized-multipart

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Owner uploads every part, the multipart is completed directly in storage and the video stays `draft`; GET the upload status
    - expect: 200 with every part listed in `uploadedParts`
  2. Owner asks for part URLs
    - expect: 409 `INVALID_UPLOAD_STATE`
