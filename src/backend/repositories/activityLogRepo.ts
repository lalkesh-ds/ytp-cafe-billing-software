import type { SqliteDatabase } from '../db/connection';
import type { ActivityLog } from '../../shared/types';

export function logActivity(
  db: SqliteDatabase,
  input: {
    userId?: number | null;
    action: string;
    entityType?: string | null;
    entityId?: string | null;
    details?: Record<string, unknown>;
  }
): void {
  db.prepare(
    `INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details_json)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    input.userId ?? null,
    input.action,
    input.entityType ?? null,
    input.entityId ?? null,
    input.details ? JSON.stringify(input.details) : null
  );
}

export function listRecentActivityLogs(
  db: SqliteDatabase,
  limit = 100
): ActivityLog[] {
  const rows = db
    .prepare('SELECT * FROM activity_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<{
    id: number;
    user_id: number | null;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    details_json: string | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    detailsJson: r.details_json,
    createdAt: r.created_at,
  }));
}
