import request from 'supertest';
import storageConfig from '../src/config/storage.config';
import { StorageService } from '../src/storage/storage.service';
import { putPart } from '../src/test/create-storage-test-module';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { createE2eApp, signUp, type E2eContext } from './support/e2e-app';

const PART_SIZE = 67108864;
const LAST_PART_SIZE = 1024;

interface PartUrlsBody {
  parts: { partNumber: number; url: string }[];
}

interface StatusBody {
  status: string;
  partCount: number;
  uploadedParts: { partNumber: number; sizeBytes: number }[];
}

describe('Upload parts and status (e2e)', () => {
  let context: E2eContext;
  let owner: string;
  let other: string;
  let publicId: string;

  beforeAll(async () => {
    context = await createE2eApp();
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(context.dataSource);
    context.throttlerStorage.storage.clear();
    owner = (await signUp(context.app)).accessToken;
    other = (await signUp(context.app)).accessToken;
    const res = await request(context.app.getHttpServer())
      .post('/videos/uploads')
      .set('Authorization', `Bearer ${owner}`)
      .send({
        fileName: 'clip.mp4',
        contentType: 'video/mp4',
        sizeBytes: PART_SIZE + LAST_PART_SIZE,
      })
      .expect(201);
    publicId = (res.body as { publicId: string }).publicId;
  });

  afterEach(async () => {
    const video = await findVideo();
    const storage = context.module.get(StorageService);
    await storage.abortMultipartUpload(video.storage_key, video.upload_id);
    await storage.deleteObject(video.storage_key);
  });

  const videos = () => context.dataSource.getRepository(Video);
  const findVideo = () => videos().findOneByOrFail({ public_id: publicId });

  const requestUrls = (token: string, partNumbers: number[]) =>
    request(context.app.getHttpServer())
      .post(`/videos/${publicId}/upload/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ partNumbers });

  const getStatus = (token: string) =>
    request(context.app.getHttpServer())
      .get(`/videos/${publicId}/upload`)
      .set('Authorization', `Bearer ${token}`);

  async function uploadParts(...sizes: number[]): Promise<void> {
    const res = await requestUrls(
      owner,
      sizes.map((_, index) => index + 1),
    ).expect(200);
    const { parts } = res.body as PartUrlsBody;
    for (const [index, part] of parts.entries()) {
      await putPart(part.url, Buffer.alloc(sizes[index], 1));
    }
  }

  const errorOf = (body: unknown) => (body as { error: string }).error;

  it('signs URLs that accept parts', async () => {
    const res = await requestUrls(owner, [1, 2]).expect(200);
    const { parts } = res.body as PartUrlsBody;

    expect(parts).toHaveLength(2);
    const publicHost = new URL(storageConfig().publicEndpoint).host;
    expect(parts.map((part) => new URL(part.url).host)).toEqual([
      publicHost,
      publicHost,
    ]);
    for (const part of parts) {
      const put = await fetch(part.url, {
        method: 'PUT',
        body: Buffer.alloc(LAST_PART_SIZE),
      });
      expect(put.status).toBe(200);
    }
  });

  it('rejects invalid part numbers', async () => {
    const above = await requestUrls(owner, [3]).expect(400);
    const tooMany = await requestUrls(
      owner,
      Array.from({ length: 21 }, (_, index) => index + 1),
    ).expect(400);

    expect(errorOf(above.body)).toBe('INVALID_PART_NUMBER');
    expect(errorOf(tooMany.body)).toBe('VALIDATION_ERROR');
  });

  it('hides the video from a non-owner', async () => {
    const urls = await requestUrls(other, [1]).expect(404);
    const status = await getStatus(other).expect(404);

    expect(errorOf(urls.body)).toBe('VIDEO_NOT_FOUND');
    expect(errorOf(status.body)).toBe('VIDEO_NOT_FOUND');
  });

  it('refuses URLs outside draft', async () => {
    await videos().update(
      { public_id: publicId },
      { status: VideoStatus.PROCESSING },
    );

    const res = await requestUrls(owner, [1]).expect(409);

    expect(errorOf(res.body)).toBe('INVALID_UPLOAD_STATE');
  });

  it('reports the uploaded parts', async () => {
    await uploadParts(LAST_PART_SIZE);

    const res = await getStatus(owner).expect(200);

    expect(res.body as StatusBody).toMatchObject({
      status: 'draft',
      partCount: 2,
      uploadedParts: [{ partNumber: 1, sizeBytes: LAST_PART_SIZE }],
    });
  });

  it('tolerates a finalized multipart upload', async () => {
    await uploadParts(PART_SIZE, LAST_PART_SIZE);
    const video = await findVideo();
    const storage = context.module.get(StorageService);
    const parts = await storage.listParts(video.storage_key, video.upload_id);
    await storage.completeMultipartUpload(
      video.storage_key,
      video.upload_id,
      parts!,
    );

    const status = await getStatus(owner).expect(200);
    const urls = await requestUrls(owner, [1]).expect(409);

    expect((status.body as StatusBody).uploadedParts).toEqual([
      { partNumber: 1, sizeBytes: PART_SIZE },
      { partNumber: 2, sizeBytes: LAST_PART_SIZE },
    ]);
    expect(errorOf(urls.body)).toBe('INVALID_UPLOAD_STATE');
  });
});
