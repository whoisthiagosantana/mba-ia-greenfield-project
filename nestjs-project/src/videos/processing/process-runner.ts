import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
const SIGNATURE_QUERY = /\?X-Amz-[^\s'"]*?(?=:?(\s|$|'|"))/g;

export class ProcessFailedError extends Error {
  constructor(
    command: string,
    readonly stderr: string,
    readonly timedOut: boolean,
  ) {
    super(
      timedOut
        ? `${command} timed out`
        : `${command} failed: ${stderr.trim() || 'no error output'}`,
    );
    this.name = 'ProcessFailedError';
  }
}

interface ExecFailure {
  stderr?: string;
  killed?: boolean;
  code?: number | string;
  message: string;
}

/** Presigned URLs are credentials: they never reach an error message. */
function redactSignatures(text: string): string {
  return text.replace(SIGNATURE_QUERY, '?[signature]');
}

/**
 * Runs a binary with an argument array (never through a shell), bounded in time
 * and output. Returns its standard output.
 */
export async function runProcess(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(command, args, {
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: MAX_OUTPUT_BYTES,
    });
    return stdout;
  } catch (err) {
    const failure = err as ExecFailure;
    throw new ProcessFailedError(
      command,
      redactSignatures(failure.stderr || String(failure.code ?? '')),
      failure.killed === true,
    );
  }
}
