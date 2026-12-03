import { ProcessFailedError, runProcess } from './process-runner';

describe('runProcess', () => {
  const node = process.execPath;

  it('should return the standard output', async () => {
    await expect(
      runProcess(node, ['-e', 'process.stdout.write("ok")'], 5000),
    ).resolves.toBe('ok');
  });

  it('should pass arguments literally, without a shell', async () => {
    const hostile = '$(exit 1); `whoami`';

    await expect(
      runProcess(
        node,
        ['-e', 'process.stdout.write(process.argv[1])', hostile],
        5000,
      ),
    ).resolves.toBe(hostile);
  });

  it('should keep presigned signatures out of the error', async () => {
    const script =
      'console.error("http://minio:9000/b/k?X-Amz-Algorithm=A&X-Amz-Signature=secret: Server returned 404 Not Found"); process.exit(1)';

    const error = await runProcess(node, ['-e', script], 5000).catch(
      (err: ProcessFailedError) => err,
    );

    expect(error).toBeInstanceOf(ProcessFailedError);
    expect((error as ProcessFailedError).message).not.toContain('secret');
    expect((error as ProcessFailedError).message).toContain('404 Not Found');
  });

  it('should kill a process that exceeds the time limit', async () => {
    const error = await runProcess(
      node,
      ['-e', 'setTimeout(() => {}, 60000)'],
      200,
    ).catch((err: ProcessFailedError) => err);

    expect((error as ProcessFailedError).timedOut).toBe(true);
  });
});
