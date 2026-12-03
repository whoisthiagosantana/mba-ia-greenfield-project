import {
  DeleteBucketCommand,
  HeadBucketCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import storageConfig from '../config/storage.config';
import {
  createStorageTestModule,
  putPart,
} from '../test/create-storage-test-module';
import { S3_INTERNAL_CLIENT } from './storage.constants';
import {
  InvalidUploadPartsError,
  MultipartUploadNotFoundError,
} from './storage.errors';
import { StorageService } from './storage.service';

const MIN_PART_SIZE = 5 * 1024 * 1024;

describe('StorageService (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;
  const keys: string[] = [];

  const newKey = (): string => {
    const key = `tests/${randomUUID()}`;
    keys.push(key);
    return key;
  };

  beforeAll(async () => {
    module = await createStorageTestModule();
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
    await module.close();
  });

  describe('ensureBucket', () => {
    it('should create a missing bucket and accept running again', async () => {
      const client = module.get<S3Client>(S3_INTERNAL_CLIENT);
      const bucket = `streamtube-test-${randomUUID()}`;
      const isolated = new StorageService(client, client, {
        ...storageConfig(),
        bucket,
      });

      await isolated.ensureBucket();
      await isolated.ensureBucket();

      await expect(
        client.send(new HeadBucketCommand({ Bucket: bucket })),
      ).resolves.toBeDefined();
      await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    });
  });

  describe('multipart upload', () => {
    it('should assemble an object from parts sent to the signed URLs', async () => {
      const key = newKey();
      const first = Buffer.alloc(MIN_PART_SIZE, 1);
      const last = Buffer.alloc(1024, 2);
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      // Sent out of order on purpose: completion sorts by part number.
      await putPart(await storage.getPartUploadUrl(key, uploadId, 2), last);
      await putPart(await storage.getPartUploadUrl(key, uploadId, 1), first);

      const parts = await storage.listParts(key, uploadId);
      expect(parts?.map((p) => [p.partNumber, p.sizeBytes])).toEqual([
        [1, first.length],
        [2, last.length],
      ]);

      await storage.completeMultipartUpload(
        key,
        uploadId,
        [...parts!].reverse(),
      );

      expect(await storage.headObject(key)).toEqual({
        sizeBytes: first.length + last.length,
        contentType: 'video/mp4',
      });
      expect(await storage.listParts(key, uploadId)).toBeNull();
      await expect(
        storage.completeMultipartUpload(key, uploadId, parts!),
      ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
    });

    it('should report a non-final part below 5 MiB as invalid parts', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      await putPart(
        await storage.getPartUploadUrl(key, uploadId, 1),
        Buffer.alloc(10),
      );
      await putPart(
        await storage.getPartUploadUrl(key, uploadId, 2),
        Buffer.alloc(10),
      );
      const parts = await storage.listParts(key, uploadId);

      await expect(
        storage.completeMultipartUpload(key, uploadId, parts!),
      ).rejects.toBeInstanceOf(InvalidUploadPartsError);

      await storage.abortMultipartUpload(key, uploadId);
    });

    it('should discard the parts on abort and accept aborting twice', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      await storage.abortMultipartUpload(key, uploadId);
      await storage.abortMultipartUpload(key, uploadId);

      expect(await storage.listParts(key, uploadId)).toBeNull();
      expect(await storage.headObject(key)).toBeNull();
    });
  });

  describe('objects', () => {
    it('should store, describe and delete an object', async () => {
      const key = newKey();

      await storage.putObject(key, Buffer.from('abc'), 'image/jpeg');
      expect(await storage.headObject(key)).toEqual({
        sizeBytes: 3,
        contentType: 'image/jpeg',
      });

      await storage.deleteObject(key);
      expect(await storage.headObject(key)).toBeNull();
    });
  });
});
