---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.12
target_file: nestjs-project/test/videos-playback.e2e-spec.ts
---

# Public video read, stream, download and thumbnail Test Plan

## Application Overview

Anonymous access to a processed video through its unique identifier: metadata, streaming with Range, download and thumbnail, all served by storage after a redirect.

## Test Scenarios

### 1. GET /videos/:publicId and its stream, download and thumbnail routes

**Setup:** bootstrap `AppModule`; real PostgreSQL and MinIO; clean tables in `beforeEach`; seed a `ready` video by putting a small generated MP4 and a JPEG in storage and inserting the row with metadata.

#### 1.1. returns-public-metadata

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. GET /videos/{publicId} without token
    - expect: 200 with `status: "ready"`, duration, dimensions and codecs
    - expect: body has no `id`, `storageKey`, `uploadId` or `thumbnailKey`

#### 1.2. streams-with-range

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. GET /videos/{publicId}/stream without following redirects
    - expect: 302 with a `Location` header
  2. GET the location with `Range: bytes=0-1023`
    - expect: 206 with a `Content-Range` header

#### 1.3. downloads-as-attachment

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. GET /videos/{publicId}/download and follow the location
    - expect: `Content-Disposition` starts with `attachment`
    - expect: bytes equal the seeded file

#### 1.4. serves-thumbnail

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. GET /videos/{publicId}/thumbnail and follow the location
    - expect: 200 with `Content-Type: image/jpeg`

#### 1.5. hides-videos-that-are-not-ready

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Call the four routes for an unknown identifier and for videos in `draft`, `processing` and `failed`
    - expect: 404 `VIDEO_NOT_FOUND` in every case

#### 1.6. keeps-non-ascii-file-names

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-03T11:57:37Z

**Steps:**
  1. Seed a `ready` video whose original file name has accents and double quotes, GET its download route and follow the location
    - expect: 200; `Content-Disposition` starts with `attachment`, carries `filename*=UTF-8''` with the encoded name and no raw quote inside `filename="..."`
