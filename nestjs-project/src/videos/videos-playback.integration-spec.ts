import type { TestingModule } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createVideosTestModule } from '../test/create-videos-test-module';
import { insertVideo } from '../test/video-records';
import { VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

describe('VideosService public reading (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  const content = randomBytes(2048);
  const keys: string[] = [];

  beforeAll(async () => {
    module = await createVideosTestModule();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function readyVideo(fileName: string) {
    const video = await insertVideo(dataSource, {
      status: VideoStatus.READY,
      original_filename: fileName,
    });
    keys.push(video.storage_key);
    await storage.putObject(video.storage_key, content, 'video/mp4');
    return video;
  }

  it('should sign a stream URL that serves byte ranges', async () => {
    const video = await readyVideo('clip.mp4');

    const response = await fetch(await service.getStreamUrl(video.public_id), {
      headers: { Range: 'bytes=0-1023' },
    });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 0-1023/2048');
  });

  it('should download a name with accents and quotes as an attachment', async () => {
    const video = await readyVideo('Férias "no" Rio.mp4');

    const response = await fetch(await service.getDownloadUrl(video.public_id));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="F_rias _no_ Rio.mp4"; filename*=UTF-8''F%C3%A9rias%20%22no%22%20Rio.mp4`,
    );
    expect(Buffer.from(await response.arrayBuffer()).equals(content)).toBe(
      true,
    );
  });
});
