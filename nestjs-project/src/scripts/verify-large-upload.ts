/**
 * Operational check: walks the upload contract against the running API and
 * video worker with a file of any size, streaming it part by part.
 *
 *   npx ts-node -r tsconfig-paths/register src/scripts/verify-large-upload.ts \
 *     --size 10737418240 --file /mnt/tmp-10g/large.mp4
 *
 * Hosts are Compose service names, so it must run inside the Compose network,
 * against an API whose presigned URLs are reachable from there
 * (`S3_PUBLIC_ENDPOINT` unset or `http://minio:9000`).
 */
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { runProcess } from '../videos/processing/process-runner';
import { MAX_VIDEO_SIZE_BYTES } from '../videos/videos.constants';

const WRITE_CHUNK_BYTES = 8 * 1024 * 1024;
const BOX_HEADER_BYTES = 16;
const OUTCOME_TIMEOUT_MS = 20 * 60 * 1000;

const { values } = parseArgs({
  options: {
    size: { type: 'string', default: String(MAX_VIDEO_SIZE_BYTES) },
    file: { type: 'string', default: '/mnt/tmp-10g/large.mp4' },
    api: { type: 'string', default: 'http://nestjs-api:3000' },
    mail: { type: 'string', default: 'http://mailpit:8025' },
  },
});

interface UploadBody {
  publicId: string;
  partSize: number;
  partCount: number;
}

interface StatusBody {
  status: string;
  processingError: string | null;
}

const log = (message: string) =>
  console.log(`[${new Date().toISOString()}] ${message}`);

const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(1);

async function call<T>(
  url: string,
  expected: number,
  init: { method?: string; token?: string; body?: object } = {},
): Promise<T> {
  const response = await fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.body && { 'Content-Type': 'application/json' }),
      ...(init.token && { Authorization: `Bearer ${init.token}` }),
    },
    body: init.body && JSON.stringify(init.body),
  });
  const text = await response.text();
  if (response.status !== expected) {
    throw new Error(`${url} answered ${response.status}: ${text}`);
  }
  const isJson = response.headers.get('content-type')?.includes('json');
  return (isJson ? JSON.parse(text) : text) as T;
}

/**
 * A short faststart MP4 completed up to the exact size with a `free` box, which
 * players and FFmpeg skip. Every byte is written, so the file is not sparse.
 */
async function createVideoFile(path: string, size: number): Promise<void> {
  await runProcess(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=25:duration=4',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
      '-y',
      path,
    ],
    60_000,
  );
  const padding = size - (await stat(path)).size;
  if (padding < BOX_HEADER_BYTES) throw new Error(`--size ${size} too small`);

  const header = Buffer.alloc(BOX_HEADER_BYTES);
  header.writeUInt32BE(1, 0); // the real length follows the type, in 64 bits
  header.write('free', 4, 'ascii');
  header.writeBigUInt64BE(BigInt(padding), 8);
  const file = await open(path, 'a');
  try {
    await file.write(header);
    const zeros = Buffer.alloc(WRITE_CHUNK_BYTES);
    for (let left = padding - BOX_HEADER_BYTES; left > 0; ) {
      const { bytesWritten } = await file.write(
        zeros,
        0,
        Math.min(left, zeros.length),
      );
      left -= bytesWritten;
    }
  } finally {
    await file.close();
  }
}

/** Streams a slice of the file to a presigned URL. */
async function putSlice(
  url: string,
  path: string,
  start: number,
  length: number,
): Promise<void> {
  const target = request(url, {
    method: 'PUT',
    headers: { 'Content-Length': length },
  });
  const answered = new Promise<number>((resolve, reject) => {
    target.on('error', reject);
    target.on('response', (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode ?? 0));
    });
  });
  const [, status] = await Promise.all([
    pipeline(
      createReadStream(path, { start, end: start + length - 1 }),
      target,
    ),
    answered,
  ]);
  if (status !== 200) throw new Error(`Part upload answered ${status}`);
}

/** Registers a user, confirms through the captured e-mail and logs in. */
async function signUp(): Promise<string> {
  const email = `large_${randomBytes(6).toString('hex')}@example.com`;
  const password = randomBytes(12).toString('hex');
  await call(`${values.api}/auth/register`, 201, {
    method: 'POST',
    body: { email, password },
  });

  const query = encodeURIComponent(`to:${email}`);
  let messageId: string | undefined;
  for (let attempt = 0; !messageId && attempt < 20; attempt++) {
    const found = await call<{ messages: { ID: string }[] }>(
      `${values.mail}/api/v1/search?query=${query}`,
      200,
    );
    messageId = found.messages[0]?.ID;
    if (!messageId) await sleep(500);
  }
  if (!messageId) throw new Error('Confirmation e-mail did not arrive');

  const message = await call<{ HTML: string }>(
    `${values.mail}/api/v1/message/${messageId}`,
    200,
  );
  const token = /confirm-email\?token(?:=|&#x3D;)([\w.-]+)/.exec(
    message.HTML,
  )?.[1];
  if (!token) throw new Error('Confirmation token not found in the e-mail');
  await call(`${values.api}/auth/confirm-email?token=${token}`, 204);

  const login = await call<{ access_token: string }>(
    `${values.api}/auth/login`,
    200,
    { method: 'POST', body: { email, password } },
  );
  return login.access_token;
}

/** Asks the storage itself, through the stream redirect, how big the object is. */
async function storedSize(video: string): Promise<number> {
  const redirect = await fetch(`${video}/stream`, { redirect: 'manual' });
  const location = redirect.headers.get('location');
  if (!location) throw new Error(`Stream answered ${redirect.status}`);
  const range = await fetch(location, { headers: { Range: 'bytes=0-1023' } });
  await range.arrayBuffer();
  const total = range.headers.get('content-range')?.split('/')[1];
  if (range.status !== 206 || !total) {
    throw new Error(`Range request answered ${range.status}`);
  }
  return Number(total);
}

async function main(): Promise<void> {
  const size = Number(values.size);
  let since = Date.now();
  await createVideoFile(values.file, size);
  log(
    `file ready: ${(await stat(values.file)).size} bytes, ${seconds(since)}s`,
  );

  const token = await signUp();
  const startedAt = Date.now();
  const upload = await call<UploadBody>(`${values.api}/videos/uploads`, 201, {
    method: 'POST',
    token,
    body: { fileName: 'large.mp4', contentType: 'video/mp4', sizeBytes: size },
  });
  const video = `${values.api}/videos/${upload.publicId}`;
  log(`draft ${upload.publicId}: ${upload.partCount} parts`);

  let slowestPingMs = 0;
  for (let first = 1; first <= upload.partCount; first += 20) {
    const count = Math.min(20, upload.partCount - first + 1);
    const { parts } = await call<{
      parts: { partNumber: number; url: string }[];
    }>(`${video}/upload/parts`, 200, {
      method: 'POST',
      token,
      body: { partNumbers: Array.from({ length: count }, (_, i) => first + i) },
    });
    for (const part of parts) {
      const offset = (part.partNumber - 1) * upload.partSize;
      const length = Math.min(upload.partSize, size - offset);
      await putSlice(part.url, values.file, offset, length);
      // The API must keep answering while the file travels to storage.
      const pingedAt = Date.now();
      await call(`${values.api}/`, 200);
      slowestPingMs = Math.max(slowestPingMs, Date.now() - pingedAt);
    }
    log(`sent ${first + count - 1}/${upload.partCount} parts`);
  }
  const transferSeconds = seconds(startedAt);

  since = Date.now();
  await call(`${video}/upload/complete`, 202, { method: 'POST', token });
  log(`completion accepted (202) in ${seconds(since)}s`);

  since = Date.now();
  let outcome: StatusBody;
  do {
    await sleep(1000);
    outcome = await call<StatusBody>(`${video}/upload`, 200, { token });
  } while (
    outcome.status === 'processing' &&
    Date.now() - since < OUTCOME_TIMEOUT_MS
  );

  const processingSeconds = seconds(since);

  const summary = {
    publicId: upload.publicId,
    sizeBytes: size,
    storedObjectBytes:
      outcome.status === 'ready' ? await storedSize(video) : null,
    partCount: upload.partCount,
    transferSeconds: Number(transferSeconds),
    processingSeconds: Number(processingSeconds),
    totalSeconds: Number(seconds(startedAt)),
    slowestApiPingMs: slowestPingMs,
    status: outcome.status,
    processingError: outcome.processingError,
  };
  log(`result ${JSON.stringify(summary)}`);
  if (outcome.status !== 'ready') process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
