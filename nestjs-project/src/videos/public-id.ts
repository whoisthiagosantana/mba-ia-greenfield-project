import { randomBytes } from 'node:crypto';
import { PUBLIC_ID_BYTES } from './videos.constants';

/** Unguessable identifier used in the video URL: 11 base64url characters. */
export function generatePublicId(): string {
  return randomBytes(PUBLIC_ID_BYTES).toString('base64url');
}
