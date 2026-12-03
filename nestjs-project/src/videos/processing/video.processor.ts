import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { PROCESSING_ERRORS } from '../videos.constants';
import { InvalidMediaError } from './media.errors';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from './video-processing.queue';
import { VideoProcessingService } from './video-processing.service';

/** Queue consumer, registered only in the worker process. */
@Processor(VIDEO_PROCESSING_QUEUE, { concurrency: 1 })
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(private readonly processing: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    const { videoId } = job.data;
    try {
      await this.processing.process(videoId);
    } catch (err) {
      if (!(err instanceof InvalidMediaError)) throw err;
      await this.processing.markFailed(
        videoId,
        PROCESSING_ERRORS.INVALID_MEDIA,
      );
      // Reading the same file again cannot give another answer.
      throw new UnrecoverableError(err.message);
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    this.logger.error(
      `Processing job ${job?.id ?? 'unknown'} failed: ${error.message}`,
    );
    // `finishedOn` is only set when BullMQ gives up: retries spent or stalled.
    if (!job?.finishedOn) return;
    try {
      await this.processing.markFailed(
        job.data.videoId,
        PROCESSING_ERRORS.PROCESSING_FAILED,
      );
    } catch (err) {
      // An event listener has no caller to report to; publishing again recovers.
      this.logger.error(
        `Could not mark video ${job.data.videoId} as failed`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
