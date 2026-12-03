export interface CreateUploadInput {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  title?: string;
}
