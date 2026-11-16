import net from 'node:net';
import { env } from '../../config/env.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';

export interface ScanResult {
  clean: boolean;
  /** Malware signature name when `clean` is false. */
  signature?: string;
}

export interface FileScanner {
  readonly name: string;
  scan(buffer: Buffer): Promise<ScanResult>;
}

/** Default scanner: accepts everything. Selected when FILE_SCANNER=none. */
export class NoopFileScanner implements FileScanner {
  public readonly name = 'none';

  public async scan(): Promise<ScanResult> {
    return { clean: true };
  }
}

/**
 * Minimal ClamAV (clamd) client using the INSTREAM protocol:
 *   "zINSTREAM\0" then repeated [4-byte big-endian length][data] frames, terminated by a zero-length frame.
 * The daemon answers "stream: OK" or "stream: <Signature> FOUND".
 */
export class ClamAvFileScanner implements FileScanner {
  public readonly name = 'clamav';

  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 30_000,
    private readonly chunkSize = 64 * 1024,
  ) {}

  public scan(buffer: Buffer): Promise<ScanResult> {
    return new Promise<ScanResult>((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      let response = '';
      let settled = false;

      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        fn();
      };

      socket.setTimeout(this.timeoutMs, () =>
        finish(() => reject(new Error('ClamAV scan timed out'))),
      );
      socket.on('error', (err) => finish(() => reject(err)));
      socket.on('data', (chunk) => {
        response += chunk.toString('utf8');
      });
      socket.on('close', () =>
        finish(() => {
          const answer = response.replace(/\0/g, '').trim();
          if (/\bOK$/.test(answer)) return resolve({ clean: true });
          const found = answer.match(/^stream:\s*(.+?)\s+FOUND$/i);
          if (found) return resolve({ clean: false, signature: found[1] });
          reject(new Error(`Unexpected ClamAV response: ${answer || '<empty>'}`));
        }),
      );
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let offset = 0; offset < buffer.length; offset += this.chunkSize) {
          const chunk = buffer.subarray(offset, Math.min(offset + this.chunkSize, buffer.length));
          const header = Buffer.alloc(4);
          header.writeUInt32BE(chunk.length, 0);
          socket.write(header);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
    });
  }
}

export function resolveFileScanner(): FileScanner {
  if (env.FILE_SCANNER === 'clamav') {
    return new ClamAvFileScanner(env.CLAMAV_HOST, env.CLAMAV_PORT);
  }
  return new NoopFileScanner();
}

let activeScanner: FileScanner = resolveFileScanner();

/** Replaces the active scanner (used by tests and dependency injection). */
export function setFileScanner(scanner: FileScanner): void {
  activeScanner = scanner;
}

export function getFileScanner(): FileScanner {
  return activeScanner;
}

/**
 * Fails closed: infected files are rejected (422) and an unreachable scanner rejects the upload (503)
 * so unscanned content is never persisted when scanning is configured.
 */
export async function assertFileClean(buffer: Buffer, label: string): Promise<void> {
  let result: ScanResult;
  try {
    result = await activeScanner.scan(buffer);
  } catch (error) {
    console.error(`File scanner (${activeScanner.name}) failure while scanning ${label}:`, error);
    throw new AppError(
      'File scanning service is temporarily unavailable. Please try again later.',
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.SERVICE_UNAVAILABLE,
    );
  }
  if (!result.clean) {
    throw new AppError(
      `The uploaded file "${label}" was rejected by malware scanning.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
      ErrorCode.MALWARE_DETECTED,
    );
  }
}
