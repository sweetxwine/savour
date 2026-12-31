// Fetches web recipes in the background and keeps their photos. Everything lands in this browser's storage, never in Supabase.
import { useSyncExternalStore } from 'react';
import { getPicture, isOpen, putPicture, setMeta, setWeb, state, userId } from './store';
import type { Recipe } from './types';
import type { SourceId } from './webid';

/** Raise this when web.ts reads recipes differently, so devices fetch them again. */
const PARSER = 1, MONTH = 30 * 86_400_000;
const KEY = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_MEALDB_KEY || '1';                       // "1" is TheMealDB's free key. See docs/web-recipes.md before launching widely
export interface WebStatus { busy: '' | SourceId | 'photos'; done: number; total: number; error: string }
let status: WebStatus = { busy: '', done: 0, total: 0, error: '' }; const watchers = new Set<() => void>(), tell = (p: Partial<WebStatus>) => { status = { ...status, ...p }; watchers.forEach((f) => f()); };
export const useWebStatus = () => useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, () => status);
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function json<T>(url: string): Promise<T> {
  for (let n = 0; ; n++) { try { const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' }); if (r.ok) return await r.json() as T; if (r.status !== 429 && r.status < 500) throw new Error(`Answered ${r.status}`); throw Object.assign(new Error(`Answered ${r.status}`), { again: true }); } catch (e) { if (n >= 3 || (!(e as { again?: boolean }).again && !(e instanceof TypeError)) || !navigator.onLine) throw e; await nap(1500 * 2 ** n); } }
}

async function mealdb(): Promise<Recipe[]> {
  const { fromMealDb } = await import('./web'), when = new Date().toISOString(), all = new Map<string, Recipe>(), letters = [...'abcdefghijklmnopqrstuvwxyz0123456789'], { lookup, catalog } = state();
  tell({ busy: 'mealdb', done: 0, total: 0 });
  for (const c of letters) { const r = await json<{ meals: Record<string, string | null>[] | null }>(`https://www.themealdb.com/api/json/v1/${encodeURIComponent(KEY)}/search.php?f=${c}`); for (const m of Array.isArray(r.meals) ? r.meals : []) { const x = fromMealDb(m, lookup, catalog, when); if (x) all.set(x.id, x); } tell({ done: all.size }); await nap(60); }
  return [...all.values()];
}

interface WikiReply { continue?: Record<string, string>; query?: { normalized?: { from: string; to: string }[]; pages?: { pageid?: number; title: string; revisions?: { slots: { main: { content: string } } }[]; imageinfo?: { thumburl?: string; url: string; descriptionurl: string; extmetadata?: Record<string, { value: string }> }[] }[] } }
const wiki = (q: Record<string, string>) => json<WikiReply>('https://en.wikibooks.org/w/api.php?' + new URLSearchParams({ origin: '*', format: 'json', formatversion: '2', action: 'query', ...q }));
const FREE = /^(?:cc[ -]|public domain|pd\b|gfdl|gnu free|fal\b|free art|attribution|no restrictions|copyrighted free use)/i;
async function wikibooks(): Promise<Recipe[]> {
  const { fromWiki, plain, wikiPhoto } = await import('./web'), when = new Date().toISOString(), out: Recipe[] = [], files = new Map<string, Recipe[]>(), { lookup, catalog } = state(), base = { generator: 'categorymembers', gcmtitle: 'Category:Recipes with images', gcmlimit: '50', gcmnamespace: '102', prop: 'revisions', rvprop: 'content', rvslots: 'main' }; let more: Record<string, string> | undefined;
  tell({ busy: 'wikibooks', done: 0, total: 0 });
  do {
    const r = await wiki({ ...base, ...more });
    for (const p of r.query?.pages ?? []) { const text = p.revisions?.[0]?.slots.main.content; if (!text || !p.pageid) continue; let x: Recipe | null = null; try { x = fromWiki({ pageid: p.pageid, title: p.title, text }, lookup, catalog, when); } catch (e) { console.warn('Skipped', p.title, e); } if (!x) continue; out.push(x); const f = wikiPhoto(text); if (f) files.set(f, [...(files.get(f) ?? []), x]); }
    tell({ done: out.length }); more = r.continue; await nap(100);
  } while (more);
  // Each photo has its own photographer and licence. Only freely licensed ones are used, and always with their credit.
  const names = [...files.keys()]; for (let i = 0; i < names.length; i += 40) {
    const r = await wiki({ prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '960', iiextmetadatafilter: 'Artist|LicenseShortName|NonFree', titles: names.slice(i, i + 40).join('|') }), was = new Map((r.query?.normalized ?? []).map((n) => [n.to, n.from]));
    for (const p of r.query?.pages ?? []) { const ii = p.imageinfo?.[0], license = plain(ii?.extmetadata?.LicenseShortName?.value ?? ''); if (!ii || !FREE.test(license) || ii.extmetadata?.NonFree) continue; for (const x of files.get(was.get(p.title) ?? p.title) ?? files.get(p.title) ?? []) { x.image_path = ii.thumburl ?? ii.url; x.web!.photo = { by: plain(ii.extmetadata?.Artist?.value ?? '').slice(0, 100) || 'Unknown photographer', license: license.slice(0, 40), url: ii.descriptionurl }; } }
    await nap(100);
  }
  return out;
}

let running = false;
/** Fetches whatever is missing or a month old. A source that answers with far less than before is not allowed to replace what is stored. */
export async function refreshWeb(force = false): Promise<void> {
  if (running || !isOpen() || !state().catalog || !navigator.onLine || (state().webOff && !force)) return; const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection; if (!force && (conn?.saveData || /2g/.test(conn?.effectiveType ?? ''))) return;
  const who = userId(), work = async () => {
    running = true; let bad = ''; if (state().webOff) await setMeta('webOff', false);
    for (const [source, load] of [['mealdb', mealdb], ['wikibooks', wikibooks]] as const) {
      const row = state().webRows.find((x) => x.source === source); if (!force && row && row.parser === PARSER && Date.now() - row.at < MONTH) continue;
      try { const list = await load(); if (userId() !== who) break; if (list.length < Math.max(1, (row?.recipes.length ?? 0) / 2)) throw new Error(`Only ${list.length} recipes`); await setWeb(source, list, PARSER); } catch (e) { console.warn('Web recipes:', source, e); bad = 'Some web recipes could not be fetched. Savour will try again next time you open it.'; }
    }
    running = false; tell({ busy: '', error: bad });
  };
  if (navigator.locks) await navigator.locks.request('savour-web', { ifAvailable: true }, async (l) => { if (l) await work(); }); else await work();
}
export async function removeWeb() { await setMeta('webOff', true); for (const s of ['mealdb', 'wikibooks'] as const) await setWeb(s, [], PARSER); }

// ── Photos ──
const waiting: (() => void)[] = []; let active = 0; const inFlight = new Map<string, Promise<Blob>>();
async function turn<T>(f: () => Promise<T>): Promise<T> { if (active >= 5) await new Promise<void>((ok) => waiting.push(ok)); active++; try { return await f(); } finally { active--; waiting.shift()?.(); } }
/** Photos are made smaller before they are kept, so a thousand of them stay well under a hundred megabytes. */
async function shrink(b: Blob, max = 720): Promise<Blob> { const bmp = await createImageBitmap(b), k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); bmp.close(); const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/webp', .76)); return out && out.size < b.size ? out : b; }
/** From this device when it is there, otherwise fetched once and kept. */
export function picture(path: string): Promise<Blob> {
  const hit = inFlight.get(path); if (hit) return hit;
  const p = (async () => { const have = await getPicture(path); if (have) return have.blob; return turn(async () => { const r = await fetch(path, { credentials: 'omit' }); if (!r.ok) throw new Error(`Photo answered ${r.status}`); const raw = await r.blob(); if (!/^image\/(?:jpeg|png|webp|gif)/.test(raw.type)) throw new Error('Not a photo'); const blob = await shrink(raw); await putPicture({ path, blob }).catch(() => {}); return blob; }); })();
  inFlight.set(path, p); void p.finally(() => inFlight.delete(path)).catch(() => {}); return p;
}
let stop = false; export const stopPhotos = () => { stop = true; };
export async function saveAllPhotos(): Promise<{ saved: number; failed: number }> {
  if (status.busy) return { saved: 0, failed: 0 }; stop = false; const all = [...new Set([...state().web.values()].flatMap((r) => r.image_path ?? []))]; let done = 0, failed = 0; const who = userId(); tell({ busy: 'photos', done: 0, total: all.length, error: '' });
  await Promise.all(Array.from({ length: 4 }, async () => { for (let p = all.pop(); p && !stop && userId() === who && navigator.onLine; p = all.pop()) { try { await picture(p); done++; } catch { failed++; } tell({ done: done + failed }); } }));
  tell({ busy: '' }); return { saved: done, failed: failed + all.length };
}
