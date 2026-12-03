import type { Video } from './entities/video.entity';

export interface CreateUploadInput {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  title?: string;
}

export interface PartUrl {
  partNumber: number;
  url: string;
}

export interface PartUrls {
  parts: PartUrl[];
  expiresInSeconds: number;
}

export interface UploadedPartSummary {
  partNumber: number;
  sizeBytes: number;
}

export interface UploadStatus {
  video: Video;
  partCount: number;
  uploadedParts: UploadedPartSummary[];
}
