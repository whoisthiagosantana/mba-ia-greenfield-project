import { InvalidMediaError } from './media.errors';
import { mapProbeOutput } from './media.mapper';

const videoStream = {
  codec_type: 'video',
  codec_name: 'h264',
  width: 320,
  height: 240,
};
const audioStream = { codec_type: 'audio', codec_name: 'aac' };
const format = {
  format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
  duration: '4.000000',
  bit_rate: '150000',
};

const probe = (streams: object[], overrides: object = {}) =>
  JSON.stringify({ streams, format: { ...format, ...overrides } });

describe('mapProbeOutput', () => {
  it('should map duration, dimensions, codecs, container and bit rate', () => {
    expect(mapProbeOutput(probe([audioStream, videoStream]))).toEqual({
      durationSeconds: 4,
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: 'aac',
      containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
      bitRate: 150000,
    });
  });

  it('should accept a video without audio and without bit rate', () => {
    const result = mapProbeOutput(
      probe([videoStream], { bit_rate: undefined }),
    );

    expect(result.audioCodec).toBeNull();
    expect(result.bitRate).toBeNull();
  });

  it('should fall back to the duration of the video stream', () => {
    const result = mapProbeOutput(
      probe([{ ...videoStream, duration: '2.5' }], { duration: undefined }),
    );

    expect(result.durationSeconds).toBe(2.5);
  });

  it.each([
    ['only audio', probe([audioStream])],
    [
      'only cover art',
      probe([
        audioStream,
        { ...videoStream, disposition: { attached_pic: 1 } },
      ]),
    ],
    ['no duration', probe([videoStream], { duration: 'N/A' })],
    ['no dimensions', probe([{ ...videoStream, width: 0 }])],
    ['no codec', probe([{ ...videoStream, codec_name: undefined }])],
    ['unreadable output', 'not json'],
    ['an empty document', '{}'],
  ])('should reject media with %s', (_case, output) => {
    expect(() => mapProbeOutput(output)).toThrow(InvalidMediaError);
  });
});
