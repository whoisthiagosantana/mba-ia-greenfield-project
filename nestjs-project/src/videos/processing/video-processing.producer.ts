import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  ENQUEUE_TIMEOUT_MS,
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from './video-processing.queue';

@Injectable()
export class VideoProcessingProducer {
  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoJobData>,
  ) {}

  /** Publishing a video that already has a job is a no-op, thanks to `jobId`. */
  async enqueue(videoId: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    // BullMQ waits for the first connection, so an unreachable Redis needs a limit.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('Timed out publishing the processing job')),
        ENQUEUE_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([
        this.queue.add(
          PROCESS_VIDEO_JOB,
          { videoId },
          { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: videoId },
        ),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
