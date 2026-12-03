import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createVideoFixtures,
  type VideoFixtures,
} from '../src/test/video-fixtures';
import { insertVideo } from '../src/test/video-records';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { MediaService } from '../src/videos/processing/media.service';
import { thumbnailObjectKey } from '../src/videos/video-keys';
import { createE2eApp, type E2eContext } from './support/e2e-app';

const ROUTES = ['', '/stream', '/download', '/thumbnail'];

describe('Public video read, stream, download and thumbnail (e2e)', () => {
  let context: E2eContext;
  let storage: StorageService;
  let fixtures: VideoFixtures;
  let file: Buffer;
  let jpeg: Buffer;
  const keys: string[] = [];

  beforeAll(async () => {
    context = await createE2eApp();
    storage = context.module.get(StorageService);
    fixtures = await createVideoFixtures();
    const source = await fixtures.path('video');
    file = await readFile(source);
    const frame = join(fixtures.directory, 'frame.jpg');
    await new MediaService().extractThumbnail(source, 4, frame);
    jpeg = await readFile(frame);
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
    await fixtures.remove();
    await context.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(context.dataSource);
    context.throttlerStorage.storage.clear();
  });

  async function seedReadyVideo(fileName = 'clip.mp4'): Promise<Video> {
    const video = await insertVideo(context.dataSource, {
      status: VideoStatus.READY,
      original_filename: fileName,
      size_bytes: file.length,
      duration_seconds: 4,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
      bit_rate: 150000,
    });
    const thumbnailKey = thumbnailObjectKey(video.id);
    keys.push(video.storage_key, thumbnailKey);
    await storage.putObject(video.storage_key, file, 'video/mp4');
    await storage.putObject(thumbnailKey, jpeg, 'image/jpeg');
    await context.dataSource
      .getRepository(Video)
      .update({ id: video.id }, { thumbnail_key: thumbnailKey });
    return video;
  }

  const get = (path: string) => request(context.app.getHttpServer()).get(path);

  /** Calls a file route and returns where it redirects to. */
  async function locationOf(video: Video, route: string): Promise<string> {
    const res = await get(`/videos/${video.public_id}${route}`).expect(302);
    expect(res.headers['cache-control']).toBe('no-store');
    return res.headers.location;
  }

  it('returns the public metadata', async () => {
    const video = await seedReadyVideo();

    const res = await get(`/videos/${video.public_id}`).expect(200);

    expect(res.body).toMatchObject({
      publicId: video.public_id,
      status: 'ready',
      durationSeconds: 4,
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: 'aac',
      sizeBytes: file.length,
    });
    expect(Object.keys(res.body as object).sort()).toEqual([
      'audioCodec',
      'bitRate',
      'containerFormat',
      'createdAt',
      'durationSeconds',
      'height',
      'publicId',
      'sizeBytes',
      'status',
      'title',
      'url',
      'videoCodec',
      'width',
    ]);
  });

  it('streams with Range', async () => {
    const video = await seedReadyVideo();

    const response = await fetch(await locationOf(video, '/stream'), {
      headers: { Range: 'bytes=0-1023' },
    });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(
      `bytes 0-1023/${file.length}`,
    );
  });

  it('downloads as an attachment', async () => {
    const video = await seedReadyVideo();

    const response = await fetch(await locationOf(video, '/download'));

    expect(response.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(Buffer.from(await response.arrayBuffer()).equals(file)).toBe(true);
  });

  it('serves the thumbnail', async () => {
    const video = await seedReadyVideo();

    const response = await fetch(await locationOf(video, '/thumbnail'));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
  });

  it('hides videos that are not ready', async () => {
    const hidden = ['unknownId00'];
    for (const status of [
      VideoStatus.DRAFT,
      VideoStatus.PROCESSING,
      VideoStatus.FAILED,
    ]) {
      hidden.push(
        (await insertVideo(context.dataSource, { status })).public_id,
      );
    }

    for (const publicId of hidden) {
      for (const route of ROUTES) {
        const res = await get(`/videos/${publicId}${route}`).expect(404);
        expect((res.body as { error: string }).error).toBe('VIDEO_NOT_FOUND');
      }
    }
  });

  it('keeps non-ASCII file names', async () => {
    const video = await seedReadyVideo('Férias "no" Rio.mp4');

    const response = await fetch(await locationOf(video, '/download'));

    expect(response.status).toBe(200);
    const disposition = response.headers.get('content-disposition');
    expect(disposition).toMatch(/^attachment; filename="[^"]*";/);
    expect(disposition).toContain(
      "filename*=UTF-8''F%C3%A9rias%20%22no%22%20Rio.mp4",
    );
  });

  it('allows more anonymous reads than the default limit', async () => {
    const video = await seedReadyVideo();

    for (let call = 0; call < 15; call++) {
      await get(`/videos/${video.public_id}`).expect(200);
    }
  });
});
