import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { StorageService } from '../../storage/storage.service';
import { createStorageTestModule } from '../../test/create-storage-test-module';
import {
  createVideoFixtures,
  FIXTURE_HEIGHT,
  FIXTURE_WIDTH,
  type FixtureKind,
  type VideoFixtures,
} from '../../test/video-fixtures';
import { InvalidMediaError } from './media.errors';
import { MediaService } from './media.service';
import { ProcessFailedError, runProcess } from './process-runner';

describe('MediaService (integration)', () => {
  const media = new MediaService();
  let module: TestingModule;
  let storage: StorageService;
  let fixtures: VideoFixtures;
  const keys: string[] = [];

  beforeAll(async () => {
    module = await createStorageTestModule();
    storage = module.get(StorageService);
    fixtures = await createVideoFixtures();
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
    await fixtures.remove();
    await module.close();
  });

  const signedUrl = (key: string) =>
    storage.getReadUrl(key, { audience: 'internal', expiresInSeconds: 120 });

  /** Stores a fixture and returns the URL the worker would read it from. */
  async function stored(kind: FixtureKind): Promise<string> {
    const key = `tests/${randomUUID()}`;
    keys.push(key);
    await storage.putObject(key, await fixtures.read(kind), 'video/mp4');
    return signedUrl(key);
  }

  it('should read the metadata straight from a presigned URL', async () => {
    const metadata = await media.probe(await stored('video'));

    expect(metadata.durationSeconds).toBeGreaterThanOrEqual(3.9);
    expect(metadata.durationSeconds).toBeLessThanOrEqual(4.1);
    expect(metadata).toMatchObject({
      width: FIXTURE_WIDTH,
      height: FIXTURE_HEIGHT,
      videoCodec: 'h264',
      audioCodec: 'aac',
    });
    expect(metadata.containerFormat).toContain('mp4');
    expect(metadata.bitRate).toBeGreaterThan(0);
  });

  it('should accept a video without an audio track', async () => {
    const metadata = await media.probe(await stored('silent'));

    expect(metadata.audioCodec).toBeNull();
  });

  it.each(['audio-only', 'garbage'] as const)(
    'should classify a %s file as invalid media',
    async (kind) => {
      await expect(media.probe(await stored(kind))).rejects.toBeInstanceOf(
        InvalidMediaError,
      );
    },
  );

  it('should treat a missing object as a failure worth retrying', async () => {
    const url = await signedUrl(`tests/${randomUUID()}`);

    const failure = media.probe(url);

    await expect(failure).rejects.toBeInstanceOf(ProcessFailedError);
    await expect(failure).rejects.toThrow(/404/);
  });

  it('should write a 1280px wide JPEG thumbnail', async () => {
    const destination = join(fixtures.directory, 'thumbnail.jpg');

    await media.extractThumbnail(await stored('video'), 4, destination);

    const header = (await readFile(destination)).subarray(0, 2);
    expect(header).toEqual(Buffer.from([0xff, 0xd8]));
    const size = await runProcess(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0',
        destination,
      ],
      30_000,
    );
    expect(size.trim()).toBe('1280,960');
  });
});
