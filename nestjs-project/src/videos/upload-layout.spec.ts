import { countParts, describeParts } from './upload-layout';
import {
  MAX_VIDEO_SIZE_BYTES,
  UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';

describe('countParts', () => {
  it.each([
    [1, 1],
    [UPLOAD_PART_SIZE_BYTES, 1],
    [UPLOAD_PART_SIZE_BYTES + 1, 2],
    [MAX_VIDEO_SIZE_BYTES, 160],
  ])('should split %i bytes into %i parts', (sizeBytes, parts) => {
    expect(countParts(sizeBytes)).toBe(parts);
  });
});

describe('describeParts', () => {
  it('should give every part the part size but the last one', () => {
    expect(describeParts(UPLOAD_PART_SIZE_BYTES + 10)).toEqual([
      { partNumber: 1, sizeBytes: UPLOAD_PART_SIZE_BYTES },
      { partNumber: 2, sizeBytes: 10 },
    ]);
  });
});
