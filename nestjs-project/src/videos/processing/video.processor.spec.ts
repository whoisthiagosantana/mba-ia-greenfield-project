import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { InvalidMediaError } from './media.errors';
import type { ProcessVideoJobData } from './video-processing.queue';
import type { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

describe('VideoProcessor', () => {
  const processing = { process: jest.fn(), markFailed: jest.fn() };
  const processor = new VideoProcessor(
    processing as unknown as VideoProcessingService,
  );

  const job = (overrides: object = {}) =>
    ({
      id: 'video-id',
      data: { videoId: 'video-id' },
      ...overrides,
    }) as unknown as Job<ProcessVideoJobData>;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    processing.process.mockReset();
    processing.markFailed.mockReset();
  });

  describe('process', () => {
    it('should fail invalid media without further attempts', async () => {
      processing.process.mockRejectedValue(new InvalidMediaError('garbage'));

      await expect(processor.process(job())).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
      expect(processing.markFailed).toHaveBeenCalledWith(
        'video-id',
        'INVALID_MEDIA',
      );
    });

    it('should rethrow other errors so that the job is retried', async () => {
      const failure = new Error('storage is down');
      processing.process.mockRejectedValue(failure);

      await expect(processor.process(job())).rejects.toBe(failure);
      expect(processing.markFailed).not.toHaveBeenCalled();
    });
  });

  describe('onFailed', () => {
    it('should leave the video alone while attempts remain', async () => {
      await processor.onFailed(job(), new Error('boom'));

      expect(processing.markFailed).not.toHaveBeenCalled();
    });

    it('should fail the video once BullMQ gives up', async () => {
      await processor.onFailed(job({ finishedOn: Date.now() }), new Error('x'));

      expect(processing.markFailed).toHaveBeenCalledWith(
        'video-id',
        'PROCESSING_FAILED',
      );
    });

    it('should not throw from the listener when recording the failure fails', async () => {
      processing.markFailed.mockRejectedValue(new Error('database is down'));

      await expect(
        processor.onFailed(job({ finishedOn: Date.now() }), new Error('x')),
      ).resolves.toBeUndefined();
    });

    it('should tolerate an event without a job', async () => {
      await processor.onFailed(undefined, new Error('x'));

      expect(processing.markFailed).not.toHaveBeenCalled();
    });
  });
});
