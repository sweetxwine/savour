// The queue rules, kept apart from storage and network so they can be tested exhaustively.
import type { Entity } from './types';
export interface Op { op_id: string; seq: number; entity: Entity; entity_id: string; type: 'upsert' | 'delete'; payload: Record<string, unknown>; created_at: string; base_version: number | null; attempts: number; next_attempt: number; state: 'pending' | 'sending' | 'conflict' | 'failed'; error?: string; server?: Record<string, unknown> }
export interface Result { op_id: string; status: 'applied' | 'merged' | 'conflict' | 'rejected'; row?: Record<string, unknown> | null; extra?: Record<string, unknown>; replaces?: string; deleted?: boolean; message?: string; code?: string; replayed?: boolean }

/**
 * Folds a new local change into the queue. Changes to a record collapse into one operation until that operation has been
 * attempted. After that it may already have reached the server, so it keeps its id and content, and newer changes line up behind it.
 */
export function enqueue(queue: Op[], op: Op): { put: Op[]; drop: string[] } {
  const same = queue.filter((o) => o.entity === op.entity && o.entity_id === op.entity_id), prev = same.filter((o) => o.state !== 'sending' && o.attempts === 0).sort((a, b) => a.seq - b.seq).at(-1);
  if (!prev) return { put: [op], drop: [] };
  if (op.type === 'delete') {
    if (prev.type === 'upsert' && prev.base_version === null && same.length === 1) return { put: [], drop: [prev.op_id] };   // made and removed before the server ever heard of it
    return { put: [{ ...op, base_version: prev.base_version }], drop: [prev.op_id] };
  }
  if (prev.type === 'delete') return { put: [op], drop: [] };
  const payload = op.entity === 'recipes' ? op.payload : { ...prev.payload, ...op.payload };
  return { put: [{ ...prev, payload, state: prev.state === 'conflict' ? 'conflict' : 'pending', error: undefined }], drop: [] };
}
/** 2 s, 4 s, 8 s … capped at five minutes, with jitter so a crowd of devices does not return at once. */
export const backoff = (attempts: number, random = Math.random()) => Math.min(300_000, 2 ** Math.min(attempts, 9) * 1000) * (0.75 + random / 2);
/** Operations whose turn it is. A record with an unresolved conflict or failure holds back its own later changes only. */
export function ready(queue: Op[], now: number, limit = 40): Op[] {
  const blocked = new Set(queue.filter((o) => o.state === 'conflict' || o.state === 'failed').map((o) => o.entity_id));
  return queue.filter((o) => o.state === 'pending' && o.next_attempt <= now && !blocked.has(o.entity_id)).sort((a, b) => a.seq - b.seq).slice(0, limit);
}
/** The record to show: what the server has, with this device's unsent changes laid on top. */
export function overlay(server: Record<string, unknown>, pending: Op[]): Record<string, unknown> | null {
  let row: Record<string, unknown> | null = server;
  for (const o of [...pending].sort((a, b) => a.seq - b.seq)) row = o.type === 'delete' ? null : { ...(row ?? server), ...o.payload };
  return row;
}
