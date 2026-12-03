/** Client used for every call the services make to storage. */
export const S3_INTERNAL_CLIENT = Symbol('S3_INTERNAL_CLIENT');

/** Client used only to sign URLs handed to API clients. */
export const S3_PUBLIC_CLIENT = Symbol('S3_PUBLIC_CLIENT');

/** Rejections of `CompleteMultipartUpload` caused by the parts that were sent. */
export const INVALID_PARTS_ERROR_NAMES: readonly string[] = [
  'EntityTooSmall',
  'InvalidPart',
  'InvalidPartOrder',
];

export const S3_LIST_PARTS_PAGE_SIZE = 1000;
