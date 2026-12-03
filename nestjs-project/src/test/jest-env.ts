// Loaded after dotenv: keeps test runs apart from the running environment.

// Tests run inside the Compose network, so presigned URLs must use the internal host.
if (process.env.S3_ENDPOINT) {
  process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;
} else {
  delete process.env.S3_PUBLIC_ENDPOINT;
}

// Own queue prefix and bucket: the running video-worker never consumes test jobs.
process.env.QUEUE_PREFIX = 'streamtube-test';
process.env.S3_BUCKET = 'streamtube-test';
