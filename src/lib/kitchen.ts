// Deterministic kitchen logic: name lookup, recipe matching, shopping lists, pantry use-up. No network and no guesswork.
import type { Catalog, Ingredient, PantryItem, Recipe, RecipeIngredient, ShoppingItem, Substitution } from './types';
import { add, cmp, convert, type Frac, isApprox, mul, parse, scale, sub, toDecimal, toNumber } from './quantity';

export const STAPLES = new Set(['water', 'salt', 'black-pepper', 'vegetable-oil', 'sugar']);
export const CATEGORIES = ['Vegetables', 'Fruit', 'Meat & fish', 'Dairy & eggs', 'Grains & flours', 'Pulses & nuts', 'Herbs & spices', 'Oils & condiments', 'Baking & sweet', 'Other'];

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const singular = (s: string) => s.replace(/ies$/, 'y').replace(/(o|ch|sh|ss|x)es$/, '$1').replace(/([^s])s$/, '$1');
export interface Lookup { bySlug: Map<string, Ingredient>; byName: Map<string, string> }
export function buildLookup(c: Pick<Catalog, 'ingredients'> | null): Lookup {
  const bySlug = new Map<string, Ingredient>(), byName = new Map<string, string>();
  for (const i of c?.ingredients ?? []) { bySlug.set(i.slug, i); for (const n of [i.name, ...i.aliases]) { const k = norm(n); byName.set(k, i.slug); if (!byName.has(singular(k))) byName.set(singular(k), i.slug); } }
  return { bySlug, byName };
}
/** Turns "Chopped tomatoes" or "madomasi" into a known ingredient. Exact names only, plus dropping leading descriptors. */
export function resolve(name: string, l: Lookup): string | null {
  const words = norm(name).split(' ');
  for (let i = 0; i < words.length; i++) { const k = words.slice(i).join(' '); const hit = l.byName.get(k) ?? l.byName.get(singular(k)); if (hit) return hit; }
  return null;
}
const keys = new WeakMap<Lookup, WeakMap<object, string>>();
/** Remembered for each item, because matching a pantry against every recipe asks tens of thousands of times. */
const keyOf = (x: { ingredient_slug: string | null; name: string }, l: Lookup): string => { if (x.ingredient_slug) return x.ingredient_slug; let m = keys.get(l); if (!m) keys.set(l, (m = new WeakMap())); let k = m.get(x); if (k === undefined) m.set(x, (k = resolve(x.name, l) ?? 'name:' + singular(norm(x.name)))); return k; };

export type Status = 'have' | 'check' | 'short' | 'staple' | 'missing';
export interface Line { item: RecipeIngredient; index: number; key: string; status: Status; need: Frac | null; missing: Frac | null; approx: boolean; swaps: Substitution[] }
export interface Match { recipe: Recipe; lines: Line[]; required: number; covered: number; missing: Line[]; checks: Line[]; level: 'ready' | 'check' | 'nearly' | 'partial'; score: number; usesPriority: string[] }

export interface MatchOptions { servings?: string; staples?: boolean; priority?: Set<string>; subs?: Substitution[] }
/**
 * have    – enough in the pantry            check   – it is there, but the amounts cannot be compared
 * short   – some, not enough                staple  – assumed present because the cook asked us to
 * missing – not in the pantry. Swaps already in the pantry are listed, but never counted as having the ingredient.
 */
export function matchRecipe(recipe: Recipe, pantry: PantryItem[], l: Lookup, o: MatchOptions = {}): Match {
  const stock = new Map<string, PantryItem[]>();
  for (const p of pantry) if (p.available && !p.deleted_at && !(parse(p.qty)?.n === 0n)) { const k = keyOf(p, l); stock.set(k, [...(stock.get(k) ?? []), p]); }
  const used = new Map<string, Frac>();                                      // the same ingredient can appear twice in one recipe
  const lines = recipe.ingredients.map((item, index): Line => {
    const key = keyOf(item, l), facts = l.bySlug.get(key), need = scale(item.qty, recipe.servings, o.servings ?? recipe.servings);
    const swaps = (o.subs ?? []).filter((s) => s.original === key && stock.has(s.alternative));
    const base = { item, index, key, need, missing: need, approx: false, swaps };
    const have = stock.get(key);
    if (!have) return { ...base, status: o.staples !== false && STAPLES.has(key) ? 'staple' : 'missing' };
    if (!need) return { ...base, status: 'have', missing: null };
    let total: Frac | null = null, approx = false;
    for (const p of have) { const q = parse(p.qty); const c = q && convert(q, p.unit, item.unit, facts); if (!c) return { ...base, status: 'check', missing: null }; approx ||= isApprox(p.unit, item.unit); total = total ? add(total, c) : c; }
    const prior = used.get(key + '|' + item.unit); const left = prior ? sub(total!, prior) : total!;
    used.set(key + '|' + item.unit, prior ? add(prior, need) : need);
    return cmp(left, need) >= 0 ? { ...base, status: 'have', missing: null, approx } : { ...base, status: 'short', missing: sub(need, left), approx };
  });
  const req = lines.filter((x) => !x.item.optional), missing = req.filter((x) => x.status === 'missing' || x.status === 'short'), checks = req.filter((x) => x.status === 'check');
  const counted = req.filter((x) => !STAPLES.has(x.key)), covered = counted.filter((x) => x.status === 'have' || x.status === 'check').length;
  const usesPriority = [...(o.priority ?? [])].filter((k) => lines.some((x) => x.key === k));
  const level = missing.length === 0 ? (checks.length ? 'check' : 'ready') : missing.length <= 3 ? 'nearly' : 'partial';
  return { recipe, lines, required: counted.length, covered, missing, checks, level, usesPriority, score: usesPriority.length * 1000 + (missing.length === 0 ? 500 : 0) + Math.round((100 * covered) / Math.max(1, counted.length)) - missing.length * 5 };
}
export const matchAll = (recipes: Recipe[], pantry: PantryItem[], l: Lookup, o: MatchOptions = {}) =>
  recipes.map((r) => matchRecipe(r, pantry, l, o)).sort((a, b) => b.score - a.score || a.recipe.title.localeCompare(b.recipe.title));

// ───────── Shopping ─────────
export interface Want { ingredient_slug: string | null; name: string; qty: string | null; unit: string; category: string; note: string }
/** Adds wants to a list. Amounts combine when units are compatible; otherwise they stay as separate lines. Ticked lines are left alone. */
export function combine(existing: ShoppingItem[], wants: Want[], l: Lookup): { update: { id: string; qty: string; unit: string }[]; create: Want[] } {
  const update = new Map<string, { id: string; qty: string; unit: string }>(), create: Want[] = [];
  for (const w of wants) {
    const key = keyOf(w, l), facts = l.bySlug.get(key), q = parse(w.qty);
    const merge = (t: { qty: string | null; unit: string }): { qty: string; unit: string } | null => {
      const a = parse(t.qty); if (!a || !q) return null; const c = convert(q, w.unit, t.unit, facts); return c ? { qty: toDecimal(add(a, c)), unit: t.unit } : null;
    };
    const hit = existing.find((e) => !e.checked && !e.deleted_at && keyOf(e, l) === key && (merge(update.get(e.id) ?? e) || (!q && !e.qty)));
    if (hit) { const m = merge(update.get(hit.id) ?? hit); if (m) update.set(hit.id, { id: hit.id, ...m }); continue; }
    const mine = create.find((e) => keyOf(e, l) === key && (merge(e) || (!q && !e.qty)));
    if (mine) { const m = merge(mine); if (m) Object.assign(mine, m); continue; }
    create.push({ ...w });
  }
  return { update: [...update.values()], create };
}
export function wantsFrom(lines: Line[], l: Lookup): Want[] {
  return lines.map((x) => ({ ingredient_slug: l.bySlug.has(x.key) ? x.key : null, name: l.bySlug.get(x.key)?.name ?? x.item.name, qty: x.missing ? toDecimal(x.missing, 3) : null, unit: x.missing ? x.item.unit : '', category: l.bySlug.get(x.key)?.category ?? 'Other', note: '' }));
}

// ───────── Using ingredients up ─────────
/** What the pantry looks like after cooking. Items whose units cannot be compared are left untouched and reported. */
export function consume(recipe: Recipe, servings: string, pantry: PantryItem[], l: Lookup): { changes: { id: string; name: string; from: string; to: string; unit: string }[]; skipped: string[] } {
  const left = new Map<string, Frac>(), skipped: string[] = [];
  for (const item of recipe.ingredients) {
    if (item.optional) continue;
    const key = keyOf(item, l); let need = scale(item.qty, recipe.servings, servings); const have = pantry.filter((p) => p.available && !p.deleted_at && keyOf(p, l) === key); if (!have.length) continue;
    if (!need) { skipped.push(have[0].name); continue; }
    for (const p of have.sort((a, b) => (a.expires_on ?? '9').localeCompare(b.expires_on ?? '9'))) {
      const q: Frac | null = left.get(p.id) ?? parse(p.qty), n: Frac | null = q && convert(need, item.unit, p.unit, l.bySlug.get(key)); if (!q || !n) { skipped.push(p.name); break; }
      if (cmp(q, n) >= 0) { left.set(p.id, sub(q, n)); need = null; break; }
      left.set(p.id, frac0); need = convert(sub(n, q), p.unit, item.unit, l.bySlug.get(key))!;
    }
  }
  return { changes: [...left].map(([id, f]) => { const p = pantry.find((x) => x.id === id)!; return { id, name: p.name, from: p.qty!, to: toDecimal(f, 2), unit: p.unit }; }), skipped: [...new Set(skipped)] };
}
const frac0: Frac = { n: 0n, d: 1n };

/** Which ingredients a step talks about, so Cook Mode can show amounts beside it. */
export function stepUses(recipe: Recipe, i: number, l: Lookup): number[] {
  const s = recipe.steps[i]; if (s?.uses.length) return s.uses.filter((n) => recipe.ingredients[n]);
  const text = ' ' + norm(s?.body ?? '') + ' ';
  const names = (x: RecipeIngredient) => { const g = l.bySlug.get(x.ingredient_slug ?? ''); return [x.name, ...(g ? [g.name, ...g.aliases] : [])].map(norm).flatMap((n) => { const w = n.split(' '); return [n, singular(n), ...(w.length > 1 ? [w.at(-1)!, singular(w.at(-1)!)] : [])]; }).filter((n) => n.length > 2 && !['powder', 'fresh', 'paste', 'seed', 'seeds', 'leaf', 'sauce', 'plain', 'flour'].includes(n)); };
  return recipe.ingredients.flatMap((x, n) => names(x).some((k) => text.includes(` ${k} `) || text.includes(` ${k}s `) || text.includes(` ${k}es `)) ? [n] : []);
}
export const dietsOf = (ings: RecipeIngredient[], l: Lookup): string[] | null => {
  const has = new Set<string>(); for (const i of ings) { if (i.optional) continue; const g = l.bySlug.get(i.ingredient_slug ?? resolve(i.name, l) ?? ''); if (!g) return null; g.contains.forEach((c) => has.add(c)); }
  if (!ings.length) return null; const no = (...x: string[]) => x.every((k) => !has.has(k));
  return [no('meat', 'fish', 'rennet') && 'vegetarian', no('meat', 'fish', 'dairy', 'egg', 'honey') && 'vegan', no('gluten') && 'gluten-free', no('dairy') && 'dairy-free', no('peanut', 'nuts') && 'nut-free'].filter(Boolean) as string[];
};
export const totalMin = (r: { prep_min: number; cook_min: number; rest_min: number }) => r.prep_min + r.cook_min + r.rest_min;
export const ratio = (a: string, b: string) => { const x = parse(a), y = parse(b); return x && y && y.n ? toNumber(x) / toNumber(y) : 1; };
export { mul };

// ───────── Typing ingredients quickly ─────────
const UNIT_WORDS: Record<string, string> = { g: 'g', gram: 'g', grams: 'g', kg: 'kg', kilo: 'kg', kilos: 'kg', ml: 'ml', millilitres: 'ml', l: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l', tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', cup: 'cup', cups: 'cup', oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', clove: 'clove', cloves: 'clove', bunch: 'bunch', bunches: 'bunch', can: 'can', cans: 'can', tin: 'can', tins: 'can', slice: 'slice', slices: 'slice', pinch: 'pinch', pinches: 'pinch' };
/** Reads "2 kg rice", "3 tomatoes" or "½ cup of milk". Anything after a comma becomes the note. */
export function parseLine(text: string, l: Lookup): { name: string; ingredient_slug: string | null; qty: string | null; unit: string; note: string } | null {
  const [head, ...rest] = text.replace(/^[\s•*–-]+/, '').split(','), m = head.trim().match(/^((?:\d+\s+)?\d+\s*\/\s*\d+|\d*[.]?\d*\s*[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?)?\s*(.*)$/); if (!m) return null;
  let words = m[2].trim().split(/\s+/); const q = m[1] ? parse(m[1]) : null; let unit = ''; const w = words[0]?.toLowerCase().replace(/\.$/, '');
  if (q && words.length > 1 && UNIT_WORDS[w]) { unit = UNIT_WORDS[w]; words = words.slice(1); if (words[0]?.toLowerCase() === 'of') words = words.slice(1); }
  const raw = words.join(' ').trim(); if (!raw) return null; const slug = resolve(raw, l);
  return { name: raw[0].toLocaleUpperCase() + raw.slice(1), ingredient_slug: slug, qty: q ? toDecimal(q) : null, unit, note: rest.join(',').trim() };
}
