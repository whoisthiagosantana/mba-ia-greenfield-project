import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => {
  const endpoint = process.env.S3_ENDPOINT || 'http://minio:9000';
  return {
    endpoint,
    // Host written into presigned URLs handed to API clients.
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || endpoint,
    region: process.env.S3_REGION || 'us-east-1',
    accessKey: process.env.S3_ACCESS_KEY || 'streamtube',
    secretKey: process.env.S3_SECRET_KEY || 'streamtube-secret',
    bucket: process.env.S3_BUCKET || 'streamtube',
    uploadUrlTtlSeconds: parseInt(
      process.env.S3_UPLOAD_URL_TTL_SECONDS || '3600',
      10,
    ),
    streamUrlTtlSeconds: parseInt(
      process.env.S3_STREAM_URL_TTL_SECONDS || '14400',
      10,
    ),
    downloadUrlTtlSeconds: parseInt(
      process.env.S3_DOWNLOAD_URL_TTL_SECONDS || '3600',
      10,
    ),
  };
});
