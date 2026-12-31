// Everything personal lives here first. Reads come from memory, writes go to IndexedDB together with a queue entry,
// and the sync engine (sync.ts) talks to the server afterwards. No screen waits for the network to save something.
import { useMemo, useSyncExternalStore } from 'react';
import { LocalDb, type Write } from './idb';
import { buildLookup, type Lookup } from './kitchen';
import { enqueue, type Op } from './ops';
import type { Timer } from './timers';
import { isWeb, type SourceId } from './webid';
import { type Catalog, ENTITIES, type Entity, type Preferences, type Profile, type Recipe, type RecipeCard, type Tables } from './types';

export interface MediaRow { path: string; blob: Blob; uploaded: boolean; at: number }
type AnyRow = Tables[Entity];
export interface WebRow { source: SourceId; at: number; parser: number; recipes: Recipe[] }
interface Mem { tables: { [E in Entity]: Map<string, Tables[E]> }; library: Map<string, Recipe>; web: Map<string, Recipe>; webRows: WebRow[]; webOff: boolean; ops: Op[]; catalog: Catalog | null; lookup: Lookup; profile: Profile | null; role: string | null; recent: RecipeCard[]; timers: Timer[]; evicted: string[]; cursor: number; lastSync: number | null }
const fresh = (): Mem => ({ tables: Object.fromEntries(ENTITIES.map((e) => [e, new Map()])) as Mem['tables'], library: new Map(), web: new Map(), webRows: [], webOff: false, ops: [], catalog: null, lookup: buildLookup(null), profile: null, role: null, recent: [], timers: [], evicted: [], cursor: 0, lastSync: null });
let mem = fresh(), db: LocalDb | null = null, uid = '', seq = 0;
export const state = () => mem; export const userId = () => uid; export const isOpen = () => !!db;

const versions = new Map<string, number>(), listeners = new Set<() => void>(), snapshots = new Map<string, unknown>();
export function emit(...topics: string[]) { for (const t of topics) versions.set(t, (versions.get(t) ?? 0) + 1); listeners.forEach((f) => f()); }
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function useTopic(topic: string) { return useSyncExternalStore(subscribe, () => versions.get(topic) ?? 0); }
export function table<E extends Entity>(e: E): Tables[E][] { const k = `${e}@${versions.get(e) ?? 0}`; const hit = snapshots.get(e) as { k: string; v: Tables[E][] } | undefined; if (hit?.k === k) return hit.v; const v = [...mem.tables[e].values()]; snapshots.set(e, { k, v }); return v; }
export function useTable<E extends Entity>(e: E) { useTopic(e); return table(e); }
export function useMem<T>(topic: string, f: (m: Mem) => T): T { const v = useTopic(topic); return useMemo(() => f(mem), [v]); }          // eslint-disable-line
export const useCatalog = () => { useTopic('catalog'); return mem.catalog; };
export const useLookup = () => { useTopic('catalog'); return mem.lookup; };
export const DEFAULT_PREFS: Omit<Preferences, 'id' | 'version' | 'created_at' | 'updated_at'> = { diets: [], cuisines: [], units: 'metric', household: 2, assume_staples: true, keep_awake: true, timer_sound: true, timer_notify: false, onboarded: false };
export const prefs = (): Preferences => ({ ...DEFAULT_PREFS, id: uid, version: 0, created_at: '', updated_at: '', ...mem.tables.user_preferences.get(uid) });
export const usePrefs = () => { const v = useTopic('user_preferences'); return useMemo(prefs, [v]); };                                    // eslint-disable-line

const STORES = { ...Object.fromEntries(ENTITIES.map((e) => [e, 'id'])), library: 'id', outbox: 'op_id', media: 'path', meta: null, web: 'source', pictures: 'path' };
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('savour'); const tab = Math.random();
export async function open(user: string) {
  if (uid === user && db) return; close(); uid = user; db = await LocalDb.open(`savour-${user}`, 2, STORES); await reload([...ENTITIES, 'library', 'web', 'outbox', 'meta']);
  // Anything that was mid-flight when the app closed goes back in the queue. The server recognises repeats.
  const stuck = mem.ops.filter((o) => o.state === 'sending'); if (stuck.length) await putOps(stuck.map((o) => ({ ...o, state: 'pending' as const })));
  navigator.storage?.persist?.().catch(() => {});
}
async function reload(stores: string[]) {
  if (!db) return;
  await Promise.all(stores.map(async (s) => {
    if (s === 'outbox') { mem.ops = await db!.all<Op>('outbox'); seq = Math.max(seq, 0, ...mem.ops.map((o) => o.seq)); }
    else if (s === 'library') mem.library = new Map((await db!.all<Recipe>('library')).map((r) => [r.id, r]));
    else if (s === 'web') useWebRows(await db!.all<WebRow>('web'));
    else if (s === 'meta') { const g = <T>(k: string) => db!.get<T>('meta', k); const c = await g<Catalog>('catalog'); if (c && c.version !== mem.catalog?.version) { mem.catalog = c; mem.lookup = buildLookup(c); } mem.profile = (await g<Profile>('profile')) ?? null; mem.role = (await g<string>('role')) ?? null; mem.recent = (await g<RecipeCard[]>('recent')) ?? []; mem.timers = (await g<Timer[]>('timers')) ?? []; mem.evicted = (await g<string[]>('evicted')) ?? []; mem.cursor = (await g<number>('cursor')) ?? 0; mem.lastSync = (await g<number>('lastSync')) ?? null; mem.webOff = (await g<boolean>('webOff')) ?? false; }
    else if (s !== 'media' && s !== 'pictures') (mem.tables as Record<string, Map<string, AnyRow>>)[s] = new Map((await db!.all<AnyRow>(s)).map((r) => [r.id, r]));
  }));
  emit(...stores, ...(stores.includes('meta') ? ['catalog', 'profile', 'recent', 'timers'] : []));
}
channel?.addEventListener('message', (e) => { if (e.data.uid === uid && e.data.tab !== tab) void reload(e.data.stores); });
export function close() { db?.close(); db = null; uid = ''; mem = fresh(); snapshots.clear(); emit(...ENTITIES, 'library', 'web', 'outbox', 'meta', 'catalog', 'profile', 'recent', 'timers'); }
export async function wipe() { const name = `savour-${uid}`; close(); await LocalDb.destroy(name); }

let storageError = ''; export const useStorageError = () => { useTopic('storage-error'); return storageError; };
export async function commit(writes: Write[]) {
  if (!db) return; const stores = [...new Set(writes.map((w) => w.store))];
  try { await db.write(writes); if (storageError) { storageError = ''; emit('storage-error'); } } catch (e) { storageError = (e as Error)?.name === 'QuotaExceededError' ? 'This device is out of space, so your last change is not saved. Free some space, then try again.' : 'Your last change could not be saved on this device. Reload Savour and check it.'; emit('storage-error'); throw e; }
  channel?.postMessage({ uid, tab, stores });
}
export async function setMeta<K extends 'catalog' | 'profile' | 'role' | 'recent' | 'timers' | 'evicted' | 'cursor' | 'lastSync' | 'webOff'>(key: K, value: Mem[K]) { mem[key] = value; if (key === 'catalog') mem.lookup = buildLookup(mem.catalog); emit(key, 'meta'); await commit([{ store: 'meta', key, put: value }]); }
export async function putOps(ops: Op[], drop: string[] = [], extra: Write[] = []) { const ids = new Set([...drop, ...ops.map((o) => o.op_id)]); mem.ops = [...mem.ops.filter((o) => !ids.has(o.op_id)), ...ops]; emit('outbox'); await commit([...drop.map((d) => ({ store: 'outbox', del: d })), ...ops.map((o) => ({ store: 'outbox', put: o })), ...extra]); }

/** Rows about a web recipe stay on this device: the account does not know the recipe, and the space there is for cooks' own work. */
const aboutWeb = (row: unknown) => isWeb((row as { recipe_id?: string | null } | null | undefined)?.recipe_id);
let onChange = () => {}; export const whenChanged = (f: () => void) => { onChange = f; };
function change(entity: Entity, id: string, type: Op['type'], payload: Record<string, unknown>, row: AnyRow | null, base: number | null) {
  const m = mem.tables[entity] as Map<string, AnyRow>, before = m.get(id); row ? m.set(id, row) : m.delete(id);
  if (aboutWeb(row ?? before)) { emit(entity); return commit([row ? { store: entity, put: row } : { store: entity, del: id }]); }
  const { put, drop } = enqueue(mem.ops, { op_id: crypto.randomUUID(), seq: ++seq, entity, entity_id: id, type, payload, created_at: new Date().toISOString(), base_version: base, attempts: 0, next_attempt: 0, state: 'pending' });
  emit(entity); const done = putOps(put, drop, [row ? { store: entity, put: row } : { store: entity, del: id }]); onChange(); return done;
}
type New<E extends Entity> = Omit<Tables[E], 'id' | 'version' | 'created_at' | 'updated_at' | 'deleted_at'>;
export function create<E extends Entity>(entity: E, values: New<E>, id: string = crypto.randomUUID()): string {
  const now = new Date().toISOString(); void change(entity, id, 'upsert', values as Record<string, unknown>, { ...values, id, version: 0, created_at: now, updated_at: now } as unknown as AnyRow, null).catch(() => {}); return id;
}
export function update<E extends Entity>(entity: E, id: string, patch: Partial<Tables[E]>) {
  const cur = mem.tables[entity].get(id); if (!cur) return; const row = { ...cur, ...patch, updated_at: new Date().toISOString() } as AnyRow;
  if (aboutWeb(cur) !== aboutWeb(row)) { const { id: _i, version: _v, created_at: _c, updated_at: _u, ...rest } = row as Tables[Entity] & Record<string, unknown>; remove(entity, id); create(entity, rest as never); return; }   // a planned meal swapped between a web recipe and one the account knows
  void change(entity, id, 'upsert', (entity === 'recipes' ? row : patch) as Record<string, unknown>, row, cur.version || null).catch(() => {});
}
export function remove(entity: Entity, id: string) { const cur = mem.tables[entity].get(id); if (cur) void change(entity, id, 'delete', {}, null, cur.version || null).catch(() => {}); }
export function setPrefs(patch: Partial<Preferences>) { mem.tables.user_preferences.has(uid) ? update('user_preferences', uid, patch) : create('user_preferences', { ...DEFAULT_PREFS, ...patch }, uid); }

/** Applies rows that came from the server. They never create queue entries. */
export async function applyServer(rows: { entity: Entity; row?: AnyRow; del?: string }[], ops: Op[] = [], drop: string[] = [], extra: Write[] = []) {
  const w: Write[] = [...extra]; for (const r of rows) { const m = mem.tables[r.entity] as Map<string, AnyRow>; if (r.row) { m.set(r.row.id, r.row); w.push({ store: r.entity, put: r.row }); } else if (r.del) { m.delete(r.del); w.push({ store: r.entity, del: r.del }); } }
  if (rows.length) emit(...new Set(rows.map((r) => r.entity))); await putOps(ops, drop, w);
}

// ── Recipes from anywhere ──
export const findLocal = (id: string): Recipe | undefined => mem.tables.recipes.get(id) ?? mem.catalog?.recipes.find((r) => r.id === id) ?? mem.library.get(id) ?? mem.web.get(id);
export async function keepOffline(recipes: Recipe[]) { const add = recipes.filter((r) => !isWeb(r.id) && !mem.tables.recipes.has(r.id)); if (!add.length) return; add.forEach((r) => mem.library.set(r.id, r)); emit('library'); await commit(add.map((r) => ({ store: 'library', put: r }))); }
export async function dropOffline(ids: string[]) { ids.forEach((i) => mem.library.delete(i)); emit('library'); await commit(ids.map((i) => ({ store: 'library', del: i }))); await setMeta('evicted', [...new Set([...mem.evicted, ...ids])]); }
export function useOfflineRecipes(): Recipe[] { const a = useTopic('recipes'), b = useTopic('library'), c = useTopic('catalog'), d = useTopic('web'); return useMemo(() => { const m = new Map<string, Recipe>(); for (const r of [...(mem.catalog?.recipes ?? []), ...mem.web.values(), ...mem.library.values(), ...mem.tables.recipes.values()]) if (!r.archived) m.set(r.id, r); return [...m.values()]; }, [a, b, c, d]); }   // eslint-disable-line

// ── Recipes from public sources ──
function useWebRows(rows: WebRow[]) { mem.webRows = rows; mem.web = new Map(rows.flatMap((x) => x.recipes.map((r) => [r.id, r] as const))); }
/** Every row on this device that points at a web recipe. They are not in the account, so signing out loses them. */
export const webKeepsakes = () => (['recipe_bookmarks', 'collection_recipes', 'planned_meals', 'cooking_sessions', 'recipe_notes'] as const).flatMap((e) => [...(mem.tables[e] as Map<string, { recipe_id: string | null }>).values()].filter(aboutWeb).map((r) => r.recipe_id!));
/** Replaces one source's recipes in a single write. Any that are saved, planned, cooked or noted stay, even if the source dropped them. */
export async function setWeb(source: SourceId, recipes: Recipe[], parser: number) {
  const fresh = new Set(recipes.map((r) => r.id)), keep = [...new Set(webKeepsakes())].flatMap((id) => { const r = mem.web.get(id); return r && r.web?.source === source && !fresh.has(id) ? [r] : []; }), row: WebRow = { source, at: Date.now(), parser, recipes: [...recipes, ...keep] };
  useWebRows([...mem.webRows.filter((x) => x.source !== source), row]); emit('web'); await commit([{ store: 'web', put: row }]);
}
export interface Picture { path: string; blob: Blob }
export const getPicture = (path: string) => db ? db.get<Picture>('pictures', path) : Promise.resolve(undefined);
export const pictureStats = async () => { const all = db ? await db.all<Picture>('pictures') : []; return { count: all.length, bytes: all.reduce((a, p) => a + p.blob.size, 0), paths: new Set(all.map((p) => p.path)) }; };
/** Written directly, because a photo that does not fit must not raise the "your change was not saved" warning. */
export const putPicture = async (p: Picture) => { await db?.write([{ store: 'pictures', put: p }]); };
export async function dropPictures() { await db?.write([{ store: 'pictures', clear: true }]); emit('pictures'); }

// ── Photos ──
export const getMedia = (path: string) => db ? db.get<MediaRow>('media', path) : Promise.resolve(undefined);
export const allMedia = () => db ? db.all<MediaRow>('media') : Promise.resolve([]);
export async function putMedia(path: string, blob: Blob, uploaded: boolean) { await commit([{ store: 'media', put: { path, blob, uploaded, at: Date.now() } }]); emit('media'); if (!uploaded) onChange(); }
export async function dropMedia(paths: string[]) { await commit(paths.map((p) => ({ store: 'media', del: p }))); emit('media'); }
