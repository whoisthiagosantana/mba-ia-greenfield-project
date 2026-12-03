import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { originalObjectKey } from '../videos/video-keys';

/** Inserts a video, with its owner, in the state the worker receives it. */
export async function insertVideo(
  dataSource: DataSource,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const suffix = randomBytes(6).toString('hex');
  const user = await dataSource.getRepository(User).save({
    email: `w${suffix}@example.com`,
    password: 'hashed',
  });
  const channel = await dataSource.getRepository(Channel).save({
    name: 'Chan',
    nickname: `w${suffix}`,
    user_id: user.id,
  });
  const id = randomUUID();
  return dataSource.getRepository(Video).save({
    id,
    public_id: randomBytes(8).toString('base64url'),
    channel_id: channel.id,
    title: 'clip',
    status: VideoStatus.PROCESSING,
    original_filename: 'clip.mp4',
    content_type: 'video/mp4',
    size_bytes: 1,
    storage_key: originalObjectKey(id),
    upload_id: 'finished',
    ...overrides,
  });
}

/** Polls until the worker takes the video out of processing. */
export async function waitForOutcome(
  dataSource: DataSource,
  id: string,
  timeoutMs: number,
): Promise<Video> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const video = await dataSource.getRepository(Video).findOneByOrFail({ id });
    if (video.status !== VideoStatus.PROCESSING) return video;
    if (Date.now() > deadline) {
      throw new Error(`Video ${id} is still processing`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
