import { getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue, Worker } from 'bullmq';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import queueConfig from '../../config/queue.config';
import { cleanAllTables } from '../../test/create-test-data-source';
import { insertVideo, waitForOutcome } from '../../test/video-records';
import { WorkerModule } from '../../worker.module';
import { VideoStatus } from '../entities/video.entity';
import {
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from './video-processing.queue';
import { VideoProcessingService } from './video-processing.service';

const LOCK_MS = 200;

describe('Stalled processing job (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let queue: Queue<ProcessVideoJobData>;

  beforeAll(async () => {
    // Compiled but not started: no consumer until the job has been abandoned.
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    dataSource = module.get(DataSource);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  /** Takes the job and never renews its lock, like a worker that died. */
  async function abandonOnce(): Promise<void> {
    const { host, port, prefix } = queueConfig();
    const dying = new Worker(VIDEO_PROCESSING_QUEUE, null, {
      connection: { host, port },
      prefix,
      lockDuration: LOCK_MS,
      stalledInterval: LOCK_MS,
    });
    expect(await dying.getNextJob('dead-worker')).toBeDefined();
    await dying.startStalledCheckTimer();
    // One check marks the active job, a later one finds its lock expired.
    while ((await queue.getJobCountByTypes('waiting')) === 0) {
      await sleep(LOCK_MS);
    }
    await dying.close(true);
  }

  it('should fail the video when the job stalls beyond the limit', async () => {
    const video = await insertVideo(dataSource);
    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: video.id },
    );
    // BullMQ tolerates one stall by default; the second one is fatal.
    await abandonOnce();
    await abandonOnce();
    const attempts = jest.spyOn(module.get(VideoProcessingService), 'process');

    await module.init();
    const done = await waitForOutcome(dataSource, video.id, 20_000);

    expect(done.status).toBe(VideoStatus.FAILED);
    expect(done.processing_error).toBe('PROCESSING_FAILED');
    expect(attempts).not.toHaveBeenCalled();
  });
});
