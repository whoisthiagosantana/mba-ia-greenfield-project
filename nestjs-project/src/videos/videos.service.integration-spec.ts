import type { TestingModule } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createVideosTestModule } from '../test/create-videos-test-module';
import { putPart } from '../test/create-storage-test-module';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videos: Repository<Video>;

  const input = {
    fileName: 'clip.mp4',
    contentType: 'video/mp4',
    sizeBytes: 1024,
  };

  beforeAll(async () => {
    module = await createVideosTestModule();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function createOwner() {
    const suffix = randomBytes(6).toString('hex');
    const email = `v${suffix}@example.com`;
    const user = await dataSource
      .getRepository(User)
      .save({ email, password: 'hashed' });
    const channel = await module
      .get(ChannelsService)
      .createChannel(user.id, email);
    return { user, channel };
  }

  describe('createUpload', () => {
    it('should persist a draft of the user channel with an open multipart upload', async () => {
      const { user, channel } = await createOwner();

      const created = await service.createUpload(user.id, input);

      const saved = await videos.findOneByOrFail({ id: created.id });
      expect(saved.status).toBe(VideoStatus.DRAFT);
      expect(saved.channel_id).toBe(channel.id);
      expect(saved.public_id).toBe(created.public_id);
      expect(saved.title).toBe('clip');
      expect(saved.storage_key).toBe(`videos/${saved.id}/original`);
      expect(
        await storage.listParts(saved.storage_key, saved.upload_id),
      ).toEqual([]);
      await storage.abortMultipartUpload(saved.storage_key, saved.upload_id);
    });

    it('should leave no multipart upload behind when the insert fails', async () => {
      const { user } = await createOwner();
      const open = jest.spyOn(storage, 'createMultipartUpload');

      // Longer than the column, so PostgreSQL rejects the row.
      await expect(
        service.createUpload(user.id, { ...input, title: 'x'.repeat(256) }),
      ).rejects.toThrow(/value too long/);

      const [key] = open.mock.calls[0];
      const uploadId = (await open.mock.results[0].value) as string;
      expect(await storage.listParts(key, uploadId)).toBeNull();
      expect(await videos.count()).toBe(0);
      open.mockRestore();
    });
  });

  describe('upload parts', () => {
    it('should list a part sent to its signed URL', async () => {
      const { user } = await createOwner();
      const video = await service.createUpload(user.id, input);

      const { parts } = await service.createPartUrls(
        user.id,
        video.public_id,
        [1],
      );
      await putPart(parts[0].url, Buffer.alloc(input.sizeBytes, 1));
      const status = await service.getUploadStatus(user.id, video.public_id);

      expect(status.uploadedParts).toEqual([
        { partNumber: 1, sizeBytes: input.sizeBytes },
      ]);
      await storage.abortMultipartUpload(video.storage_key, video.upload_id);
    });
  });
});
