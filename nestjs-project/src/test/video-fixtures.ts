import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from '../videos/processing/process-runner';

export const FIXTURE_DURATION_SECONDS = 4;
export const FIXTURE_WIDTH = 320;
export const FIXTURE_HEIGHT = 240;

const PICTURE = `testsrc=size=${FIXTURE_WIDTH}x${FIXTURE_HEIGHT}:rate=25:duration=${FIXTURE_DURATION_SECONDS}`;
const TONE = `sine=frequency=440:duration=${FIXTURE_DURATION_SECONDS}`;
const H264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];

export type FixtureKind = 'video' | 'silent' | 'audio-only' | 'garbage';

export interface VideoFixtures {
  directory: string;
  path(kind: FixtureKind): Promise<string>;
  read(kind: FixtureKind): Promise<Buffer>;
  remove(): Promise<void>;
}

const lavfi = (source: string) => ['-f', 'lavfi', '-i', source];

const RECIPES: Record<Exclude<FixtureKind, 'garbage'>, [string, string[]]> = {
  video: [
    'video.mp4',
    [...lavfi(PICTURE), ...lavfi(TONE), ...H264, '-c:a', 'aac'],
  ],
  silent: ['silent.mp4', [...lavfi(PICTURE), ...H264]],
  'audio-only': ['audio.m4a', [...lavfi(TONE), '-c:a', 'aac']],
};

/** Tiny media files generated on demand, so no binary is versioned. */
export async function createVideoFixtures(): Promise<VideoFixtures> {
  const directory = await mkdtemp(join(tmpdir(), 'video-fixtures-'));

  async function path(kind: FixtureKind): Promise<string> {
    if (kind === 'garbage') {
      const file = join(directory, 'garbage.mp4');
      await writeFile(file, randomBytes(64 * 1024));
      return file;
    }
    const [name, args] = RECIPES[kind];
    const file = join(directory, name);
    await runProcess('ffmpeg', ['-v', 'error', ...args, '-y', file], 60_000);
    return file;
  }

  return {
    directory,
    path,
    read: async (kind) => readFile(await path(kind)),
    remove: () => rm(directory, { recursive: true, force: true }),
  };
}
