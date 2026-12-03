import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { putPart } from '../src/test/create-storage-test-module';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { VideoProcessingProducer } from '../src/videos/processing/video-processing.producer';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from '../src/videos/processing/video-processing.queue';
import { createE2eApp, signUp, type E2eContext } from './support/e2e-app';

const PART_SIZE = 67108864;
const SMALL = 1024;

describe('POST /videos/:publicId/upload/complete (e2e)', () => {
  let context: E2eContext;
  let queue: Queue<ProcessVideoJobData>;
  let token: string;
  const started: string[] = [];

  beforeAll(async () => {
    context = await createE2eApp();
    queue = context.module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await queue.waitUntilReady();
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await context.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(context.dataSource);
    await queue.obliterate({ force: true });
    context.throttlerStorage.storage.clear();
    token = (await signUp(context.app)).accessToken;
    started.length = 0;
  });

  afterEach(async () => {
    const storage = context.module.get(StorageService);
    for (const publicId of started) {
      const video = await findVideo(publicId);
      await storage.abortMultipartUpload(video.storage_key, video.upload_id);
      await storage.deleteObject(video.storage_key);
    }
  });

  const videos = () => context.dataSource.getRepository(Video);
  const findVideo = (publicId: string) =>
    videos().findOneByOrFail({ public_id: publicId });

  const post = (url: string) =>
    request(context.app.getHttpServer())
      .post(url)
      .set('Authorization', `Bearer ${token}`);

  const complete = (publicId: string) =>
    post(`/videos/${publicId}/upload/complete`);

  /** Starts an upload and sends one part of each of the given sizes. */
  async function startUpload(
    sizeBytes: number,
    partSizes: number[],
  ): Promise<string> {
    const created = await post('/videos/uploads')
      .send({ fileName: 'clip.mp4', contentType: 'video/mp4', sizeBytes })
      .expect(201);
    const { publicId } = created.body as { publicId: string };
    started.push(publicId);
    if (partSizes.length === 0) return publicId;

    const signed = await post(`/videos/${publicId}/upload/parts`)
      .send({ partNumbers: partSizes.map((_, index) => index + 1) })
      .expect(200);
    const { parts } = signed.body as { parts: { url: string }[] };
    for (const [index, part] of parts.entries()) {
      await putPart(part.url, Buffer.alloc(partSizes[index], 1));
    }
    return publicId;
  }

  const errorOf = (body: unknown) => (body as { error: string }).error;

  async function expectUntouchedDraft(publicId: string): Promise<void> {
    expect((await findVideo(publicId)).status).toBe(VideoStatus.DRAFT);
    expect(await queue.getJobs(['waiting'])).toEqual([]);
  }

  it('completes and enqueues', async () => {
    const publicId = await startUpload(PART_SIZE + SMALL, [PART_SIZE, SMALL]);

    const res = await complete(publicId).expect(202);

    expect(res.body).toEqual({ publicId, status: 'processing' });
    const video = await findVideo(publicId);
    const object = await context.module
      .get(StorageService)
      .headObject(video.storage_key);
    expect(object?.sizeBytes).toBe(PART_SIZE + SMALL);
    const jobs = await queue.getJobs(['waiting']);
    expect(jobs.map((job) => job.data)).toEqual([{ videoId: video.id }]);
  });

  it('refuses a missing part', async () => {
    const publicId = await startUpload(PART_SIZE + SMALL, [PART_SIZE]);

    const res = await complete(publicId).expect(409);

    expect(errorOf(res.body)).toBe('UPLOAD_INCOMPLETE');
    await expectUntouchedDraft(publicId);
  });

  it('refuses a size mismatch', async () => {
    const publicId = await startUpload(SMALL, [SMALL - 1]);

    const res = await complete(publicId).expect(409);

    expect(errorOf(res.body)).toBe('UPLOAD_SIZE_MISMATCH');
    await expectUntouchedDraft(publicId);
  });

  it('is idempotent while processing', async () => {
    const publicId = await startUpload(SMALL, [SMALL]);

    await complete(publicId).expect(202);
    await complete(publicId).expect(202);

    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
  });

  it('refuses a terminal status', async () => {
    const publicId = await startUpload(SMALL, []);

    for (const status of [VideoStatus.READY, VideoStatus.FAILED]) {
      await videos().update({ public_id: publicId }, { status });
      const res = await complete(publicId).expect(409);
      expect(errorOf(res.body)).toBe('INVALID_UPLOAD_STATE');
    }
  });

  it('recovers from an enqueue failure', async () => {
    const publicId = await startUpload(SMALL, [SMALL]);
    // Stopping the shared Redis would break other suites, so one call is forced to fail.
    const spy = jest
      .spyOn(context.module.get(VideoProcessingProducer), 'enqueue')
      .mockRejectedValueOnce(new Error('redis is down'));

    await complete(publicId).expect(500);
    expect((await findVideo(publicId)).status).toBe(VideoStatus.PROCESSING);

    await complete(publicId).expect(202);
    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
    spy.mockRestore();
  });

  it('refuses parts rejected by the storage', async () => {
    const publicId = await startUpload(PART_SIZE + SMALL, [SMALL, PART_SIZE]);

    const res = await complete(publicId).expect(409);

    expect(errorOf(res.body)).toBe('UPLOAD_INVALID_PARTS');
    await expectUntouchedDraft(publicId);
  });
});
