// The synchronisation engine. Order matters: photos, then queued changes, then whatever is new on the server.
import { useSyncExternalStore } from 'react';
import { ApiError, configured, getSession, insert, onNetwork, rpc, upload } from './api';
import { backoff, type Op, overlay, ready, type Result } from './ops';
import { allMedia, applyServer, commit, create, emit, findLocal, isOpen, keepOffline, putMedia, putOps, setMeta, state, userId, whenChanged } from './store';
import { isWeb } from './webid';
import { type Catalog, ENTITIES, type Entity, type Profile, type Recipe, type Tables } from './types';

export type SyncState = 'offline' | 'syncing' | 'pending' | 'conflict' | 'failed' | 'synced';
export interface SyncStatus { state: SyncState; pending: number; conflicts: number; failed: number; online: boolean; message: string; lastSync: number | null }
let online = typeof navigator === 'undefined' ? true : navigator.onLine, busy = false, message = '', snap: SyncStatus | null = null, key = '';
export function status(): SyncStatus {
  const ops = state().ops, conflicts = ops.filter((o) => o.state === 'conflict').length, failed = ops.filter((o) => o.state === 'failed').length, pending = ops.length - conflicts - failed, lastSync = state().lastSync;
  const s: SyncState = !online ? 'offline' : busy ? 'syncing' : conflicts ? 'conflict' : failed || message ? 'failed' : pending ? 'pending' : 'synced';
  const k = [s, pending, conflicts, failed, message, lastSync].join(); if (!snap || k !== key) { key = k; snap = { state: s, pending, conflicts, failed, online, message, lastSync }; } return snap;
}
const watchers = new Set<() => void>(); const tell = () => watchers.forEach((f) => f());
export const useSync = () => useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, status);

const NUMERIC = ['qty', 'servings'];
/** Server rows to app rows: numbers that need exactness become text, and columns the app never uses are dropped. */
export function clean<T>(row: Record<string, unknown>): T { const { user_id: _u, seq: _s, ...r } = row; for (const k of NUMERIC) if (typeof r[k] === 'number') r[k] = String(r[k]); if (Array.isArray(r.ingredients)) r.ingredients = r.ingredients.map((i) => ({ ...i, qty: i.qty === null ? null : String(i.qty) })); return r as T; }
const recipeOf = (r: unknown) => clean<Recipe>(r as Record<string, unknown>);

async function pushMedia() { for (const m of (await allMedia()).filter((x) => !x.uploaded)) { try { await upload(m.path, m.blob); await putMedia(m.path, m.blob, true); } catch (e) { if (e instanceof ApiError && !e.network && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) { message = 'A photo could not be uploaded: ' + e.message; continue; } throw e; } } }

async function pushOps() {
  for (;;) {
    const batch = ready(state().ops, Date.now()); if (!batch.length) return;
    const sent = batch.map((o): Op => ({ ...o, state: 'sending', attempts: o.attempts + 1 })); await putOps(sent);
    let results: Result[];
    try { results = await rpc<Result[]>('sync_push', { ops: sent.map(({ op_id, entity, entity_id, type, payload, base_version }) => ({ op_id, entity, entity_id, type, payload, base_version })) }); }
    catch (e) { await putOps(sent.map((o) => ({ ...o, state: 'pending' as const, next_attempt: Date.now() + backoff(o.attempts) }))); throw e; }
    for (const r of results) await settle(sent.find((o) => o.op_id === r.op_id)!, r);
  }
}
async function settle(op: Op, r: Result) {
  const E = op.entity;
  if (r.status === 'conflict') { await putOps([{ ...op, state: 'conflict', attempts: 0, server: r.row ?? undefined }]); return; }
  if (r.status === 'rejected') { await putOps([{ ...op, state: 'failed', attempts: 0, error: r.message }]); return; }
  const later = state().ops.filter((o) => o.entity === E && o.entity_id === op.entity_id && o.op_id !== op.op_id), rows: Parameters<typeof applyServer>[0] = [];
  if (r.replaces) { rows.push({ entity: E, del: r.replaces }, { entity: E, row: clean(r.row!) }); await applyServer(rows, [], [op.op_id, ...later.map((o) => o.op_id)]); return; }
  let next: Op[] = [];
  if (r.row) { const row = clean<Tables[Entity]>(r.row), shown = overlay(row as unknown as Record<string, unknown>, later); next = later.map((o) => ({ ...o, base_version: row.version })); rows.push(shown ? { entity: E, row: { ...shown, version: row.version } as unknown as Tables[Entity] } : { entity: E, del: op.entity_id }); }
  else if (r.deleted && !later.length) rows.push({ entity: E, del: op.entity_id });
  if (r.extra) rows.push({ entity: E, row: clean(r.extra) });
  await applyServer(rows, next, [op.op_id]);
}

async function pull() {
  const r = await rpc<{ cursor: number; entities: Record<Entity, Record<string, unknown>[]>; profile: Profile; role: string | null }>('sync_pull', { since: state().cursor }), rows: Parameters<typeof applyServer>[0] = [];
  for (const E of ENTITIES) for (const raw of r.entities[E] ?? []) {
    const mine = state().ops.filter((o) => o.entity === E && o.entity_id === raw.id);
    if (raw.deleted_at) { if (!mine.some((o) => o.type === 'upsert')) rows.push({ entity: E, del: raw.id as string }); continue; }
    if (E === 'recipes' && mine.length) continue;                                   // the push step will compare versions
    const shown = overlay(clean(raw), mine); if (shown) rows.push({ entity: E, row: shown as unknown as Tables[Entity] });
  }
  if (rows.length) await applyServer(rows);
  await setMeta('profile', r.profile); await setMeta('role', r.role); await setMeta('cursor', r.cursor);
}
async function pullCatalog() { const c = await rpc<Catalog & { unchanged?: boolean }>('get_catalog', { known: state().catalog?.version ?? null }); if (c && !c.unchanged) await setMeta('catalog', { ...c, recipes: c.recipes.map(recipeOf) }); }
/** Saved, planned and collected recipes are copied to this device without being asked. */
async function pullLibrary() {
  const t = state().tables, wanted = new Set([...[...t.recipe_bookmarks.values()].map((b) => b.recipe_id), ...[...t.collection_recipes.values()].map((c) => c.recipe_id), ...[...t.planned_meals.values()].flatMap((p) => p.recipe_id ?? [])]);
  const ids = [...wanted].filter((i) => !isWeb(i) && !findLocal(i) && !state().evicted.includes(i)); for (let i = 0; i < ids.length; i += 50) await keepOffline((await rpc<unknown[]>('get_recipes', { ids: ids.slice(i, i + 50) })).map(recipeOf));
}
export async function fetchRecipe(id: string): Promise<Recipe | null> { if (isWeb(id)) return null; const [r] = await rpc<unknown[]>('get_recipes', { ids: [id] }); if (!r) return null; const x = recipeOf(r); if (state().library.has(id)) await keepOffline([x]); return x; }

let timer: ReturnType<typeof setTimeout> | undefined, again = false;
export function schedule(ms = 700) { clearTimeout(timer); timer = setTimeout(() => void sync(), ms); }
export async function sync(manual = false): Promise<void> {
  if (!configured || !isOpen() || !getSession() || getSession()!.user.id !== userId()) return;
  if (busy) { again = true; return; }
  if (manual) await putOps(state().ops.filter((o) => o.state === 'pending').map((o) => ({ ...o, next_attempt: 0 })));
  if (!navigator.onLine) { online = false; tell(); return; }
  const work = async () => {
    busy = true; message = ''; tell();
    try { await pushMedia(); await pushOps(); await pull(); await Promise.all([pullCatalog(), pullLibrary()]); await setMeta('lastSync', Date.now()); }
    catch (e) { if (!(e instanceof ApiError)) { console.error(e); message = 'Syncing stopped unexpectedly. Your changes are safe on this device.'; } else if (!e.network) message = e.message; }
    finally { busy = false; tell(); }
  };
  if (navigator.locks) await navigator.locks.request('savour-sync', { ifAvailable: true }, async (l) => { if (l) await work(); }); else await work();
  if (again) { again = false; schedule(50); } else { const waiting = state().ops.filter((o) => o.state === 'pending').map((o) => o.next_attempt); if (waiting.length) schedule(Math.max(500, Math.min(...waiting) - Date.now())); }
}
export function startSync() {
  whenChanged(() => { tell(); schedule(); });
  const offs = [onNetwork((ok) => { if (ok !== online) { online = ok; tell(); } })];
  const up = () => { online = true; tell(); void sync(true); }, down = () => { online = false; tell(); }, seen = () => { if (document.visibilityState === 'visible') schedule(100); };
  addEventListener('online', up); addEventListener('offline', down); document.addEventListener('visibilitychange', seen); const beat = setInterval(() => { if (document.visibilityState === 'visible') void sync(); }, 60_000);
  void sync(); return () => { offs.forEach((f) => f()); removeEventListener('online', up); removeEventListener('offline', down); document.removeEventListener('visibilitychange', seen); clearInterval(beat); clearTimeout(timer); };
}

// ── Decisions only a person can make ──
export async function resolve(op: Op, choice: 'mine' | 'theirs' | 'both') {
  const server = clean<Tables[Entity]>(op.server ?? {}), E = op.entity;
  if (choice === 'mine') await putOps([{ ...op, op_id: crypto.randomUUID(), base_version: server.version, state: 'pending', server: undefined }], [op.op_id]);
  else { if (choice === 'both' && E === 'recipes') { const m = op.payload as unknown as Recipe; create('recipes', { ...m, title: `${m.title} (my copy)`.slice(0, 140), visibility: 'private', variation_of: null }); } await applyServer([{ entity: E, row: server }], [], [op.op_id]); }
  tell(); schedule(0);
}
export async function retry(op: Op) { await putOps([{ ...op, state: 'pending', error: undefined, next_attempt: 0 }]); tell(); schedule(0); }
export async function discard(op: Op) { await applyServer(op.base_version === null && op.type === 'upsert' ? [{ entity: op.entity, del: op.entity_id }] : [], [], [op.op_id]); if (op.base_version !== null) await setMeta('cursor', 0); emit(op.entity); tell(); schedule(0); }
export { commit, insert };
