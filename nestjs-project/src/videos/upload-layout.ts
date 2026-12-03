import { UPLOAD_PART_SIZE_BYTES } from './videos.constants';

/** Number of parts a file of the given size is split into. */
export function countParts(sizeBytes: number): number {
  return Math.ceil(sizeBytes / UPLOAD_PART_SIZE_BYTES);
}
