/** The file itself cannot be processed: trying again would give the same result. */
export class InvalidMediaError extends Error {
  constructor(reason: string, options?: ErrorOptions) {
    super(`Invalid media: ${reason}`, options);
    this.name = 'InvalidMediaError';
  }
}
