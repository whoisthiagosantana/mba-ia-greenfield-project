/** Object key of the uploaded file. */
export function originalObjectKey(videoId: string): string {
  return `videos/${videoId}/original`;
}

/** Object key of the thumbnail extracted by the worker. */
export function thumbnailObjectKey(videoId: string): string {
  return `videos/${videoId}/thumbnail.jpg`;
}
