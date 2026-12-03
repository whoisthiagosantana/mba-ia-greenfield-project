import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const TEN_GIB = 10737418240;

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channelRepository: Repository<Channel>;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
    channelRepository = dataSource.getRepository(Channel);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function createChannel(): Promise<Channel> {
    const suffix = randomBytes(6).toString('hex');
    const user = await dataSource.getRepository(User).save({
      email: `video_${suffix}@example.com`,
      password: 'hashed',
    });
    return channelRepository.save(
      channelRepository.create({
        name: 'Chan',
        nickname: `chan_${suffix}`,
        user_id: user.id,
      }),
    );
  }

  function buildVideo(
    channelId: string,
    overrides: Partial<Video> = {},
  ): Video {
    const id = randomUUID();
    return videoRepository.create({
      id,
      public_id: randomBytes(8).toString('base64url'),
      channel_id: channelId,
      title: 'My clip',
      original_filename: 'my-clip.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      storage_key: `videos/${id}/original`,
      upload_id: 'upload-id',
      ...overrides,
    });
  }

  it('should default to draft with empty processing fields', async () => {
    const channel = await createChannel();
    const { id } = await videoRepository.save(buildVideo(channel.id));

    const found = await videoRepository.findOneByOrFail({ id });

    expect(found.status).toBe(VideoStatus.DRAFT);
    expect(found.thumbnail_key).toBeNull();
    expect(found.duration_seconds).toBeNull();
    expect(found.bit_rate).toBeNull();
    expect(found.processing_error).toBeNull();
  });

  it('should enforce unique public_id', async () => {
    const channel = await createChannel();
    const first = await videoRepository.save(buildVideo(channel.id));

    await expect(
      videoRepository.insert(
        buildVideo(channel.id, { public_id: first.public_id }),
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it('should reject a video of a channel that does not exist', async () => {
    await expect(
      videoRepository.insert(buildVideo(randomUUID())),
    ).rejects.toThrow(/foreign key/);
  });

  it('should delete the videos together with their channel', async () => {
    const channel = await createChannel();
    await videoRepository.save(buildVideo(channel.id));

    await channelRepository.delete({ id: channel.id });

    expect(await videoRepository.count()).toBe(0);
  });

  it('should read bigint columns back as numbers without loss', async () => {
    const channel = await createChannel();
    const { id } = await videoRepository.save(
      buildVideo(channel.id, { size_bytes: TEN_GIB, bit_rate: 8_000_000 }),
    );

    const found = await videoRepository.findOneByOrFail({ id });

    expect(found.size_bytes).toBe(TEN_GIB);
    expect(found.bit_rate).toBe(8_000_000);
  });

  it('should load the videos of a channel through the relation', async () => {
    const channel = await createChannel();
    await videoRepository.save(buildVideo(channel.id));

    const found = await channelRepository.findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(found.videos).toHaveLength(1);
  });
});
