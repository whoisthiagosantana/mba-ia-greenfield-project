import { Injectable } from '@nestjs/common';
import { access } from 'node:fs/promises';
import {
  FFMPEG_TIMEOUT_MS,
  FFPROBE_TIMEOUT_MS,
  HTTP_READ_TIMEOUT_US,
  INVALID_DATA_PATTERN,
  THUMBNAIL_POSITION,
  THUMBNAIL_WIDTH,
  TRANSPORT_FAILURE_PATTERN,
} from './media.constants';
import { InvalidMediaError } from './media.errors';
import { mapProbeOutput } from './media.mapper';
import type { MediaMetadata } from './media.types';
import { ProcessFailedError, runProcess } from './process-runner';

/**
 * Options placed before a remote input. The whitelist stops an uploaded
 * playlist from making FFmpeg read local files.
 */
function inputOptions(url: string): string[] {
  if (!/^https?:\/\//.test(url)) return [];
  return [
    '-protocol_whitelist',
    'http,https,tcp,tls',
    '-rw_timeout',
    String(HTTP_READ_TIMEOUT_US),
  ];
}

/** Reads videos with the system FFmpeg, without downloading them first. */
@Injectable()
export class MediaService {
  async probe(url: string): Promise<MediaMetadata> {
    const output = await this.run(
      'ffprobe',
      [
        '-v',
        'error',
        ...inputOptions(url),
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        url,
      ],
      FFPROBE_TIMEOUT_MS,
    );
    return mapProbeOutput(output);
  }

  /** Writes a JPEG of the frame found at 10% of the duration. */
  async extractThumbnail(
    url: string,
    durationSeconds: number,
    destination: string,
  ): Promise<void> {
    await this.run(
      'ffmpeg',
      [
        '-v',
        'error',
        ...inputOptions(url),
        // Before `-i` so that FFmpeg seeks instead of decoding up to the frame.
        '-ss',
        (durationSeconds * THUMBNAIL_POSITION).toFixed(3),
        '-i',
        url,
        // First video stream that is not an attached picture.
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-vf',
        `scale=${THUMBNAIL_WIDTH}:-2`,
        '-y',
        destination,
      ],
      FFMPEG_TIMEOUT_MS,
    );
    try {
      await access(destination);
    } catch (err) {
      throw new InvalidMediaError('no frame could be extracted', {
        cause: err,
      });
    }
  }

  /** Tells a broken file apart from a failure worth retrying. */
  private async run(
    command: string,
    args: string[],
    timeoutMs: number,
  ): Promise<string> {
    try {
      return await runProcess(command, args, timeoutMs);
    } catch (err) {
      if (
        err instanceof ProcessFailedError &&
        !err.timedOut &&
        !TRANSPORT_FAILURE_PATTERN.test(err.stderr) &&
        INVALID_DATA_PATTERN.test(err.stderr)
      ) {
        throw new InvalidMediaError('FFmpeg cannot read the file', {
          cause: err,
        });
      }
      throw err;
    }
  }
}
