import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import appConfig from '../config/app.config';
import {
  InvalidUploadPartsError,
  MultipartUploadNotFoundError,
} from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { PUBLIC_ID_MAX_ATTEMPTS } from './videos.constants';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  InvalidUploadStateException,
  UploadIncompleteException,
  UploadInvalidPartsException,
  UploadSizeMismatchException,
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
    update: jest.fn(),
  };
  const channels = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    listParts: jest.fn(),
    headObject: jest.fn(),
    getPartUploadUrl: jest.fn(),
    completeMultipartUpload: jest.fn(),
    deleteObject: jest.fn(),
    uploadUrlTtlSeconds: 3600,
    streamUrlTtlSeconds: 14400,
    downloadUrlTtlSeconds: 600,
    getReadUrl: jest.fn(),
  };

  const producer = { enqueue: jest.fn() };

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
        { provide: VideoProcessingProducer, useValue: producer },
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

  describe('completeUpload', () => {
    const owned = {
      id: 'video-id',
      public_id: 'abc',
      status: VideoStatus.DRAFT,
      size_bytes: 70000000,
      storage_key: 'videos/id/original',
      upload_id: 'upload-id',
    };
    const allParts = [
      { partNumber: 1, etag: 'a', sizeBytes: 67108864 },
      { partNumber: 2, etag: 'b', sizeBytes: 2891136 },
    ];

    beforeEach(() => {
      videos.findOneBy.mockResolvedValue({ ...owned });
      videos.update.mockResolvedValue({ affected: 1 });
      storage.listParts.mockResolvedValue(allParts);
      storage.headObject.mockResolvedValue({ sizeBytes: owned.size_bytes });
    });

    const complete = () => service.completeUpload('user-id', 'abc');

    it('should finalize, move to processing and publish the job', async () => {
      const video = await complete();

      expect(video.status).toBe(VideoStatus.PROCESSING);
      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        owned.storage_key,
        owned.upload_id,
        allParts,
      );
      expect(videos.update).toHaveBeenCalledWith(
        { id: 'video-id', status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING },
      );
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it.each([
      ['a part is missing', [allParts[1]], UploadIncompleteException],
      [
        'the sizes do not add up',
        [allParts[0], { ...allParts[1], sizeBytes: 1 }],
        UploadSizeMismatchException,
      ],
    ])('should keep the draft when %s', async (_case, parts, exception) => {
      storage.listParts.mockResolvedValue(parts);

      await expect(complete()).rejects.toBeInstanceOf(exception);
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videos.update).not.toHaveBeenCalled();
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('should keep the draft when the storage refuses the parts', async () => {
      storage.completeMultipartUpload.mockRejectedValue(
        new InvalidUploadPartsError('EntityTooSmall'),
      );

      await expect(complete()).rejects.toBeInstanceOf(
        UploadInvalidPartsException,
      );
      expect(videos.update).not.toHaveBeenCalled();
    });

    it('should proceed from the object when the upload was already finalized', async () => {
      storage.listParts.mockResolvedValue(null);

      await complete();

      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it('should proceed when a concurrent call finalizes the upload first', async () => {
      storage.completeMultipartUpload.mockRejectedValue(
        new MultipartUploadNotFoundError(),
      );

      await complete();

      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it('should report incomplete when neither upload nor object exist', async () => {
      storage.listParts.mockResolvedValue(null);
      storage.headObject.mockResolvedValue(null);

      await expect(complete()).rejects.toBeInstanceOf(
        UploadIncompleteException,
      );
    });

    it('should delete a divergent object and fail the video', async () => {
      storage.listParts.mockResolvedValue(null);
      storage.headObject.mockResolvedValue({ sizeBytes: 5 });

      await expect(complete()).rejects.toBeInstanceOf(
        UploadSizeMismatchException,
      );
      expect(videos.update).toHaveBeenCalledWith(
        { id: 'video-id', status: VideoStatus.DRAFT },
        {
          status: VideoStatus.FAILED,
          processing_error: 'UPLOAD_SIZE_MISMATCH',
        },
      );
      expect(storage.deleteObject).toHaveBeenCalledWith(owned.storage_key);
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('should surface a publishing failure after moving to processing', async () => {
      const failure = new Error('redis is down');
      producer.enqueue.mockRejectedValue(failure);

      await expect(complete()).rejects.toBe(failure);
      expect(videos.update).toHaveBeenCalledTimes(1);
    });

    it('should only publish again while processing', async () => {
      videos.findOneBy.mockResolvedValue({
        ...owned,
        status: VideoStatus.PROCESSING,
      });

      await complete();

      expect(storage.listParts).not.toHaveBeenCalled();
      expect(videos.update).not.toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it.each([VideoStatus.READY, VideoStatus.FAILED])(
      'should refuse a %s video',
      async (status) => {
        videos.findOneBy.mockResolvedValue({ ...owned, status });

        await expect(complete()).rejects.toBeInstanceOf(
          InvalidUploadStateException,
        );
        expect(producer.enqueue).not.toHaveBeenCalled();
      },
    );
  });

  describe('public reading', () => {
    const ready = {
      public_id: 'abc',
      status: VideoStatus.READY,
      storage_key: 'videos/id/original',
      thumbnail_key: 'videos/id/thumbnail.jpg',
      original_filename: 'clip.mp4',
    };

    beforeEach(() => {
      videos.findOneBy.mockResolvedValue({ ...ready });
      storage.getReadUrl.mockResolvedValue('http://signed');
    });

    const dispositionFor = async (fileName: string) => {
      videos.findOneBy.mockResolvedValue({
        ...ready,
        original_filename: fileName,
      });
      await service.getDownloadUrl('abc');
      const [, options] = storage.getReadUrl.mock.calls.at(-1) as [
        string,
        { contentDisposition: string },
      ];
      return options.contentDisposition;
    };

    it('should look up ready videos only', async () => {
      videos.findOneBy.mockResolvedValue(null);

      await expect(service.getStreamUrl('abc')).rejects.toBeInstanceOf(
        VideoNotFoundException,
      );
      expect(videos.findOneBy).toHaveBeenCalledWith({
        public_id: 'abc',
        status: VideoStatus.READY,
      });
      expect(storage.getReadUrl).not.toHaveBeenCalled();
    });

    it('should sign public URLs for the video and its thumbnail', async () => {
      await service.getStreamUrl('abc');
      await service.getThumbnailUrl('abc');

      expect(storage.getReadUrl.mock.calls).toEqual([
        [
          ready.storage_key,
          expect.objectContaining({
            audience: 'public',
            expiresInSeconds: 14400,
          }),
        ],
        [ready.thumbnail_key, expect.objectContaining({ audience: 'public' })],
      ]);
    });

    it('should download under the original name', async () => {
      expect(await dispositionFor('clip.mp4')).toBe(
        `attachment; filename="clip.mp4"; filename*=UTF-8''clip.mp4`,
      );
    });

    it('should encode accents and neutralize quotes', async () => {
      expect(await dispositionFor('Férias "no" Rio (1).mp4')).toBe(
        `attachment; filename="F_rias _no_ Rio (1).mp4"; filename*=UTF-8''F%C3%A9rias%20%22no%22%20Rio%20%281%29.mp4`,
      );
    });

    it('should not let a name inject headers or paths', async () => {
      const disposition = await dispositionFor('a\r\nX-Evil: 1/..\\b.mp4');

      expect(disposition).not.toMatch(/[\r\n\\/]/);
    });

    it('should survive a name that is not well-formed text', async () => {
      expect(await dispositionFor('\ud800.mp4')).toContain('filename="_.mp4"');
    });
  });
});
