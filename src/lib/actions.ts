// Things several screens do.
import { combine, type Lookup, matchRecipe, type Want, wantsFrom } from './kitchen';
import { scale, toDecimal } from './quantity';
import { schedule } from './sync';
import { create, findLocal, keepOffline, prefs, remove, setMeta, state, table, update } from './store';
import type { Recipe, RecipeCard } from './types';
import { getMedia, putMedia } from './store';
import { isWeb } from './webid';
import { picture } from './web-sync';
import { download } from './api';

export const isSaved = (id: string) => table('recipe_bookmarks').some((b) => b.recipe_id === id);
export async function toggleSave(r: Recipe): Promise<boolean> {
  const b = table('recipe_bookmarks').find((x) => x.recipe_id === r.id); if (b) { remove('recipe_bookmarks', b.id); return false; }
  create('recipe_bookmarks', { recipe_id: r.id }); if (state().evicted.includes(r.id)) await setMeta('evicted', state().evicted.filter((x) => x !== r.id)); await keepOffline([r]); void keepArt(r); return true;
}
/** Copies a recipe's pictures to this device so it looks the same offline. */
export async function keepArt(r: Recipe) {
  if (isWeb(r.id)) { if (r.image_path) await picture(r.image_path).catch(() => {}); return; }
  if (r.slug) for (const f of [`/plates/${r.slug}.webp`, `/plates/${r.slug}-s.webp`, `/plates/${r.slug}-cut.webp`]) void fetch(f).catch(() => {});
  for (const p of [r.image_path, ...r.gallery, ...r.steps.map((s) => s.image_path)]) if (p && !(await getMedia(p))) await download(p).then((b) => putMedia(p, b, true)).catch(() => {});
}
export function seen(r: RecipeCard) { const { id, slug, title, description, image_path, art, cuisine_slug, meal_types, diets, servings, prep_min, cook_min, rest_min, difficulty, provenance, owner_id, author } = r; void setMeta('recent', [{ id, slug, title, description, image_path, art, cuisine_slug, meal_types, diets, servings, prep_min, cook_min, rest_min, difficulty, provenance, owner_id, author }, ...state().recent.filter((x) => x.id !== id)].slice(0, 12)).catch(() => {}); }

export function defaultList(): string { const l = table('shopping_lists').filter((x) => !x.archived).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0]; return l?.id ?? create('shopping_lists', { name: 'Shopping', archived: false }); }
export function addToList(listId: string, wants: Want[], l: Lookup) { const c = combine(table('shopping_list_items').filter((i) => i.list_id === listId), wants, l); c.update.forEach((u) => update('shopping_list_items', u.id, { qty: u.qty, unit: u.unit })); c.create.forEach((w) => create('shopping_list_items', { ...w, list_id: listId, checked: false })); return c.update.length + c.create.length; }
export function missingFor(r: Recipe, servings: string, l: Lookup): Want[] { const m = matchRecipe(r, table('pantry_items'), l, { servings, staples: prefs().assume_staples }); return wantsFrom(m.missing, l); }
/** What a set of planned meals needs beyond the pantry. Shared ingredients are added up before the pantry is subtracted. */
export function needsForPlan(meals: { recipe_id: string | null; servings: string | null }[], l: Lookup): { wants: Want[]; unknown: number } {
  let unknown = 0; const all: Recipe['ingredients'] = [];
  for (const m of meals) { if (!m.recipe_id) continue; const r = findLocal(m.recipe_id); if (!r) { unknown++; continue; } for (const i of r.ingredients) { const q = scale(i.qty, r.servings, m.servings ?? r.servings); all.push({ ...i, qty: q ? toDecimal(q) : null }); } }
  const m = matchRecipe({ servings: '1', ingredients: all } as Recipe, table('pantry_items'), l, { servings: '1', staples: prefs().assume_staples }); return { wants: wantsFrom(m.missing, l), unknown };
}
export function startCooking(r: Recipe, servings: string): string {
  const open = table('cooking_sessions').find((s) => s.recipe_id === r.id && s.status === 'active'); if (open) { if (open.servings !== servings) update('cooking_sessions', open.id, { servings }); return open.id; }
  void keepOffline([r]); void keepArt(r); return create('cooking_sessions', { recipe_id: r.id, title: r.title, servings, step_count: r.steps.length, completed_steps: [], current_step: 0, status: 'active', started_at: new Date().toISOString(), finished_at: null, reflection: '' });
}
export async function preparePhoto(file: File, max = 1600): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif|avif)$/.test(file.type)) throw new Error('Choose a JPEG, PNG or WebP photo.'); if (file.size > 30_000_000) throw new Error('That photo is larger than 30 MB.');
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('That photo could not be opened. Try a JPEG or PNG.'); }); const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const to = (type: string, q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q)); let b = await to('image/webp', .8); if (!b || b.type !== 'image/webp') b = await to('image/jpeg', .82); if (!b || b.size > 3_000_000) throw new Error('That photo could not be made small enough.'); return b;   // redrawing also removes location data
}
export const cookNow = schedule;
/** Fetches the small curated drawings while the app is idle, so the encyclopedia looks right offline too. Skipped when saving data. */
export function warmArt() {
  const c = state().catalog, conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection; if (!c || !navigator.serviceWorker?.controller || conn?.saveData || /2g/.test(conn?.effectiveType ?? '') || localStorage.getItem('savour.art') === c.version) return;
  const files = [...c.recipes.flatMap((r) => (r.slug ? [`/plates/${r.slug}-s.webp`, `/plates/${r.slug}-cut.webp`] : [])), ...c.ingredients.map((i) => `/plates/i-${i.slug}.webp`)];
  const next = async () => { const f = files.shift(); if (!f) return localStorage.setItem('savour.art', c.version); try { await fetch(f); setTimeout(next, 40); } catch { /* offline: try again next time */ } }; setTimeout(next, 4000);
}
