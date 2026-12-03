import storageConfig from './storage.config';

describe('storageConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {};
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('should default to the Compose storage service', () => {
    expect(storageConfig()).toEqual({
      endpoint: 'http://minio:9000',
      publicEndpoint: 'http://minio:9000',
      region: 'us-east-1',
      accessKey: 'streamtube',
      secretKey: 'streamtube-secret',
      bucket: 'streamtube',
      uploadUrlTtlSeconds: 3600,
      streamUrlTtlSeconds: 14400,
      downloadUrlTtlSeconds: 3600,
    });
  });

  it('should fall back to the internal endpoint when no public one is set', () => {
    process.env.S3_ENDPOINT = 'http://storage:9000';

    expect(storageConfig().publicEndpoint).toBe('http://storage:9000');
  });

  it('should keep the public endpoint apart from the internal one', () => {
    process.env.S3_PUBLIC_ENDPOINT = 'http://files.example.test';

    expect(storageConfig().endpoint).toBe('http://minio:9000');
    expect(storageConfig().publicEndpoint).toBe('http://files.example.test');
  });
});
