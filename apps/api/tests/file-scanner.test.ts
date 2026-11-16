import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ClamAvFileScanner,
  NoopFileScanner,
  assertFileClean,
  setFileScanner,
} from '../src/services/file-scanner/file-scanner.service.js';

/** Minimal clamd INSTREAM server for protocol-level testing. */
function startFakeClamd(verdict: (received: Buffer) => string) {
  const received: Buffer[] = [];
  const server = net.createServer((socket) => {
    let buffer = Buffer.alloc(0);
    let commandSeen = false;
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!commandSeen) {
        const nul = buffer.indexOf(0);
        if (nul === -1) return;
        expect(buffer.subarray(0, nul).toString()).toBe('zINSTREAM');
        buffer = buffer.subarray(nul + 1);
        commandSeen = true;
      }
      while (buffer.length >= 4) {
        const length = buffer.readUInt32BE(0);
        if (length === 0) {
          socket.end(`${verdict(Buffer.concat(received))}\0`);
          return;
        }
        if (buffer.length < 4 + length) return;
        received.push(buffer.subarray(4, 4 + length));
        buffer = buffer.subarray(4 + length);
      }
    });
  });
  return new Promise<{ port: number; close: () => void }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close() });
    });
  });
}

describe('file scanning', () => {
  afterEach(() => setFileScanner(new NoopFileScanner()));

  it('streams the file to clamd in frames and reads a clean verdict', async () => {
    const payload = Buffer.alloc(200_000, 7); // > one 64 KiB frame
    let seen = Buffer.alloc(0);
    const server = await startFakeClamd((received) => {
      seen = received;
      return 'stream: OK';
    });
    const scanner = new ClamAvFileScanner('127.0.0.1', server.port, 5000);
    await expect(scanner.scan(payload)).resolves.toEqual({ clean: true });
    expect(Buffer.compare(seen, payload)).toBe(0);
    server.close();
  });

  it('reports the malware signature when clamd flags the stream', async () => {
    const server = await startFakeClamd(() => 'stream: Eicar-Test-Signature FOUND');
    const scanner = new ClamAvFileScanner('127.0.0.1', server.port, 5000);
    await expect(scanner.scan(Buffer.from('X5O!P%@AP'))).resolves.toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
    server.close();
  });

  it('assertFileClean rejects infected files with 422 MALWARE_DETECTED', async () => {
    const server = await startFakeClamd(() => 'stream: Win.Test.EICAR_HDB-1 FOUND');
    setFileScanner(new ClamAvFileScanner('127.0.0.1', server.port, 5000));
    await expect(assertFileClean(Buffer.from('payload'), 'manuscript')).rejects.toMatchObject({
      statusCode: 422,
      code: 'MALWARE_DETECTED',
    });
    server.close();
  });

  it('fails closed (503) when the scanner is unreachable', async () => {
    setFileScanner(new ClamAvFileScanner('127.0.0.1', 1, 1000)); // nothing listens on port 1
    await expect(assertFileClean(Buffer.from('payload'), 'manuscript')).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('treats an unexpected daemon response as a scanner failure', async () => {
    const server = await startFakeClamd(() => 'INSTREAM size limit exceeded. ERROR');
    const scanner = new ClamAvFileScanner('127.0.0.1', server.port, 5000);
    await expect(scanner.scan(Buffer.from('x'))).rejects.toThrow(/Unexpected ClamAV response/);
    server.close();
  });
});
