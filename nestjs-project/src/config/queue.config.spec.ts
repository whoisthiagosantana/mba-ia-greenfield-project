import queueConfig from './queue.config';

describe('queueConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {};
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('should default to the Compose redis service', () => {
    expect(queueConfig()).toEqual({
      host: 'redis',
      port: 6379,
      prefix: 'streamtube',
    });
  });

  it('should read the port as a number', () => {
    process.env.REDIS_PORT = '6400';

    expect(queueConfig().port).toBe(6400);
  });
});
