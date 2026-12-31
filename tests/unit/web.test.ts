import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLookup } from '../../src/lib/kitchen';
import { exportRecipes, importRecipes } from '../../src/lib/schema';
import { amount, fromMealDb, fromWiki, ingredientLine, minutesIn, plain, split, timerIn, wikiPhoto, youtubeId } from '../../src/lib/web';
import { creditOf, isWeb, isWebPhoto } from '../../src/lib/webid';
import type { Catalog, Ingredient } from '../../src/lib/types';

const ing = (slug: string, name: string) => ({ slug, name, aliases: [], contains: [] }) as unknown as Ingredient, l = buildLookup({ ingredients: [ing('butter', 'Butter'), ing('garlic', 'Garlic'), ing('wheat-flour', 'Flour')] }), cat = { cuisines: [{ slug: 'japanese', name: 'Japanese', country: 'Japan' }] } as unknown as Catalog;
const row = (s: string) => { const i = ingredientLine(s, '', l); return i && [i.qty, i.unit, i.name, i.note, i.ingredient_slug]; };

test('amounts: fractions, ranges, glued units, thousands, decilitres', () => {
  const a = (s: string) => { const x = amount(s); return [x.qty, x.unit, x.rest]; };
  assert.deepEqual(a('1 ½ tsp'), ['1.5', 'tsp', '']); assert.deepEqual(a('1,000 g'), ['1000', 'g', '']); assert.deepEqual(a('2kg cut cubes'), ['2', 'kg', 'cut cubes']); assert.deepEqual(a('4-6'), ['4', '', 'up to 6']); assert.deepEqual(a('2 dl'), ['200', 'ml', '']); assert.deepEqual(a('1 400g tin'), ['1', '', '400g tin']); assert.deepEqual(a('Juice of 1'), [null, '', 'Juice of 1']); assert.deepEqual(a('1/0 cup')[0], null); assert.deepEqual(a('6 + cups'), ['6', '', 'cups']);
});
test('ingredient lines prefer metric weights and keep the rest as a note', () => {
  assert.deepEqual(row('1 cup (240 g / 8.5 oz) butter, softened'), ['240', 'g', 'Butter', 'softened', 'butter']); assert.deepEqual(row('250 g (1 cup) flour'), ['250', 'g', 'Flour', '', 'wheat-flour']); assert.deepEqual(row('3 garlic cloves'), ['3', '', 'Garlic cloves', '', 'garlic']); assert.deepEqual(row('2 (14 oz) cans tomatoes')?.slice(0, 3), ['2', 'can', 'Tomatoes']); assert.equal(row('* 12'), null); assert.equal(ingredientLine('Grated cheese (optional)', '', l)?.optional, true);
});
test('timers are offered only when a step names one clear time', () => {
  assert.equal(timerIn('Bake for 25-30 mins.'), 1500); assert.equal(timerIn('Rest for 1½ hours.'), 5400); assert.equal(timerIn('Fry 3 minutes each side.'), null); assert.equal(timerIn('Boil 10 minutes, then simmer 5 minutes.'), null); assert.equal(timerIn('Fold gently.'), null); assert.equal(minutesIn('1 hour 20 minutes'), 80);
});
test('long paragraphs split between sentences and lose nothing', () => { const t = Array.from({ length: 9 }, (_, i) => `Sentence number ${i} is about stirring the pot slowly and with care.`).join(' '), s = split(t); assert.ok(s.length > 1 && s.every((x) => x.length <= 400 && /\.$/.test(x))); assert.equal(s.join(' '), t); });
test('wiki markup becomes plain text, whatever is nested inside', () => {
  assert.equal(plain("Heat to {{convert|180|C}} with [[Cookbook:Onion|onions]] and '''[[Cookbook:Salt]]'''.<ref>x</ref>".replace(/<ref.*ref>/, '')), 'Heat to 180 °C with onions and Salt.'); assert.equal(plain('{{frac|1|1|2}} cups {{lang|es|{{nowrap|leche}}}} {{unknown|x|{{y}}}}'), '1 1/2 cups leche'); assert.equal(plain('a <script>alert(1)</script> b'), 'a alert(1) b'); assert.equal(typeof plain('{{{{{{ [[ broken }} [http:'), 'string');
});
test('only the right video links and photo hosts are accepted', () => {
  assert.equal(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), 'dQw4w9WgXcQ'); assert.equal(youtubeId('https://evil.example/watch?v=dQw4w9WgXcQ'), null); assert.equal(youtubeId('javascript:alert(1)'), null); assert.ok(isWebPhoto('https://www.themealdb.com/images/a.jpg/medium')); for (const bad of ['http://www.themealdb.com/a.jpg', 'https://themealdb.com.evil.example/a.jpg', 'https://tracker.example/a.gif', 'user/photo.webp', null]) assert.equal(isWebPhoto(bad), false); assert.ok(isWeb('mealdb-1')); assert.equal(isWeb('00000000-0000-4000-8000-000000000001'), false);
});
const meal = { idMeal: '7', strMeal: 'Test ramen', strCategory: 'Vegan', strCountry: 'Japan', strMealThumb: 'https://www.themealdb.com/images/media/meals/x.jpg', strYoutube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', strSource: 'https://food.example/ramen', strTags: 'Soup,Warm', strInstructions: 'step 1\r\nBoil the water for 10 minutes.\r\n\r\nSTEP 2\r\nAdd the noodles.\r\nGlaze\r\n3. Brush with butter.\r\nNotes\r\nKeeps for a day.', strIngredient1: 'Garlic', strMeasure1: '2 cloves', strIngredient2: 'Noodles', strMeasure2: '400g/14oz', strIngredient3: '', strMeasure3: ' ' };
test('TheMealDB: steps, video, credit, and diet only from the source', () => {
  const r = fromMealDb(meal, l, cat, 'now')!; assert.deepEqual(r.steps.map((s) => s.body), ['Boil the water for 10 minutes.', 'Add the noodles.', 'Brush with butter.']); assert.equal(r.steps[2].section, 'Glaze'); assert.equal(r.steps[0].timer_seconds, 600); assert.deepEqual(r.ingredients.map((i) => [i.qty, i.unit]), [['2', 'clove'], ['400', 'g']]); assert.equal(r.videos[0].external_id, 'dQw4w9WgXcQ'); assert.equal(r.cuisine_slug, 'japanese'); assert.deepEqual(r.diets, ['vegan', 'vegetarian']); assert.equal(r.web!.guessed, true); assert.deepEqual(fromMealDb({ ...meal, strCategory: 'Beef' }, l, cat, 'now')!.diets, []); assert.equal(fromMealDb({ ...meal, strInstructions: '' }, l, cat, 'now'), null);
  const back = importRecipes(exportRecipes([r], 'Me')).recipes![0]; assert.match(back.attribution, /TheMealDB.*food\.example/); assert.equal(back.source!.author, 'TheMealDB'); assert.ok(creditOf(r).length <= 380);
});
test('Wikibooks: summary box, sections, nested steps, times, photo and licence credit', () => {
  const text = "{{Recipe summary\n| Category = Bread recipes\n| Servings = 6–8\n| Time = Prep: 20 minutes<br/>Rising: 1 hour<br/>Baking: 30 minutes\n| Difficulty = 3\n| Image = [[File:My_loaf.jpg|300px]]\n}}\n{{recipe}} | [[Cookbook:Cuisine of Japan|Japan]]\n\n'''Loaf''' is a [[Cookbook:Bread|bread]] made for this test, and it is quite plain.<ref>none</ref>\n== Ingredients ==\n=== Dough ===\n* 500 [[Cookbook:Gram|g]] [[Cookbook:Flour|flour]]\n* 1 [[Cookbook:Pinch|pinch]] of salt\n== Equipment ==\n* [[Cookbook:Bowl|Bowl]]\n== Procedure ==\n# Mix.\n## Use your hands.\n# [[Cookbook:Baking|Bake]] for 30 minutes.\n== Notes, tips, and variations ==\n* Not a step.\n[[Category:Vegan recipes]]";
  const r = fromWiki({ pageid: 9, title: 'Cookbook:Test Loaf (Plain)', text }, l, cat, 'now')!; assert.equal(r.title, 'Test Loaf (Plain)'); assert.deepEqual(r.steps.map((s) => s.body), ['Mix. Use your hands.', 'Bake for 30 minutes.']); assert.deepEqual([r.prep_min, r.cook_min, r.rest_min, r.servings, r.difficulty], [20, 30, 60, '6', 2]); assert.deepEqual(r.ingredients.map((i) => [i.section, i.qty, i.unit, i.name]), [['Dough', '500', 'g', 'Flour'], ['Dough', '1', 'pinch', 'Salt']]); assert.deepEqual(r.equipment, ['Bowl']); assert.equal(wikiPhoto(text), 'File:My loaf.jpg'); assert.deepEqual(r.diets, ['vegetarian', 'vegan']); assert.equal(r.cuisine_slug, 'japanese'); assert.match(r.description, /^Loaf is a bread/); assert.match(creditOf(r), /CC BY-SA 4\.0/); assert.equal(r.web!.url, 'https://en.wikibooks.org/wiki/Cookbook:Test_Loaf_(Plain)');
  assert.equal(fromWiki({ pageid: 1, title: 'Cookbook:Salad', text: 'Just an article about salad, with no recipe in it.' }, l, cat, 'now'), null);
});
