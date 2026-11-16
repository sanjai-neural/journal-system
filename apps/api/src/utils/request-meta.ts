import type { Request } from 'express';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

/** Extracts audit-relevant client metadata with length limits matching the AuditLog columns. */
export function getRequestMeta(req: Request): RequestMeta {
  const ip = req.ip ? String(req.ip).slice(0, 45) : undefined;
  const userAgent = req.get('user-agent');
  return {
    ipAddress: ip,
    userAgent: userAgent ? userAgent.slice(0, 500) : undefined,
  };
}
