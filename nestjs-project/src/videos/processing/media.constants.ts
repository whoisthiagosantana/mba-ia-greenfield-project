export const FFPROBE_TIMEOUT_MS = 120_000;
export const FFMPEG_TIMEOUT_MS = 300_000;
/** Longest silence tolerated while reading over HTTP, in microseconds. */
export const HTTP_READ_TIMEOUT_US = 30_000_000;
/** Lifetime of the URL the worker reads from: longer than both time limits. */
export const PROCESSING_URL_TTL_SECONDS = 900;
export const THUMBNAIL_WIDTH = 1280;
export const THUMBNAIL_POSITION = 0.1;
export const THUMBNAIL_CONTENT_TYPE = 'image/jpeg';

/** Failures of the transport, which a later attempt may not meet. */
export const TRANSPORT_FAILURE_PATTERN =
  /Server returned|Connection (refused|reset|timed out)|Input\/output error|Failed to resolve hostname/i;
export const INVALID_DATA_PATTERN =
  /Invalid data found when processing input|moov atom not found/i;
