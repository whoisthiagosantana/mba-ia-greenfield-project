import { getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { StorageService } from './storage/storage.service';
import { cleanAllTables } from './test/create-test-data-source';
import { createVideoFixtures, type VideoFixtures } from './test/video-fixtures';
import { insertVideo, waitForOutcome } from './test/video-records';
import { Video, VideoStatus } from './videos/entities/video.entity';
import {
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from './videos/processing/video-processing.queue';
import { VideoProcessingService } from './videos/processing/video-processing.service';
import { VideoProcessor } from './videos/processing/video.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let queue: Queue<ProcessVideoJobData>;
  let fixtures: VideoFixtures;
  const keys: string[] = [];

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    dataSource = module.get(DataSource);
    storage = module.get(StorageService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await queue.obliterate({ force: true });
    await module.init();
    fixtures = await createVideoFixtures();
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
    await queue.obliterate({ force: true });
    await fixtures.remove();
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function videoWith(content: Buffer | null): Promise<Video> {
    const video = await insertVideo(dataSource);
    keys.push(video.storage_key, `videos/${video.id}/thumbnail.jpg`);
    if (content) {
      await storage.putObject(video.storage_key, content, 'video/mp4');
    }
    return video;
  }

  const publish = (video: Video) =>
    queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: video.id },
    );

  async function waitUntilJobIsGone(id: string): Promise<void> {
    while (await queue.getJob(id)) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it('should take a valid video to ready with metadata and thumbnail', async () => {
    const video = await videoWith(await fixtures.read('video'));

    await publish(video);
    const done = await waitForOutcome(dataSource, video.id, 20_000);

    expect(done).toMatchObject({
      status: VideoStatus.READY,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      thumbnail_key: `videos/${video.id}/thumbnail.jpg`,
      processing_error: null,
    });
    expect(done.duration_seconds).toBeCloseTo(4, 0);
    expect(done.container_format).toContain('mp4');
    expect(await storage.headObject(done.thumbnail_key!)).toMatchObject({
      contentType: 'image/jpeg',
    });
  });

  it('should leave a ready video untouched when its job runs again', async () => {
    const video = await videoWith(await fixtures.read('video'));
    await publish(video);
    const first = await waitForOutcome(dataSource, video.id, 20_000);
    await waitUntilJobIsGone(video.id);

    await publish(video);
    await waitUntilJobIsGone(video.id);

    const after = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(after).toEqual(first);
  });

  it('should fail a file that is not a video in a single attempt', async () => {
    const processing = module.get(VideoProcessingService);
    const attempts = jest.spyOn(processing, 'process');
    const video = await videoWith(await fixtures.read('garbage'));

    await publish(video);
    const done = await waitForOutcome(dataSource, video.id, 20_000);
    await waitUntilJobIsGone(video.id);

    expect(done.status).toBe(VideoStatus.FAILED);
    expect(done.processing_error).toBe('INVALID_MEDIA');
    expect(attempts).toHaveBeenCalledTimes(1);
    attempts.mockRestore();
  });

  it('should give up after three attempts on a persistent failure', async () => {
    const processing = module.get(VideoProcessingService);
    const attempts = jest.spyOn(processing, 'process');
    // No object in storage: every read answers 404.
    const video = await videoWith(null);

    await publish(video);
    const done = await waitForOutcome(dataSource, video.id, 40_000);

    expect(done.status).toBe(VideoStatus.FAILED);
    expect(done.processing_error).toBe('PROCESSING_FAILED');
    expect(attempts).toHaveBeenCalledTimes(3);
    attempts.mockRestore();
  }, 60_000);

  it('should not register any consumer in the API', async () => {
    const api = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    expect(() => api.get(VideoProcessor, { strict: false })).toThrow();

    await api.close();
  });
});
