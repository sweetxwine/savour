// Validation shared by the recipe editor and by import/export. The database repeats these limits; this copy gives friendlier messages.
import { z } from 'zod';
import { parse, toDecimal, UNITS } from './quantity';
import { creditOf, SITES } from './webid';
import type { Recipe, Video } from './types';

const qty = z.string().trim().transform((s) => s || null).nullable().refine((s) => { if (s === null) return true; const f = parse(s); return !!f && f.n > 0n && f.n / f.d < 1000000n; }, 'Use a number such as 250, 1.5 or 1/2').transform((s) => (s === null ? null : toDecimal(parse(s)!)));
export const ingredientSchema = z.object({
  section: z.string().max(80).default(''), ingredient_slug: z.string().max(60).nullable().default(null), name: z.string().trim().min(1, 'Name this ingredient or remove the row').max(120),
  qty: qty.default(null), unit: z.string().max(20).default('').refine((u) => u in UNITS, 'Unknown unit'), note: z.string().max(200).default(''), optional: z.boolean().default(false),
});
export const stepSchema = z.object({
  section: z.string().max(80).default(''), body: z.string().trim().min(1, 'Describe this step or remove it').max(3000),
  timer_seconds: z.number().int().min(1).max(604800).nullable().default(null), timer_label: z.string().max(60).default(''), uses: z.array(z.number().int().min(0)).max(100).default([]), image_path: z.string().max(200).nullable().default(null),
});
export const videoSchema = z.object({
  provider: z.enum(['youtube', 'vimeo', 'dailymotion', 'other']), external_id: z.string().max(60).nullable().default(null), url: z.string().url().max(500).refine((u) => u.startsWith('https://'), 'Use a link that starts with https://'),
  title: z.string().max(200).default(''), channel: z.string().max(120).default(''), embeddable: z.boolean().default(true),
});
export const recipeSchema = z.object({
  title: z.string().trim().min(1, 'Give the recipe a name').max(140, 'Keep the name under 140 characters'), description: z.string().max(2000).default(''),
  cuisine_slug: z.string().max(60).nullable().default(null), meal_types: z.array(z.string().max(30)).max(10).default([]), categories: z.array(z.string().max(40)).max(10).default([]),
  tags: z.array(z.string().max(30)).max(20).default([]), diets: z.array(z.string().max(30)).max(10).default([]), equipment: z.array(z.string().max(80)).max(30).default([]), techniques: z.array(z.string().max(60)).max(20).default([]),
  servings: z.string().refine((s) => { const f = parse(s); return !!f && f.n > 0n && f.n / f.d <= 500n; }, 'Servings must be between 1 and 500').transform((s) => toDecimal(parse(s)!, 2)),
  prep_min: z.number().int().min(0).max(10080), cook_min: z.number().int().min(0).max(10080), rest_min: z.number().int().min(0).max(43200), difficulty: z.number().int().min(1).max(3),
  attribution: z.string().max(500).default(''), variation_note: z.string().max(300).default(''),
  ingredients: z.array(ingredientSchema).max(100), steps: z.array(stepSchema).max(100), videos: z.array(videoSchema).max(6).default([]),
});
export const publishable = (r: Pick<Recipe, 'ingredients' | 'steps'>) => r.ingredients.length > 0 && r.steps.length > 0;

/** Recognises links from supported video sites. Anything else stays a plain link. */
export function parseVideo(url: string): Video | null {
  let u: URL; try { u = new URL(url.trim()); } catch { return null; } if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^(www|m)\./, ''), base = { title: '', channel: '', embeddable: true }; let id: string | null | undefined;
  if (host === 'youtu.be') id = u.pathname.slice(1); else if (host === 'youtube.com') id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|embed)\/([\w-]+)/)?.[1];
  if (id && /^[\w-]{11}$/.test(id)) return { ...base, provider: 'youtube', external_id: id, url: `https://www.youtube.com/watch?v=${id}` };
  if (host === 'vimeo.com' && (id = u.pathname.match(/^\/(\d+)/)?.[1])) return { ...base, provider: 'vimeo', external_id: id, url: `https://vimeo.com/${id}` };
  if (host === 'dailymotion.com' && (id = u.pathname.match(/^\/video\/(\w+)/)?.[1])) return { ...base, provider: 'dailymotion', external_id: id, url: `https://www.dailymotion.com/video/${id}` };
  return { ...base, provider: 'other', external_id: null, url: u.href, embeddable: false };
}
export const embedUrl = (v: Video) => !v.embeddable || !v.external_id || !/^[\w-]{1,40}$/.test(v.external_id) ? null : v.provider === 'youtube' ? `https://www.youtube-nocookie.com/embed/${v.external_id}?autoplay=1` : v.provider === 'vimeo' ? `https://player.vimeo.com/video/${v.external_id}?autoplay=1&dnt=1` : v.provider === 'dailymotion' ? `https://geo.dailymotion.com/player.html?video=${v.external_id}` : null;

// ───────── Portable files ─────────
export const FILE_FORMAT = 'savour.recipes', FILE_VERSION = 1;
const fileSchema = z.object({ format: z.literal(FILE_FORMAT), version: z.number().int(), exported_at: z.string(), recipes: z.array(recipeSchema.extend({ source: z.object({ author: z.string().max(200), recipe_id: z.string().max(60) }).optional() })).min(1).max(200) });
export function exportRecipes(recipes: Recipe[], author: string): string {
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, exported_at: new Date().toISOString(), recipes: recipes.map((r) => ({ ...recipeSchema.parse({ ...r, difficulty: r.difficulty || 1, attribution: creditOf(r) }), source: { author: r.web ? SITES[r.web.source] : r.author?.display_name ?? (r.provenance === 'curated' ? 'Savour' : author), recipe_id: r.id } })) }, null, 2);
}
export type Imported = z.infer<typeof fileSchema>['recipes'];
export function importRecipes(text: string): { recipes?: Imported; error?: string } {
  if (text.length > 5_000_000) return { error: 'That file is larger than 5 MB.' };
  let raw: unknown; try { raw = JSON.parse(text); } catch { return { error: 'That file is not valid JSON, so it may be damaged or a different type of file.' }; }
  const head = raw as { format?: unknown; version?: unknown };
  if (head?.format !== FILE_FORMAT) return { error: 'That is not a Savour recipe file.' };
  if (typeof head.version !== 'number' || head.version > FILE_VERSION) return { error: 'That file was made by a newer version of Savour. Update the app and try again.' };
  const r = fileSchema.safeParse(raw); if (r.success) return { recipes: r.data.recipes };
  const i = r.error.issues[0]; return { error: `Recipe ${typeof i.path[1] === 'number' ? i.path[1] + 1 : ''} has a problem at “${i.path.slice(2).join(' › ') || i.path.join(' › ')}”: ${i.message}` };
}
