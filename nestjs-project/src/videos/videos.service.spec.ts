import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import appConfig from '../config/app.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { PUBLIC_ID_MAX_ATTEMPTS } from './videos.constants';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  InvalidUploadStateException,
  VideoNotFoundException,
} from './videos.exceptions';
import { VideosService } from './videos.service';

function publicIdCollision(): QueryFailedError {
  return new QueryFailedError(
    'INSERT',
    [],
    Object.assign(new Error('duplicate key'), {
      code: '23505',
      detail: 'Key (public_id)=(abc) already exists.',
    }),
  );
}

describe('VideosService', () => {
  let service: VideosService;
  const videos = {
    create: jest.fn((data: Partial<Video>) => data),
    insert: jest.fn(),
    findOneBy: jest.fn(),
  };
  const channels = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    listParts: jest.fn(),
    headObject: jest.fn(),
    getPartUploadUrl: jest.fn(),
    uploadUrlTtlSeconds: 3600,
  };

  const input = {
    fileName: 'holiday.in.rio.mp4',
    contentType: 'video/mp4',
    sizeBytes: 1024,
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    videos.create.mockImplementation((data) => data);
    channels.findByUserId.mockResolvedValue({ id: 'channel-id' });
    storage.createMultipartUpload.mockResolvedValue('upload-id');
    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: ChannelsService, useValue: channels },
        { provide: StorageService, useValue: storage },
        { provide: appConfig.KEY, useValue: { url: 'http://app.test' } },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('buildVideoUrl', () => {
    it('should point to the video under the application URL', () => {
      expect(service.buildVideoUrl('abc')).toBe('http://app.test/videos/abc');
    });
  });

  describe('createUpload', () => {
    it('should register a draft titled after the file name without extension', async () => {
      const video = await service.createUpload('user-id', input);

      expect(video.status).toBe(VideoStatus.DRAFT);
      expect(video.title).toBe('holiday.in.rio');
      expect(video.channel_id).toBe('channel-id');
      expect(video.upload_id).toBe('upload-id');
      expect(video.storage_key).toBe(`videos/${video.id}/original`);
    });

    it('should keep the informed title', async () => {
      const video = await service.createUpload('user-id', {
        ...input,
        title: 'My trip',
      });

      expect(video.title).toBe('My trip');
    });

    it('should refuse a user without a channel before touching the storage', async () => {
      channels.findByUserId.mockResolvedValue(null);

      await expect(
        service.createUpload('user-id', input),
      ).rejects.toBeInstanceOf(ChannelNotFoundException);
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('should retry with another public id on collision', async () => {
      videos.insert.mockRejectedValueOnce(publicIdCollision());

      const video = await service.createUpload('user-id', input);

      const attempted = videos.insert.mock.calls.map(
        ([data]) => (data as Video).public_id,
      );
      expect(attempted).toHaveLength(2);
      expect(attempted[0]).not.toBe(attempted[1]);
      expect(video.public_id).toBe(attempted[1]);
      expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
    });

    it('should give up after the attempt limit and abort the multipart upload', async () => {
      videos.insert.mockRejectedValue(publicIdCollision());

      await expect(
        service.createUpload('user-id', input),
      ).rejects.toBeInstanceOf(QueryFailedError);
      expect(videos.insert).toHaveBeenCalledTimes(PUBLIC_ID_MAX_ATTEMPTS);
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original$/),
        'upload-id',
      );
    });

    it('should not retry other insert failures, only abort and rethrow', async () => {
      const failure = new Error('database is down');
      videos.insert.mockRejectedValue(failure);

      await expect(service.createUpload('user-id', input)).rejects.toBe(
        failure,
      );
      expect(videos.insert).toHaveBeenCalledTimes(1);
      expect(storage.abortMultipartUpload).toHaveBeenCalledTimes(1);
    });
  });

  describe('upload parts and status', () => {
    const owned = {
      public_id: 'abc',
      status: VideoStatus.DRAFT,
      size_bytes: 70000000,
      storage_key: 'videos/id/original',
      upload_id: 'upload-id',
    };

    beforeEach(() => {
      videos.findOneBy.mockResolvedValue({ ...owned });
      storage.listParts.mockResolvedValue([]);
      storage.getPartUploadUrl.mockResolvedValue('http://signed');
    });

    it('should look the video up inside the channel of the user only', async () => {
      videos.findOneBy.mockResolvedValue(null);

      await expect(
        service.getUploadStatus('user-id', 'abc'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      expect(videos.findOneBy).toHaveBeenCalledWith({
        public_id: 'abc',
        channel_id: 'channel-id',
      });
    });

    it('should report a user without a channel as video not found', async () => {
      channels.findByUserId.mockResolvedValue(null);

      await expect(
        service.createPartUrls('user-id', 'abc', [1]),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('should sign one URL per requested part', async () => {
      const result = await service.createPartUrls('user-id', 'abc', [1, 2]);

      expect(result).toEqual({
        parts: [
          { partNumber: 1, url: 'http://signed' },
          { partNumber: 2, url: 'http://signed' },
        ],
        expiresInSeconds: 3600,
      });
    });

    it('should refuse a part above the part count', async () => {
      await expect(
        service.createPartUrls('user-id', 'abc', [1, 3]),
      ).rejects.toBeInstanceOf(InvalidPartNumberException);
      expect(storage.getPartUploadUrl).not.toHaveBeenCalled();
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY, VideoStatus.FAILED])(
      'should refuse URLs and list no parts when %s',
      async (status) => {
        videos.findOneBy.mockResolvedValue({ ...owned, status });

        await expect(
          service.createPartUrls('user-id', 'abc', [1]),
        ).rejects.toBeInstanceOf(InvalidUploadStateException);
        const result = await service.getUploadStatus('user-id', 'abc');
        expect(result.uploadedParts).toEqual([]);
        expect(storage.listParts).not.toHaveBeenCalled();
      },
    );

    it('should refuse URLs when the multipart upload is gone', async () => {
      storage.listParts.mockResolvedValue(null);

      await expect(
        service.createPartUrls('user-id', 'abc', [1]),
      ).rejects.toBeInstanceOf(InvalidUploadStateException);
    });

    it('should derive every part from the object of a finalized upload', async () => {
      storage.listParts.mockResolvedValue(null);
      storage.headObject.mockResolvedValue({ sizeBytes: 70000000 });

      const result = await service.getUploadStatus('user-id', 'abc');

      expect(result.uploadedParts).toEqual([
        { partNumber: 1, sizeBytes: 67108864 },
        { partNumber: 2, sizeBytes: 2891136 },
      ]);
    });

    it('should list no parts when neither upload nor object exist', async () => {
      storage.listParts.mockResolvedValue(null);
      storage.headObject.mockResolvedValue(null);

      const result = await service.getUploadStatus('user-id', 'abc');

      expect(result.uploadedParts).toEqual([]);
    });
  });
});
