import type { TestingModule } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import storageConfig from '../config/storage.config';
import { createStorageTestModule } from '../test/create-storage-test-module';
import { StorageService } from './storage.service';

describe('StorageService presigned read URLs (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;
  const key = `tests/${randomUUID()}`;
  const content = randomBytes(2048);

  beforeAll(async () => {
    module = await createStorageTestModule();
    storage = module.get(StorageService);
    await storage.putObject(key, content, 'video/mp4');
  });

  afterAll(async () => {
    await storage.deleteObject(key);
    await module.close();
  });

  const readUrl = (contentDisposition?: string): Promise<string> =>
    storage.getReadUrl(key, {
      audience: 'public',
      expiresInSeconds: 60,
      contentDisposition,
    });

  it('should answer a Range request with 206 and only the asked bytes', async () => {
    const response = await fetch(await readUrl(), {
      headers: { Range: 'bytes=0-99' },
    });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(
      `bytes 0-99/${content.length}`,
    );
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.equals(content.subarray(0, 100))).toBe(true);
  });

  it('should refuse access without a signature', async () => {
    const { bucket, endpoint } = storageConfig();

    const response = await fetch(`${endpoint}/${bucket}/${key}`);

    expect(response.status).toBe(403);
  });

  it('should serve the object as an attachment when asked to', async () => {
    const response = await fetch(
      await readUrl('attachment; filename="clip.mp4"'),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="clip.mp4"',
    );
  });
});
