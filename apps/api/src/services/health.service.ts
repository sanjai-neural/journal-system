import fs from 'node:fs';
import path from 'node:path';
import type { HealthCheckData } from '@journal/shared-types';
import { env } from '../config/env.js';
import { prisma } from '../db/client.js';

type DatabaseStatus = HealthCheckData['services']['database'];
type StorageStatus = HealthCheckData['services']['storage'];

/**
 * Reports what is actually true right now. The database is probed with a real round-trip (`SELECT 1`) that is
 * abandoned after a short timeout, and storage must be a writable directory. Either failing makes the service
 * "degraded" — the HTTP layer answers 503 for that, so load balancers and orchestrators stop routing to it.
 * Failure details are logged on the server and never returned to the caller.
 */
export class HealthService {
  private static startTime = Date.now();

  /** How long the database may take to answer before it is reported as disconnected. Tests may shorten it. */
  public static dbTimeoutMs = 2000;

  private static async checkDatabase(): Promise<{
    status: DatabaseStatus;
    latencyMs: number | null;
  }> {
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        prisma.$queryRaw`SELECT 1`,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`no answer within ${this.dbTimeoutMs} ms`)),
            this.dbTimeoutMs,
          );
        }),
      ]);
      return { status: 'connected', latencyMs: Date.now() - started };
    } catch (error) {
      console.error(
        'Health check: database probe failed:',
        error instanceof Error ? error.message : error,
      );
      return { status: 'disconnected', latencyMs: null };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private static async checkStorage(): Promise<StorageStatus> {
    try {
      const dir = path.resolve(process.env.UPLOAD_BASE_DIR || env.STORAGE_DIR);
      const stat = await fs.promises.stat(dir);
      if (!stat.isDirectory()) return 'unavailable';
      await fs.promises.access(dir, fs.constants.W_OK);
      return 'available';
    } catch {
      return 'unavailable';
    }
  }

  public static async getHealth(): Promise<HealthCheckData> {
    const [database, storage] = await Promise.all([this.checkDatabase(), this.checkStorage()]);
    const healthy = database.status === 'connected' && storage === 'available';

    const data: HealthCheckData = {
      status: healthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startTime) / 1000),
      environment: env.NODE_ENV,
      version: '1.0.0',
      services: { database: database.status, storage },
      databaseLatencyMs: database.latencyMs,
    };

    // Runtime details help developers but are reconnaissance material on a public endpoint: never in production.
    if (env.NODE_ENV !== 'production') {
      data.system = {
        nodeVersion: process.version,
        memoryUsageMb: Math.round((process.memoryUsage().heapUsed / 1024 / 1024) * 100) / 100,
      };
    }
    return data;
  }
}
