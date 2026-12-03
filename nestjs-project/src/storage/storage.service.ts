import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
  type ListPartsCommandOutput,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import {
  INVALID_PARTS_ERROR_NAMES,
  S3_INTERNAL_CLIENT,
  S3_LIST_PARTS_PAGE_SIZE,
  S3_PUBLIC_CLIENT,
} from './storage.constants';
import {
  InvalidUploadPartsError,
  MultipartUploadNotFoundError,
} from './storage.errors';
import type {
  ReadUrlOptions,
  StoredObject,
  UploadedPart,
} from './storage.types';

function errorName(err: unknown): string | undefined {
  return err instanceof S3ServiceException ? err.name : undefined;
}

function isNotFound(err: unknown): boolean {
  return (
    err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404
  );
}

@Injectable()
export class StorageService implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(S3_INTERNAL_CLIENT) private readonly client: S3Client,
    @Inject(S3_PUBLIC_CLIENT) private readonly publicClient: S3Client,
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  get uploadUrlTtlSeconds(): number {
    return this.config.uploadUrlTtlSeconds;
  }

  get streamUrlTtlSeconds(): number {
    return this.config.streamUrlTtlSeconds;
  }

  get downloadUrlTtlSeconds(): number {
    return this.config.downloadUrlTtlSeconds;
  }

  async onModuleInit(): Promise<void> {
    await this.ensureBucket();
  }

  onModuleDestroy(): void {
    this.client.destroy();
    this.publicClient.destroy();
  }

  /** Creates the private bucket when missing; safe to run from API and worker at once. */
  async ensureBucket(): Promise<void> {
    const Bucket = this.config.bucket;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket }));
      return;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }

    try {
      await this.client.send(new CreateBucketCommand({ Bucket }));
    } catch (err) {
      const name = errorName(err);
      if (
        name !== 'BucketAlreadyOwnedByYou' &&
        name !== 'BucketAlreadyExists'
      ) {
        throw err;
      }
    }
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.config.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!UploadId)
      throw new Error('Storage did not return a multipart upload id');
    return UploadId;
  }

  async getPartUploadUrl(
    key: string,
    uploadId: string,
    partNumber: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.config.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn: this.config.uploadUrlTtlSeconds },
    );
  }

  /** Returns `null` when the multipart upload no longer exists. */
  async listParts(
    key: string,
    uploadId: string,
  ): Promise<UploadedPart[] | null> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;

    do {
      let page: ListPartsCommandOutput;
      try {
        page = await this.client.send(
          new ListPartsCommand({
            Bucket: this.config.bucket,
            Key: key,
            UploadId: uploadId,
            MaxParts: S3_LIST_PARTS_PAGE_SIZE,
            PartNumberMarker: marker,
          }),
        );
      } catch (err) {
        if (errorName(err) === 'NoSuchUpload') return null;
        throw err;
      }

      for (const part of page.Parts ?? []) {
        parts.push({
          partNumber: part.PartNumber!,
          etag: part.ETag!,
          sizeBytes: part.Size!,
        });
      }
      marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
    } while (marker !== undefined);

    return parts;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: Pick<UploadedPart, 'partNumber' | 'etag'>[],
  ): Promise<void> {
    const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    try {
      await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: sorted.map((part) => ({
              PartNumber: part.partNumber,
              ETag: part.etag,
            })),
          },
        }),
      );
    } catch (err) {
      const name = errorName(err);
      if (name === 'NoSuchUpload') {
        throw new MultipartUploadNotFoundError({ cause: err });
      }
      if (name && INVALID_PARTS_ERROR_NAMES.includes(name)) {
        throw new InvalidUploadPartsError(name, { cause: err });
      }
      throw err;
    }
  }

  /** Idempotent: aborting a multipart upload that is already gone succeeds. */
  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    try {
      await this.client.send(
        new AbortMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: uploadId,
        }),
      );
    } catch (err) {
      if (errorName(err) !== 'NoSuchUpload') throw err;
    }
  }

  /** Returns `null` when the object does not exist. */
  async headObject(key: string): Promise<StoredObject | null> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );
      return {
        sizeBytes: head.ContentLength!,
        contentType: head.ContentType ?? null,
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }),
    );
  }

  async getReadUrl(key: string, options: ReadUrlOptions): Promise<string> {
    const client =
      options.audience === 'internal' ? this.client : this.publicClient;
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        ResponseContentDisposition: options.contentDisposition,
      }),
      { expiresIn: options.expiresInSeconds },
    );
  }
}
