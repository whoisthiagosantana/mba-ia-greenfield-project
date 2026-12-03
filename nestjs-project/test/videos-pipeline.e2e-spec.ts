import { getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { appendFile, readFile, stat } from 'node:fs/promises';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { putPart } from '../src/test/create-storage-test-module';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createVideoFixtures,
  type VideoFixtures,
} from '../src/test/video-fixtures';
import { waitForOutcome } from '../src/test/video-records';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { VIDEO_PROCESSING_QUEUE } from '../src/videos/processing/video-processing.queue';
import { WorkerModule } from '../src/worker.module';
import { createE2eApp, signUp, type E2eContext } from './support/e2e-app';

/** A real MP4 followed by a `free` box, so that it needs a second part. */
async function buildMultipartVideo(fixtures: VideoFixtures): Promise<Buffer> {
  const path = await fixtures.path('video');
  const padding = Buffer.alloc(68 * 1024 * 1024 - (await stat(path)).size);
  padding.writeUInt32BE(padding.length, 0);
  padding.write('free', 4, 'ascii');
  await appendFile(path, padding);
  return readFile(path);
}

describe('Video pipeline (e2e)', () => {
  let api: E2eContext;
  let worker: TestingModule;
  let fixtures: VideoFixtures;
  let file: Buffer;

  beforeAll(async () => {
    api = await createE2eApp();
    await cleanAllTables(api.dataSource);
    const queue = api.module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await queue.waitUntilReady();
    await queue.obliterate({ force: true });
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
    fixtures = await createVideoFixtures();
    file = await buildMultipartVideo(fixtures);
  });

  afterAll(async () => {
    await fixtures.remove();
    await worker.close();
    await api.app.close();
  });

  it('takes a multipart upload to a playable and downloadable video', async () => {
    const server = () => request(api.app.getHttpServer());
    const { accessToken } = await signUp(api.app);
    const asOwner = (url: string) =>
      server().post(url).set('Authorization', `Bearer ${accessToken}`);

    const created = await asOwner('/videos/uploads')
      .send({
        fileName: 'pipeline.mp4',
        contentType: 'video/mp4',
        sizeBytes: file.length,
      })
      .expect(201);
    const { publicId, partSize, partCount } = created.body as {
      publicId: string;
      partSize: number;
      partCount: number;
    };
    expect(partCount).toBe(2);

    const signed = await asOwner(`/videos/${publicId}/upload/parts`)
      .send({ partNumbers: [1, 2] })
      .expect(200);
    for (const part of (
      signed.body as { parts: { partNumber: number; url: string }[] }
    ).parts) {
      const start = (part.partNumber - 1) * partSize;
      await putPart(part.url, file.subarray(start, start + partSize));
    }
    await asOwner(`/videos/${publicId}/upload/complete`).expect(202);

    const videos = api.dataSource.getRepository(Video);
    const { id, storage_key } = await videos.findOneByOrFail({
      public_id: publicId,
    });
    const done = await waitForOutcome(api.dataSource, id, 30_000);
    expect(done.status).toBe(VideoStatus.READY);

    const details = await server().get(`/videos/${publicId}`).expect(200);
    expect(details.body).toMatchObject({
      status: 'ready',
      width: 320,
      height: 240,
      sizeBytes: file.length,
    });

    const locationOf = async (route: string) =>
      (await server().get(`/videos/${publicId}/${route}`).expect(302)).headers
        .location;

    const range = await fetch(await locationOf('stream'), {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(range.status).toBe(206);
    expect(range.headers.get('content-range')).toBe(
      `bytes 0-1023/${file.length}`,
    );

    const download = await fetch(await locationOf('download'));
    expect(Buffer.from(await download.arrayBuffer()).equals(file)).toBe(true);

    const thumbnail = await fetch(await locationOf('thumbnail'));
    expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');

    const storage = api.module.get(StorageService);
    await storage.deleteObject(storage_key);
    await storage.deleteObject(done.thumbnail_key!);
  }, 90_000);
});
