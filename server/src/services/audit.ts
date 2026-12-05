import crypto from 'node:crypto';
import { db } from '../db/index.js';
import { auditLogs } from '../db/schema.js';

export function recordAudit(params: {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  details?: string | null;
}): void {
  try {
    db.insert(auditLogs)
      .values({
        id: crypto.randomUUID(),
        actorEmail: params.actorEmail,
        action: params.action,
        targetType: params.targetType,
        targetId: params.targetId ?? null,
        details: params.details ?? null,
        createdAt: Date.now(),
      })
      .run();
  } catch {
    // Audit failures must never break user operations
  }
}
