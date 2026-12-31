import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import * as Q from '../../src/lib/quantity'; import * as K from '../../src/lib/kitchen'; import * as T from '../../src/lib/timers'; import * as S from '../../src/lib/schema'; import * as O from '../../src/lib/ops'; import { plateSvg, safeArt } from '../../src/lib/plate';
import type { Ingredient, PantryItem, Recipe, ShoppingItem } from '../../src/lib/types';
const ing = (slug: string, x: Partial<Ingredient> = {}): Ingredient => ({ slug, name: slug.replace(/-/g, ' '), category: 'Vegetables', colour: '#000', contains: [], piece_g: null, density_g_ml: null, description: '', aliases: [], ...x });
const L = K.buildLookup({ ingredients: [ing('tomato', { piece_g: 120, aliases: ['tomatoes', 'madomasi'] }), ing('onion', { piece_g: 150 }), ing('rice', { density_g_ml: 0.8 }), ing('salt'), ing('egg', { contains: ['egg'], aliases: ['eggs'] }), ing('banana', { piece_g: 120 }), ing('garlic'), ing('covo', { name: 'Covo or collard greens', aliases: ['greens'] }), ing('beef-chuck', { name: 'Stewing beef', aliases: ['beef'], contains: ['meat'] })] });
const ri = (slug: string, qty: string | null, unit = '', o = {}) => ({ section: '', ingredient_slug: slug, name: slug, qty, unit, note: '', optional: false, ...o });
const recipe = (ingredients: ReturnType<typeof ri>[], x = {}): Recipe => ({ id: 'r', title: 'R', servings: '4', ingredients, steps: [], ...x }) as unknown as Recipe;
const pan = (slug: string, qty: string | null, unit = '', x = {}): PantryItem => ({ id: slug + unit, ingredient_slug: slug, name: slug, qty, unit, available: true, expires_on: null, ...x }) as unknown as PantryItem;
const f = (s: string) => Q.parse(s)!;

test('quantities parse the way people write them', () => { for (const [a, b] of [['1.5', '1.5'], ['1,5', '1.5'], ['1 1/2', '1.5'], ['1½', '1.5'], ['¾', '0.75'], ['.5', '0.5']]) assert.equal(Q.toDecimal(f(a)), b); for (const bad of ['', 'abc', '1/0', '-3', '1.2.3', '1e9']) assert.equal(Q.parse(bad), null, bad); });
test('arithmetic is exact', () => { assert.equal(Q.toDecimal(Q.add(f('0.1'), f('0.2'))), '0.3'); assert.equal(Q.toDecimal(Q.scale('1/3', 4, 12)!), '1'); assert.equal(Q.toDecimal(Q.mul(Q.div(f('1'), f('7')), f('7'))), '1'); });
test('scaling 4 to 8 doubles, and is reversible', () => { assert.equal(Q.toDecimal(Q.scale('400', '4', '8')!), '800'); assert.equal(Q.toDecimal(Q.scale(Q.toDecimal(Q.scale('250', '4', '8')!), '8', '4')!), '250'); assert.equal(Q.scale(null, 4, 8), null); });
test('unit conversion', () => { assert.equal(Q.toDecimal(Q.convert(f('1.5'), 'kg', 'g')!), '1500'); assert.equal(Q.toDecimal(Q.convert(f('2'), 'tbsp', 'tsp')!), '6'); assert.equal(Q.toDecimal(Q.convert(f('1'), 'lb', 'g')!, 3), '453.592'); });
test('weight and volume only convert with a density for that ingredient', () => { assert.equal(Q.convert(f('1'), 'cup', 'g'), null); assert.equal(Q.toDecimal(Q.convert(f('1'), 'cup', 'g', { density_g_ml: 0.8, piece_g: null })!), '200'); assert.equal(Q.convert(f('1'), 'bunch', 'g', { density_g_ml: 1, piece_g: 50 }), null); assert.equal(Q.convert(f('1'), 'clove', 'bunch'), null); });
test('display precision', () => { const s = (q: string, u: string, y?: 'imperial') => Q.show(q, u, y); assert.equal(s('1500', 'g'), '1.5 kg'); assert.equal(s('6', 'tsp'), '2 tbsp'); assert.equal(s('0.75', 'tsp'), '¾ tsp'); assert.equal(s('1.5', ''), '1½'); assert.equal(s('453.2', 'g'), '455 g'); assert.equal(s('3', 'clove'), '3 cloves'); assert.equal(s('1', 'lb', 'imperial'), '1 lb'); assert.equal(s('0.98', ''), '1'); assert.equal(s('1', 'tbsp'), '1 tbsp'); assert.equal(s('0.5', 'tbsp'), '½ tbsp'); assert.equal(s('2', 'g'), '2 g'); assert.equal(s('225', 'g'), '225 g'); assert.equal(s('0', 'g'), '0 g'); });

test('names resolve through aliases, plurals and descriptors, never by loose guessing', () => { assert.equal(K.resolve('Madomasi', L), 'tomato'); assert.equal(K.resolve('ripe tomatoes', L), 'tomato'); assert.equal(K.resolve('Eggs', L), 'egg'); assert.equal(K.resolve('eggplant', L), null); });
test('ready only when every essential is covered', () => {
  const r = recipe([ri('tomato', '4'), ri('onion', '1'), ri('salt', '1', 'tsp')]);
  assert.equal(K.matchRecipe(r, [pan('tomato', '4'), pan('onion', '2')], L).level, 'ready');
  const m = K.matchRecipe(r, [pan('tomato', '4')], L); assert.equal(m.level, 'nearly'); assert.deepEqual(m.missing.map((x) => x.key), ['onion']); assert.equal(m.covered, 1); assert.equal(m.required, 2);
  assert.equal(K.matchRecipe(r, [pan('tomato', '4'), pan('onion', '2')], L, { staples: false }).level, 'nearly');
});
test('short amounts report the gap, and different units compare through typical weights', () => {
  const m = K.matchRecipe(recipe([ri('tomato', '4')]), [pan('tomato', '240', 'g')], L); assert.equal(m.lines[0].status, 'short'); assert.equal(Q.toDecimal(m.lines[0].missing!), '2'); assert.ok(m.lines[0].approx);
  assert.equal(K.matchRecipe(recipe([ri('tomato', '4')]), [pan('tomato', '240', 'g')], L, { servings: '2' }).level, 'ready');
});
test('incomparable amounts say check, not ready', () => { const m = K.matchRecipe(recipe([ri('garlic', '3', 'clove')]), [pan('garlic', '1', 'bunch')], L); assert.equal(m.level, 'check'); assert.equal(K.matchRecipe(recipe([ri('garlic', '3', 'clove')]), [pan('garlic', null)], L).level, 'check'); });
test('zero, unavailable and optional', () => { const r = recipe([ri('egg', '2')]); assert.equal(K.matchRecipe(r, [pan('egg', '0')], L).missing.length, 1); assert.equal(K.matchRecipe(r, [pan('egg', '6', '', { available: false })], L).missing.length, 1); assert.equal(K.matchRecipe(recipe([ri('egg', '2', '', { optional: true })]), [], L).missing.length, 0); });
test('a repeated ingredient is not counted twice', () => { const m = K.matchRecipe(recipe([ri('onion', '2'), ri('onion', '1')]), [pan('onion', '2')], L); assert.deepEqual(m.lines.map((x) => x.status), ['have', 'short']); });
test('swaps are offered but never make a recipe ready', () => { const subs = [{ original: 'egg', alternative: 'banana', ratio: '', reason: '', flavour: '', texture: '', implications: '', limits: '' }]; const m = K.matchRecipe(recipe([ri('egg', '1')]), [pan('banana', '2')], L, { subs }); assert.equal(m.lines[0].swaps.length, 1); assert.equal(m.level, 'nearly'); });
test('chosen ingredients come first', () => { const a = recipe([ri('egg', '1')], { id: 'a', title: 'A' }), b = recipe([ri('tomato', '1'), ri('onion', '9')], { id: 'b', title: 'B' }); assert.equal(K.matchAll([a, b], [pan('egg', '1'), pan('tomato', '1')], L)[0].recipe.id, 'a'); assert.equal(K.matchAll([a, b], [pan('egg', '1'), pan('tomato', '1')], L, { priority: new Set(['tomato']) })[0].recipe.id, 'b'); });

const want = (slug: string, qty: string | null, unit = '') => ({ ingredient_slug: slug, name: slug, qty, unit, category: 'x', note: '' });
const item = (id: string, slug: string, qty: string | null, unit = '', checked = false) => ({ id, ...want(slug, qty, unit), checked }) as unknown as ShoppingItem;
test('shopping amounts combine only when safe', () => {
  assert.deepEqual(K.combine([item('1', 'rice', '500', 'g')], [want('rice', '0.5', 'kg')], L), { update: [{ id: '1', qty: '1000', unit: 'g' }], create: [] });
  assert.equal(K.combine([item('1', 'garlic', '1', 'bunch')], [want('garlic', '3', 'clove')], L).create.length, 1);
  assert.equal(K.combine([item('1', 'onion', '1', 'cup')], [want('onion', '200', 'g')], L).create.length, 1);
  assert.equal(K.combine([item('1', 'rice', '200', 'g')], [want('rice', '1', 'cup')], L).update[0].qty, '400');
  assert.equal(K.combine([item('1', 'rice', '500', 'g', true)], [want('rice', '100', 'g')], L).create.length, 1);
  const c = K.combine([], [want('rice', '100', 'g'), want('rice', '200', 'g'), want('rice', '1', 'kg')], L).create; assert.equal(c.length, 1); assert.equal(c[0].qty, '1300');
  assert.equal(K.combine([item('1', 'rice', '100', 'g')], [want('rice', '100', 'g'), want('rice', '100', 'g')], L).update[0].qty, '300');
});
test('cooking uses the pantry up, soonest expiry first', () => {
  const r = recipe([ri('tomato', '4'), ri('garlic', '2', 'clove')]); const p = [pan('tomato', '3', '', { id: 'late', expires_on: '2027-02-01' }), pan('tomato', '2', '', { id: 'soon', expires_on: '2027-01-02' }), pan('garlic', '1', 'bunch')];
  const c = K.consume(r, '4', p, L); assert.deepEqual(c.changes.map((x) => [x.id, x.to]), [['soon', '0'], ['late', '1']]); assert.deepEqual(c.skipped, ['garlic']);
});
test('steps find their ingredients', () => { const r = recipe([ri('beef-chuck', '1'), ri('onion', '1'), ri('covo', '1'), ri('egg', '1')], { steps: [{ body: 'Brown the beef, then add the onions.', uses: [] }, { body: 'Stir in the greens.', uses: [] }] }); assert.deepEqual(K.stepUses(r, 0, L), [0, 1]); assert.deepEqual(K.stepUses(r, 1, L), [2]); });
test('dietary labels need every ingredient to be known', () => { assert.ok(K.dietsOf([ri('tomato', '1')], L)!.includes('vegan')); assert.ok(!K.dietsOf([ri('beef-chuck', '1')], L)!.includes('vegetarian')); assert.equal(K.dietsOf([{ ...ri('x', '1'), ingredient_slug: null, name: 'mystery sauce' }], L), null); });

test('timers survive sleep, pause, and clock changes', () => {
  let t = T.start(T.newTimer('1', 'Rice', 600), 1000); assert.equal(T.remaining(t, 301_000), 300_000); assert.equal(T.stateOf(t, 9e9), 'done');
  t = T.pause(t, 61_000); assert.equal(T.remaining(t, 9e9), 540_000); assert.equal(T.stateOf(t, 9e9), 'paused'); t = T.start(t, 100_000); assert.equal(T.remaining(t, 110_000), 530_000);
  assert.equal(T.remaining(t, 50_000), 540_000); assert.equal(T.stateOf(T.reset(t), 0), 'idle'); assert.equal(T.clock(3_661_000), '1:01:01'); assert.equal(T.clock(59_001), '1:00');
  assert.equal(T.remaining(T.extend(t, 60, 110_000), 110_000), 590_000); assert.equal(T.remaining(T.extend(T.start(T.newTimer('2', '', 1), 0), 60, 5000), 5000), 60_000);
});

const good = { title: 'Sadza', servings: '4', prep_min: 5, cook_min: 20, rest_min: 0, difficulty: 1, ingredients: [ri('salt', '1/2', 'tsp')], steps: [{ body: 'Stir.' }] };
test('typed fractions are stored as decimals the database accepts', () => { const r = S.recipeSchema.parse({ ...good, servings: '4 1/2', ingredients: [ri('salt', '1 1/2', 'tsp'), ri('rice', '⅓', 'cup'), ri('egg', '')] }); assert.deepEqual([r.servings, ...r.ingredients.map((i) => i.qty)], ['4.5', '1.5', '0.333333', null]); });
test('recipe validation', () => { assert.ok(S.recipeSchema.safeParse(good).success); for (const bad of [{ title: ' ' }, { servings: '0' }, { prep_min: -1 }, { ingredients: [ri('salt', 'lots')] }, { ingredients: [ri('salt', '1', 'handful')] }, { steps: [{ body: '' }] }]) assert.ok(!S.recipeSchema.safeParse({ ...good, ...bad }).success, JSON.stringify(bad)); });
test('export and import round-trip, and damaged files explain themselves', () => {
  const text = S.exportRecipes([{ ...S.recipeSchema.parse(good), id: 'abc', provenance: 'user' } as unknown as Recipe], 'Rudo'); const back = S.importRecipes(text); assert.equal(back.recipes![0].title, 'Sadza'); assert.equal(back.recipes![0].source!.author, 'Rudo');
  assert.match(S.importRecipes('{oops').error!, /not valid JSON/); assert.match(S.importRecipes('{"format":"x"}').error!, /not a Savour/); assert.match(S.importRecipes(text.replace('"version": 1', '"version": 9')).error!, /newer version/); assert.match(S.importRecipes(text.replace('"Sadza"', '""')).error!, /title/);
});
test('video links', () => { assert.equal(S.parseVideo('https://youtu.be/m59auibqUEE')!.external_id, 'm59auibqUEE'); assert.equal(S.parseVideo('https://m.youtube.com/shorts/uVM8BMB1ZKc')!.provider, 'youtube'); assert.equal(S.parseVideo('javascript:alert(1)'), null); assert.equal(S.parseVideo('https://example.com/v')!.provider, 'other'); assert.equal(S.embedUrl(S.parseVideo('https://example.com/v')!), null); assert.equal(S.parseVideo('https://youtube.com.evil.com/watch?v=m59auibqUEE')!.provider, 'other'); });

const op = (x: Partial<O.Op>): O.Op => ({ op_id: 'a', seq: 1, entity: 'pantry_items', entity_id: 'e', type: 'upsert', payload: {}, created_at: '', base_version: 1, attempts: 0, next_attempt: 0, state: 'pending', ...x });
test('queued edits collapse; unsent create plus delete vanishes', () => {
  assert.deepEqual(O.enqueue([op({ payload: { qty: '1', name: 'x' } })], op({ op_id: 'b', seq: 2, payload: { qty: '2' } })).put[0].payload, { qty: '2', name: 'x' });
  assert.deepEqual(O.enqueue([op({ base_version: null })], op({ op_id: 'b', type: 'delete' })), { put: [], drop: ['a'] });
  assert.deepEqual(O.enqueue([op({ base_version: null, attempts: 1 })], op({ op_id: 'b', type: 'delete' })).drop, []);
});
test('an operation that may have been received is never rewritten', () => { for (const x of [{ attempts: 2 }, { state: 'sending' as const }]) { const r = O.enqueue([op({ ...x, payload: { a: 1 } })], op({ op_id: 'b', seq: 2, payload: { b: 2 } })); assert.deepEqual(r.put.map((o) => [o.op_id, o.payload]), [['b', { b: 2 }]]); assert.deepEqual(r.drop, []); } });
test('conflicts hold back only their own record', () => { const q = [op({ state: 'conflict' }), op({ op_id: 'b', seq: 2 }), op({ op_id: 'c', seq: 3, entity_id: 'z' }), op({ op_id: 'd', seq: 4, entity_id: 'y', next_attempt: 99 })]; assert.deepEqual(O.ready(q, 10).map((o) => o.op_id), ['c']); });
test('unsent changes stay visible over fresh server data', () => { assert.deepEqual(O.overlay({ a: 1, b: 1 }, [op({ payload: { b: 2 } })]), { a: 1, b: 2 }); assert.equal(O.overlay({ a: 1 }, [op({ type: 'delete' })]), null); });
test('backoff grows and stops growing', () => { assert.ok(O.backoff(1, .5) < O.backoff(4, .5)); assert.ok(O.backoff(50, 1) <= 375_000); });
test('every timed step in the seed recipes parses', () => { const n = (readFileSync('content/recipes.txt', 'utf8').match(/\[\d+[mh] /g) ?? []).length; assert.ok(n > 80); });
test('quick entry understands ordinary lines', () => { const p = (t: string) => { const x = K.parseLine(t, L)!; return [x.qty, x.unit, x.ingredient_slug, x.note]; }; assert.deepEqual(p('2 kg rice'), ['2', 'kg', 'rice', '']); assert.deepEqual(p('3 ripe tomatoes, chopped'), ['3', '', 'tomato', 'chopped']); assert.deepEqual(p('1 1/2 cups of rice'), ['1.5', 'cup', 'rice', '']); assert.deepEqual(p('½ onion'), ['0.5', '', 'onion', '']); assert.deepEqual(p('- salt'), [null, '', 'salt', '']); assert.equal(K.parseLine('2.5kg rice', L)!.qty, '2.5'); assert.equal(K.parseLine('   ', L), null); assert.equal(K.parseLine('Mystery', L)!.ingredient_slug, null); });
test('drawing hints from strangers cannot carry markup', () => { const ok = { bg: '#112233', vessel: 'plate #ffffff', layers: 'sauce #aa3311 1 0 0 .5; herbs #55aa33 9' }; assert.ok(safeArt(ok)); for (const bad of [{ bg: '"/><script>' }, { vessel: 'plate "onload=x' }, { vessel: 'cauldron #ffffff' }, { layers: 'sauce #aa3311"><image/href=x 1' }, { layers: 'sauce #aa33 1' }, { layers: 7 }]) { const a = { ...ok, ...bad } as never; assert.equal(safeArt(a), null); assert.ok(!/script|onload|image/.test(plateSvg(a, 'x'))); } assert.ok(plateSvg({ ...ok, layers: 'herbs #55aa33 99999999' }, 'x').length < 200_000); assert.equal(S.embedUrl({ provider: 'youtube', external_id: '../../evil?x', url: 'https://x', title: '', channel: '', embeddable: true }), null); });
