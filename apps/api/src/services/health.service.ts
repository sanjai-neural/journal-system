import fs from 'node:fs';
import path from 'node:path';
import type { HealthCheckData } from '@journal/shared-types';
import { env } from '../config/env.js';

export class HealthService {
  private static startTime = Date.now();

  public static async getHealth(): Promise<HealthCheckData> {
    const uptimeSeconds = Math.floor((Date.now() - this.startTime) / 1000);
    const memory = process.memoryUsage();
    const memoryUsageMb = Math.round((memory.heapUsed / 1024 / 1024) * 100) / 100;

    // Check storage availability
    let storageStatus: 'available' | 'unavailable' = 'unavailable';
    try {
      let storagePath = path.resolve(process.cwd(), env.STORAGE_DIR);
      if (!fs.existsSync(storagePath)) {
        const rootStoragePath = path.resolve(process.cwd(), 'storage');
        if (fs.existsSync(rootStoragePath)) {
          storagePath = rootStoragePath;
        }
      }

      if (fs.existsSync(storagePath)) {
        storageStatus = 'available';
      }
    } catch {
      storageStatus = 'unavailable';
    }

    // In Phase 1, database schema and connectivity test are scaffolded
    const databaseStatus: 'connected' | 'disconnected' | 'not_configured' = env.DATABASE_URL
      ? 'not_configured'
      : 'disconnected';

    return {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptimeSeconds,
      environment: env.NODE_ENV,
      version: '1.0.0',
      services: {
        database: databaseStatus,
        storage: storageStatus,
      },
      system: {
        nodeVersion: process.version,
        memoryUsageMb,
      },
    };
  }
}
