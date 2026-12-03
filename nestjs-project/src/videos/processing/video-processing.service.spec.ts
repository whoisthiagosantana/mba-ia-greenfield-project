import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { access, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { StorageService } from '../../storage/storage.service';
import { Video, VideoStatus } from '../entities/video.entity';
import { InvalidMediaError } from './media.errors';
import { MediaService } from './media.service';
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService', () => {
  let service: VideoProcessingService;
  const videos = { findOneBy: jest.fn(), update: jest.fn() };
  const storage = { getReadUrl: jest.fn(), putObject: jest.fn() };
  const media = { probe: jest.fn(), extractThumbnail: jest.fn() };
  let thumbnailPath: string;

  const video = {
    id: 'video-id',
    status: VideoStatus.PROCESSING,
    storage_key: 'videos/video-id/original',
  };
  const metadata = {
    durationSeconds: 4,
    width: 320,
    height: 240,
    videoCodec: 'h264',
    audioCodec: null,
    containerFormat: 'mp4',
    bitRate: 1000,
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    videos.findOneBy.mockResolvedValue({ ...video });
    storage.getReadUrl.mockResolvedValue('http://signed');
    media.probe.mockResolvedValue(metadata);
    media.extractThumbnail.mockImplementation(
      async (_url: string, _duration: number, destination: string) => {
        thumbnailPath = destination;
        await writeFile(destination, 'jpeg');
      },
    );
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: StorageService, useValue: storage },
        { provide: MediaService, useValue: media },
      ],
    }).compile();
    service = module.get(VideoProcessingService);
  });

  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    );

  it('should store the thumbnail and mark the video ready with its metadata', async () => {
    await service.process('video-id');

    expect(storage.getReadUrl).toHaveBeenCalledWith(
      video.storage_key,
      expect.objectContaining({ audience: 'internal' }),
    );
    expect(storage.putObject).toHaveBeenCalledWith(
      'videos/video-id/thumbnail.jpg',
      Buffer.from('jpeg'),
      'image/jpeg',
    );
    expect(videos.update).toHaveBeenCalledWith(
      { id: 'video-id', status: VideoStatus.PROCESSING },
      expect.objectContaining({
        status: VideoStatus.READY,
        thumbnail_key: 'videos/video-id/thumbnail.jpg',
        duration_seconds: 4,
        audio_codec: null,
      }),
    );
    expect(await exists(dirname(thumbnailPath))).toBe(false);
  });

  it.each([
    ['is gone', null],
    ['is ready', { ...video, status: VideoStatus.READY }],
    ['is failed', { ...video, status: VideoStatus.FAILED }],
  ])('should ignore a video that %s', async (_case, found) => {
    videos.findOneBy.mockResolvedValue(found);

    await service.process('video-id');

    expect(media.probe).not.toHaveBeenCalled();
    expect(videos.update).not.toHaveBeenCalled();
  });

  it('should remove the temporary directory when the thumbnail upload fails', async () => {
    storage.putObject.mockRejectedValue(new Error('storage is down'));

    await expect(service.process('video-id')).rejects.toThrow(
      'storage is down',
    );

    expect(videos.update).not.toHaveBeenCalled();
    expect(await exists(dirname(thumbnailPath))).toBe(false);
  });

  it('should let invalid media propagate without touching the record', async () => {
    media.probe.mockRejectedValue(new InvalidMediaError('no video stream'));

    await expect(service.process('video-id')).rejects.toBeInstanceOf(
      InvalidMediaError,
    );
    expect(videos.update).not.toHaveBeenCalled();
  });

  it('should fail only a video still in processing', async () => {
    await service.markFailed('video-id', 'PROCESSING_FAILED');

    expect(videos.update).toHaveBeenCalledWith(
      { id: 'video-id', status: VideoStatus.PROCESSING },
      { status: VideoStatus.FAILED, processing_error: 'PROCESSING_FAILED' },
    );
  });
});
