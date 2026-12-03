export interface UploadedPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface StoredObject {
  sizeBytes: number;
  contentType: string | null;
}

export interface ReadUrlOptions {
  /** `internal` for services inside the network, `public` for API clients. */
  audience: 'internal' | 'public';
  expiresInSeconds: number;
  contentDisposition?: string;
}
