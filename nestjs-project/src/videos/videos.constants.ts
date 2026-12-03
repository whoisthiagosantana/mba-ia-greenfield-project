export const MAX_VIDEO_SIZE_BYTES = 10737418240;
export const UPLOAD_PART_SIZE_BYTES = 67108864;
export const MAX_PART_URLS_PER_REQUEST = 20;
export const MAX_FILE_NAME_LENGTH = 255;
export const MAX_TITLE_LENGTH = 255;
export const MAX_CONTENT_TYPE_LENGTH = 127;
export const VIDEO_CONTENT_TYPE_PATTERN = /^video\//;
export const PUBLIC_ID_BYTES = 8;
export const PUBLIC_ID_COLUMN = 'public_id';
export const PUBLIC_ID_MAX_ATTEMPTS = 5;

/** Values stored in `videos.processing_error`. */
export const PROCESSING_ERRORS = {
  INVALID_MEDIA: 'INVALID_MEDIA',
  PROCESSING_FAILED: 'PROCESSING_FAILED',
  UPLOAD_SIZE_MISMATCH: 'UPLOAD_SIZE_MISMATCH',
} as const;

export type ProcessingError =
  (typeof PROCESSING_ERRORS)[keyof typeof PROCESSING_ERRORS];

/** Anonymous routes: generous enough for players, which ask again on each seek. */
export const PUBLIC_VIDEO_THROTTLE = {
  default: { limit: 300, ttl: 60000 },
} as const;
