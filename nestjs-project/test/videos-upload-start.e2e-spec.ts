import request from 'supertest';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { createE2eApp, signUp, type E2eContext } from './support/e2e-app';

interface CreateUploadBody {
  publicId: string;
  url: string;
  status: string;
  title: string;
  partSize: number;
  partCount: number;
}

describe('POST /videos/uploads (e2e)', () => {
  let context: E2eContext;
  let token: string;

  const validBody = {
    fileName: 'clip.mp4',
    contentType: 'video/mp4',
    sizeBytes: 70000000,
  };

  beforeAll(async () => {
    context = await createE2eApp();
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(context.dataSource);
    context.throttlerStorage.storage.clear();
    token = (await signUp(context.app)).accessToken;
  });

  const startUpload = (body: object) =>
    request(context.app.getHttpServer())
      .post('/videos/uploads')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const videos = () => context.dataSource.getRepository(Video);

  it('creates a draft and returns the part layout', async () => {
    const res = await startUpload(validBody).expect(201);
    const body = res.body as CreateUploadBody;

    expect(body.publicId).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(body.url.endsWith(`/videos/${body.publicId}`)).toBe(true);
    expect(body).toMatchObject({
      status: 'draft',
      title: 'clip',
      partSize: 67108864,
      partCount: 2,
    });
    const rows = await videos().find({ relations: ['channel'] });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe(VideoStatus.DRAFT);
    expect(rows[0].channel).toBeDefined();
    expect(rows[0].upload_id).toBeTruthy();
  });

  it('accepts exactly 10 GiB', async () => {
    const res = await startUpload({
      ...validBody,
      sizeBytes: 10737418240,
    }).expect(201);

    expect((res.body as CreateUploadBody).partCount).toBe(160);
  });

  it('rejects an invalid body', async () => {
    const invalid = [
      { ...validBody, sizeBytes: 10737418241 },
      { ...validBody, sizeBytes: 0 },
      { ...validBody, contentType: 'image/png' },
    ];

    for (const body of invalid) {
      const res = await startUpload(body).expect(400);
      expect((res.body as { error: string }).error).toBe('VALIDATION_ERROR');
    }
    expect(await videos().count()).toBe(0);
  });

  it('requires authentication', async () => {
    await request(context.app.getHttpServer())
      .post('/videos/uploads')
      .send(validBody)
      .expect(401);
  });

  it('is not throttled', async () => {
    for (let call = 0; call < 11; call++) {
      await startUpload(validBody).expect(201);
    }
  });
});
