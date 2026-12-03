import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Repository } from 'typeorm';
import { StorageService } from '../../storage/storage.service';
import { Video, VideoStatus } from '../entities/video.entity';
import { thumbnailObjectKey } from '../video-keys';
import type { ProcessingError } from '../videos.constants';
import {
  PROCESSING_URL_TTL_SECONDS,
  THUMBNAIL_CONTENT_TYPE,
} from './media.constants';
import { MediaService } from './media.service';

@Injectable()
export class VideoProcessingService {
  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    private readonly media: MediaService,
  ) {}

  /**
   * Reads the metadata, stores the thumbnail and marks the video ready. Safe to
   * run again: anything not in processing is left alone.
   */
  async process(videoId: string): Promise<void> {
    const video = await this.videos.findOneBy({ id: videoId });
    if (!video || video.status !== VideoStatus.PROCESSING) return;

    const url = await this.storage.getReadUrl(video.storage_key, {
      audience: 'internal',
      expiresInSeconds: PROCESSING_URL_TTL_SECONDS,
    });
    const metadata = await this.media.probe(url);
    const thumbnailKey = thumbnailObjectKey(video.id);
    await this.storeThumbnail(url, metadata.durationSeconds, thumbnailKey);

    await this.videos.update(
      { id: video.id, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        thumbnail_key: thumbnailKey,
        duration_seconds: metadata.durationSeconds,
        width: metadata.width,
        height: metadata.height,
        video_codec: metadata.videoCodec,
        audio_codec: metadata.audioCodec,
        container_format: metadata.containerFormat,
        bit_rate: metadata.bitRate,
        processing_error: null,
      },
    );
  }

  /** Only a video still in processing can fail: the first reason recorded stays. */
  async markFailed(videoId: string, reason: ProcessingError): Promise<void> {
    await this.videos.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      { status: VideoStatus.FAILED, processing_error: reason },
    );
  }

  private async storeThumbnail(
    url: string,
    durationSeconds: number,
    key: string,
  ): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), 'thumbnail-'));
    try {
      const file = join(directory, 'thumbnail.jpg');
      await this.media.extractThumbnail(url, durationSeconds, file);
      await this.storage.putObject(
        key,
        await readFile(file),
        THUMBNAIL_CONTENT_TYPE,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
