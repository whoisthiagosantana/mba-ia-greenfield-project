import { InvalidMediaError } from './media.errors';
import type { MediaMetadata } from './media.types';

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
}

interface ProbeOutput {
  streams?: ProbeStream[];
  format?: { format_name?: string; duration?: string; bit_rate?: string };
}

function positiveNumber(value: string | number | undefined): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseJson(output: string): ProbeOutput {
  try {
    return JSON.parse(output) as ProbeOutput;
  } catch (err) {
    throw new InvalidMediaError('unreadable ffprobe output', { cause: err });
  }
}

/** Translates the JSON of `ffprobe -show_format -show_streams`. */
export function mapProbeOutput(output: string): MediaMetadata {
  const { streams = [], format = {} } = parseJson(output);
  // Cover art of an audio file is reported as a video stream.
  const video = streams.find(
    (stream) =>
      stream.codec_type === 'video' && !stream.disposition?.attached_pic,
  );
  if (!video) throw new InvalidMediaError('no video stream');

  const durationSeconds =
    positiveNumber(format.duration) ?? positiveNumber(video.duration);
  const width = positiveNumber(video.width);
  const height = positiveNumber(video.height);
  const { codec_name: videoCodec } = video;
  const { format_name: containerFormat } = format;
  if (!durationSeconds || !width || !height) {
    throw new InvalidMediaError('no duration or dimensions');
  }
  if (!videoCodec || !containerFormat) {
    throw new InvalidMediaError('unknown codec or container');
  }

  const audio = streams.find((stream) => stream.codec_type === 'audio');
  return {
    durationSeconds,
    width,
    height,
    videoCodec,
    audioCodec: audio?.codec_name ?? null,
    containerFormat,
    bitRate: positiveNumber(format.bit_rate),
  };
}
