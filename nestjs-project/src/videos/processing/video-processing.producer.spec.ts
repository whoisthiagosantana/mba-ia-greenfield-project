import type { Queue } from 'bullmq';
import { VideoProcessingProducer } from './video-processing.producer';
import {
  ENQUEUE_TIMEOUT_MS,
  type ProcessVideoJobData,
} from './video-processing.queue';

describe('VideoProcessingProducer', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('should fail instead of hanging while Redis does not answer', async () => {
    jest.useFakeTimers();
    // BullMQ keeps `add` pending until a first connection is established.
    const queue = { add: jest.fn(() => new Promise(() => undefined)) };
    const producer = new VideoProcessingProducer(
      queue as unknown as Queue<ProcessVideoJobData>,
    );

    const outcome = expect(producer.enqueue('video-id')).rejects.toThrow(
      /Timed out/,
    );
    await jest.advanceTimersByTimeAsync(ENQUEUE_TIMEOUT_MS);

    await outcome;
    expect(jest.getTimerCount()).toBe(0);
  });
});
