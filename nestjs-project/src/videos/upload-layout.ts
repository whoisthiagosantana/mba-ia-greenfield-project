import { UPLOAD_PART_SIZE_BYTES } from './videos.constants';
import type { UploadedPartSummary } from './videos.types';

/** Number of parts a file of the given size is split into. */
export function countParts(sizeBytes: number): number {
  return Math.ceil(sizeBytes / UPLOAD_PART_SIZE_BYTES);
}

/** Part sizes of an object assembled from a complete upload of that size. */
export function describeParts(sizeBytes: number): UploadedPartSummary[] {
  return Array.from({ length: countParts(sizeBytes) }, (_, index) => ({
    partNumber: index + 1,
    sizeBytes: Math.min(
      UPLOAD_PART_SIZE_BYTES,
      sizeBytes - index * UPLOAD_PART_SIZE_BYTES,
    ),
  }));
}
