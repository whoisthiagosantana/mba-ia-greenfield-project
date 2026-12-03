import type { JobsOptions } from 'bullmq';

export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';
export const ENQUEUE_TIMEOUT_MS = 5000;

export interface ProcessVideoJobData {
  videoId: string;
}

/** Finished jobs are removed so that the same `jobId` can be published again. */
export const PROCESS_VIDEO_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const satisfies JobsOptions;
