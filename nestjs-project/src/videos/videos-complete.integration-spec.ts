import { getQueueToken } from '@nestjs/bullmq';
import type { TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { randomBytes } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { StorageService } from '../storage/storage.service';
import { putPart } from '../test/create-storage-test-module';
import { cleanAllTables } from '../test/create-test-data-source';
import { createVideosTestModule } from '../test/create-videos-test-module';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from './processing/video-processing.queue';
import { UPLOAD_PART_SIZE_BYTES } from './videos.constants';
import { UploadInvalidPartsException } from './videos.exceptions';
import { VideosService } from './videos.service';

describe('VideosService.completeUpload (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let queue: Queue<ProcessVideoJobData>;

  beforeAll(async () => {
    module = await createVideosTestModule();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await queue.waitUntilReady();
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
  });

  /** Starts an upload and sends one part of each of the given sizes. */
  async function startUpload(sizeBytes: number, partSizes: number[]) {
    const email = `c${randomBytes(6).toString('hex')}@example.com`;
    const user = await dataSource
      .getRepository(User)
      .save({ email, password: 'hashed' });
    await module.get(ChannelsService).createChannel(user.id, email);
    const video = await service.createUpload(user.id, {
      fileName: 'clip.mp4',
      contentType: 'video/mp4',
      sizeBytes,
    });
    const { parts } = await service.createPartUrls(
      user.id,
      video.public_id,
      partSizes.map((_, index) => index + 1),
    );
    for (const [index, part] of parts.entries()) {
      await putPart(part.url, Buffer.alloc(partSizes[index], 1));
    }
    const complete = () => service.completeUpload(user.id, video.public_id);
    return { video, complete };
  }

  const statusOf = async (id: string) =>
    (await videos.findOneByOrFail({ id })).status;

  it('should store the object and publish a single job across repeated calls', async () => {
    const { video, complete } = await startUpload(2048, [2048]);

    await complete();
    await complete();

    expect(await statusOf(video.id)).toBe(VideoStatus.PROCESSING);
    expect((await storage.headObject(video.storage_key))?.sizeBytes).toBe(2048);
    const jobs = await queue.getJobs(['waiting']);
    expect(jobs.map((job) => job.data)).toEqual([{ videoId: video.id }]);
    await storage.deleteObject(video.storage_key);
  });

  it('should keep the draft when a non-final part is below 5 MiB', async () => {
    const small = 1024;
    const { video, complete } = await startUpload(
      UPLOAD_PART_SIZE_BYTES + small,
      [small, UPLOAD_PART_SIZE_BYTES],
    );

    await expect(complete()).rejects.toBeInstanceOf(
      UploadInvalidPartsException,
    );

    expect(await statusOf(video.id)).toBe(VideoStatus.DRAFT);
    expect(await queue.getJobs(['waiting'])).toEqual([]);
    await storage.abortMultipartUpload(video.storage_key, video.upload_id);
  });

  it('should complete from the object when the upload was already finalized', async () => {
    const { video, complete } = await startUpload(2048, [2048]);
    const parts = await storage.listParts(video.storage_key, video.upload_id);
    await storage.completeMultipartUpload(
      video.storage_key,
      video.upload_id,
      parts!,
    );

    await complete();

    expect(await statusOf(video.id)).toBe(VideoStatus.PROCESSING);
    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
    await storage.deleteObject(video.storage_key);
  });
});
