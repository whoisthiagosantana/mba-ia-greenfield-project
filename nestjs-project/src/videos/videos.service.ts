import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { parse } from 'node:path';
import { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import appConfig from '../config/app.config';
import {
  InvalidUploadPartsError,
  MultipartUploadNotFoundError,
} from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import type { UploadedPart } from '../storage/storage.types';
import { attachmentDisposition } from './content-disposition';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { generatePublicId } from './public-id';
import { countParts, describeParts } from './upload-layout';
import { originalObjectKey } from './video-keys';
import {
  MAX_VIDEO_SIZE_BYTES,
  PROCESSING_ERRORS,
  PUBLIC_ID_COLUMN,
  PUBLIC_ID_MAX_ATTEMPTS,
} from './videos.constants';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  InvalidUploadStateException,
  UploadIncompleteException,
  UploadInvalidPartsException,
  UploadSizeMismatchException,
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
    private readonly producer: VideoProcessingProducer,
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

  /**
   * Closes the upload and hands the video to the worker. Calling it again while
   * processing only publishes the job again, in case the first attempt was lost.
   */
  async completeUpload(userId: string, publicId: string): Promise<Video> {
    const video = await this.findOwnedVideo(userId, publicId);
    if (video.status === VideoStatus.DRAFT) {
      await this.assembleObject(video);
      await this.startProcessing(video);
    } else if (video.status !== VideoStatus.PROCESSING) {
      throw new InvalidUploadStateException();
    }
    // If this fails the video stays in processing and the call can be repeated.
    await this.producer.enqueue(video.id);
    return video;
  }

  /** Leaves a verified object of the declared size in storage. */
  private async assembleObject(video: Video): Promise<void> {
    const parts = await this.storage.listParts(
      video.storage_key,
      video.upload_id,
    );
    if (parts !== null) await this.finalizeMultipart(video, parts);

    // A missing multipart upload may have been finalized by an earlier attempt.
    const object = await this.storage.headObject(video.storage_key);
    if (!object) throw new UploadIncompleteException();
    if (
      object.sizeBytes !== video.size_bytes ||
      object.sizeBytes > MAX_VIDEO_SIZE_BYTES
    ) {
      await this.rejectObject(video);
      throw new UploadSizeMismatchException();
    }
  }

  private async finalizeMultipart(
    video: Video,
    parts: UploadedPart[],
  ): Promise<void> {
    const sent = new Set(parts.map((part) => part.partNumber));
    const partCount = countParts(video.size_bytes);
    for (let partNumber = 1; partNumber <= partCount; partNumber++) {
      if (!sent.has(partNumber)) throw new UploadIncompleteException();
    }
    const total = parts.reduce((sum, part) => sum + part.sizeBytes, 0);
    if (total !== video.size_bytes) throw new UploadSizeMismatchException();

    try {
      await this.storage.completeMultipartUpload(
        video.storage_key,
        video.upload_id,
        parts,
      );
    } catch (err) {
      if (err instanceof InvalidUploadPartsError) {
        throw new UploadInvalidPartsException();
      }
      // Finalized by a concurrent call: the object decides what happens next.
      if (!(err instanceof MultipartUploadNotFoundError)) throw err;
    }
  }

  /** A finalized object that does not match cannot be fixed by resending parts. */
  private async rejectObject(video: Video): Promise<void> {
    const rejected = await this.transition(video.id, VideoStatus.DRAFT, {
      status: VideoStatus.FAILED,
      processing_error: PROCESSING_ERRORS.UPLOAD_SIZE_MISMATCH,
    });
    if (rejected) await this.storage.deleteObject(video.storage_key);
  }

  private async startProcessing(video: Video): Promise<void> {
    const started = await this.transition(video.id, VideoStatus.DRAFT, {
      status: VideoStatus.PROCESSING,
    });
    if (!started) {
      const current = await this.videos.findOneBy({ id: video.id });
      if (current?.status !== VideoStatus.PROCESSING) {
        throw new InvalidUploadStateException();
      }
    }
    video.status = VideoStatus.PROCESSING;
  }

  /** Applies the changes only if the video is still in the expected status. */
  private async transition(
    id: string,
    from: VideoStatus,
    changes: Partial<Pick<Video, 'status' | 'processing_error'>>,
  ): Promise<boolean> {
    const result = await this.videos.update({ id, status: from }, changes);
    return result.affected === 1;
  }

  /** Anonymous view: a video exists only once it is ready. */
  async getPublicVideo(publicId: string): Promise<Video> {
    const video = await this.videos.findOneBy({
      public_id: publicId,
      status: VideoStatus.READY,
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  /** Storage address that plays the video, answering `Range` requests. */
  async getStreamUrl(publicId: string): Promise<string> {
    const video = await this.getPublicVideo(publicId);
    return this.signForClient(
      video.storage_key,
      this.storage.streamUrlTtlSeconds,
    );
  }

  /** Storage address that saves the video under its original name. */
  async getDownloadUrl(publicId: string): Promise<string> {
    const video = await this.getPublicVideo(publicId);
    return this.signForClient(
      video.storage_key,
      this.storage.downloadUrlTtlSeconds,
      attachmentDisposition(video.original_filename),
    );
  }

  async getThumbnailUrl(publicId: string): Promise<string> {
    const video = await this.getPublicVideo(publicId);
    // The worker records the thumbnail together with the ready status.
    return this.signForClient(
      video.thumbnail_key!,
      this.storage.streamUrlTtlSeconds,
    );
  }

  private signForClient(
    key: string,
    expiresInSeconds: number,
    contentDisposition?: string,
  ): Promise<string> {
    return this.storage.getReadUrl(key, {
      audience: 'public',
      expiresInSeconds,
      contentDisposition,
    });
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
