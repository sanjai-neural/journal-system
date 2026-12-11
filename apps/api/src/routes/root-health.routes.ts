import { Router, type Request, type Response } from 'express';
import { HealthService } from '../services/health.service.js';

/**
 * Standard platform liveness/readiness probes, at the site root (not under /api/v1 — most hosts, including
 * Hostinger, poll one fixed path and expect no auth, no body, no config leakage).
 */
export const rootHealthRouter = Router();

// Liveness: the HTTP process itself is up and can answer at all. No dependency is checked here — a
// database or storage outage must never make this report "down" (that is what /readyz is for); doing so
// would make an orchestrator kill/restart an instance that a restart cannot actually fix.
rootHealthRouter.get('/healthz', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

// Readiness: can this instance serve real traffic right now? Only the database is probed (the one
// dependency almost every request needs). The failure reason is logged server-side (HealthService) and
// never echoed here — no error message, no connection string, no stack trace.
rootHealthRouter.get('/readyz', async (_req: Request, res: Response) => {
  const { status } = await HealthService.checkDatabase();
  const ready = status === 'connected';
  res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'error' });
});
