import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { parse } from 'node:path';
import { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import appConfig from '../config/app.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id';
import { countParts, describeParts } from './upload-layout';
import { originalObjectKey } from './video-keys';
import { PUBLIC_ID_COLUMN, PUBLIC_ID_MAX_ATTEMPTS } from './videos.constants';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  InvalidUploadStateException,
  VideoNotFoundException,
} from './videos.exceptions';
import type {
  CreateUploadInput,
  PartUrls,
  UploadedPartSummary,
  UploadStatus,
} from './videos.types';

type DraftData = Omit<Partial<Video>, 'public_id' | 'channel'>;

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storage: StorageService,
    @Inject(appConfig.KEY)
    private readonly app: ConfigType<typeof appConfig>,
  ) {}

  /** Public, shareable address of a video. */
  buildVideoUrl(publicId: string): string {
    return `${this.app.url}/videos/${publicId}`;
  }

  /** Pre-registers the video as a draft and opens the multipart upload for it. */
  async createUpload(userId: string, input: CreateUploadInput): Promise<Video> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new ChannelNotFoundException();

    const id = randomUUID();
    const storageKey = originalObjectKey(id);
    const uploadId = await this.storage.createMultipartUpload(
      storageKey,
      input.contentType,
    );

    try {
      return await this.insertDraft({
        id,
        channel_id: channel.id,
        title: input.title ?? parse(input.fileName).name,
        status: VideoStatus.DRAFT,
        original_filename: input.fileName,
        content_type: input.contentType,
        size_bytes: input.sizeBytes,
        storage_key: storageKey,
        upload_id: uploadId,
      });
    } catch (err) {
      // Without a row nothing would ever reference these parts again.
      await this.storage.abortMultipartUpload(storageKey, uploadId);
      throw err;
    }
  }

  /** Signs one upload URL per part, while the draft still accepts parts. */
  async createPartUrls(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<PartUrls> {
    const video = await this.findOwnedVideo(userId, publicId);
    if (video.status !== VideoStatus.DRAFT) {
      throw new InvalidUploadStateException();
    }
    const partCount = countParts(video.size_bytes);
    if (partNumbers.some((partNumber) => partNumber > partCount)) {
      throw new InvalidPartNumberException();
    }
    const open = await this.storage.listParts(
      video.storage_key,
      video.upload_id,
    );
    if (open === null) throw new InvalidUploadStateException();

    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storage.getPartUploadUrl(
          video.storage_key,
          video.upload_id,
          partNumber,
        ),
      })),
    );
    return { parts, expiresInSeconds: this.storage.uploadUrlTtlSeconds };
  }

  /** Where the upload stands, so that an interrupted one can be resumed. */
  async getUploadStatus(
    userId: string,
    publicId: string,
  ): Promise<UploadStatus> {
    const video = await this.findOwnedVideo(userId, publicId);
    return {
      video,
      partCount: countParts(video.size_bytes),
      uploadedParts:
        video.status === VideoStatus.DRAFT
          ? await this.findUploadedParts(video)
          : [],
    };
  }

  /** Someone else's video is reported exactly like a missing one. */
  private async findOwnedVideo(
    userId: string,
    publicId: string,
  ): Promise<Video> {
    const channel = await this.channelsService.findByUserId(userId);
    const video = channel
      ? await this.videos.findOneBy({
          public_id: publicId,
          channel_id: channel.id,
        })
      : null;
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  private async findUploadedParts(
    video: Video,
  ): Promise<UploadedPartSummary[]> {
    const parts = await this.storage.listParts(
      video.storage_key,
      video.upload_id,
    );
    if (parts !== null) {
      return parts.map(({ partNumber, sizeBytes }) => ({
        partNumber,
        sizeBytes,
      }));
    }
    // The multipart upload is gone: either it was completed or nothing is left.
    const object = await this.storage.headObject(video.storage_key);
    return object ? describeParts(object.sizeBytes) : [];
  }

  /** Each attempt is its own statement, so a collision does not poison the next. */
  private async insertDraft(data: DraftData): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      const video = this.videos.create({
        ...data,
        public_id: generatePublicId(),
      });
      try {
        await this.videos.insert(video);
        return video;
      } catch (err) {
        const collided = isPgUniqueViolationOnColumn(err, PUBLIC_ID_COLUMN);
        if (!collided || attempt >= PUBLIC_ID_MAX_ATTEMPTS) throw err;
      }
    }
  }
}
