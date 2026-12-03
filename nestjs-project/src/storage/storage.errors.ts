/** The multipart upload no longer exists: it was completed or aborted. */
export class MultipartUploadNotFoundError extends Error {
  constructor(options?: ErrorOptions) {
    super('Multipart upload not found', options);
    this.name = 'MultipartUploadNotFoundError';
  }
}

/** Storage refused to assemble the object from the parts that were sent. */
export class InvalidUploadPartsError extends Error {
  constructor(reason: string, options?: ErrorOptions) {
    super(`Storage rejected the uploaded parts: ${reason}`, options);
    this.name = 'InvalidUploadPartsError';
  }
}
