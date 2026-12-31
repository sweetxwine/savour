// Compiles content/*.txt into the seed migration, checking every cross-reference. Run: npm run seed
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url), read = (f) => readFileSync(new URL('content/' + f, root), 'utf8');
export const uuid = (s) => { const h = createHash('md5').update('savour:' + s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`; };
const fail = (m) => { throw new Error('Content error: ' + m); };
const rows = (t) => t.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('|').map((x) => x.trim()));
const list = (v, sep = ',') => (v ? v.split(sep).map((x) => x.trim()).filter(Boolean) : []);
const clean = (v) => { const t = String(v ?? '').trim(); if (/[|\n]|\$t\$/.test(t)) fail(`reserved character in "${t}"`); return t; }, block = (rs) => `$t$${rs.map((r) => r.map(clean).join('|')).join('\n')}$t$`;

const sec = Object.fromEntries(read('knowledge.txt').split(/^@/m).filter(Boolean).map((b) => { const i = b.indexOf('\n'); return [b.slice(0, i).trim(), rows(b.slice(i + 1))]; }));
const ings = new Map(rows(read('ingredients.txt')).map((r) => [r[0], r]));
const need = (slug, where) => ings.has(slug) || fail(`unknown ingredient "${slug}" in ${where}`);
const techs = new Set(sec.techniques.map((t) => t[0])), cuisines = new Set(sec.cuisines.map((c) => c[0])), sources = new Set(sec.sources.map((x) => x[0]));
const storage = new Map(sec.storage_sources.flatMap(([src, l]) => { if (!sources.has(src)) fail(src); return list(l).map((i) => (need(i, 'storage'), [i, src])); }));

sec.cuisines.forEach((r) => { if (r[7] && !sources.has(r[7])) fail(r[7]); list(r[8], ';').forEach((x) => x.indexOf(':') > 0 || fail(`region of ${r[0]}: ${x}`)); });
ings.forEach((r) => [13, 14].includes(r.length) || fail(`${r[0]} has ${r.length} fields`)); const seen = new Map();
const aliases = (r) => { const extra = []; for (const [n, a] of [r[1].toLowerCase(), r[0].replace(/-/g, ' '), ...list(r[11]).map((x) => x.toLowerCase())].entries()) { if (seen.has(a)) { if (seen.get(a) !== r[0]) fail(`alias "${a}" used by ${seen.get(a)} and ${r[0]}`); continue; } seen.set(a, r[0]); if (n > 1) extra.push(a); } return extra.join(','); };
[...sec.substitutions, ...sec.relations].forEach((r) => { need(r[0], 'pair'); need(r[1], 'pair'); });

const recipes = [];
for (const block of read('recipes.txt').split(/^= /m).filter((b) => b.trim())) {
  const lines = block.trim().split('\n'); const h = lines[0].split('|').map((x) => x.trim());
  const [slug, title, cuisine, meals, serv, prep, cook, rest, diff, tq, eq, cats, tags] = h;
  if (h.length !== 13) fail(`${slug} header has ${h.length} fields`); if (!cuisines.has(cuisine)) fail(cuisine); list(tq).forEach((t) => techs.has(t) || fail(`technique ${t}`));
  const [, bg, vessel, layers] = lines[2].match(/^art (\S+) \| ([^|]+) \| (.+)$/) ?? fail(slug + ' art');
  const ingredients = [], steps = [];
  for (const l of lines.slice(3)) {
    if (l.startsWith('- ')) {
      const m = l.slice(2).match(/^([\d.]+) (?:(g|kg|ml|l|tsp|tbsp|cup|clove|bunch|pinch|slice|can) )?([a-z-]+)(?:; (.*?))?( \?)?$/) ?? fail(`${slug}: ${l}`); need(m[3], slug);
      ingredients.push({ qty: +m[1], unit: m[2] ?? '', slug: m[3], name: ings.get(m[3])[1], note: m[4] ?? '', optional: !!m[5] });
    } else if (l.startsWith('* ')) {
      const m = l.slice(2).match(/^(.*?)(?: \[(\d+)([mh]) ([^\]]+)\])?$/); steps.push({ body: m[1], timer: m[2] ? +m[2] * (m[3] === 'h' ? 3600 : 60) : null, label: m[4] ?? '' });
    } else fail(`${slug}: ${l}`);
  }
  const has = new Set(ingredients.filter((i) => !i.optional).flatMap((i) => list(ings.get(i.slug)[4]))), no = (...x) => x.every((k) => !has.has(k));
  const diets = [no('meat', 'fish', 'rennet') && 'vegetarian', no('meat', 'fish', 'dairy', 'egg', 'honey') && 'vegan', no('gluten') && 'gluten-free', no('dairy') && 'dairy-free', no('peanut', 'nuts') && 'nut-free'].filter(Boolean);
  recipes.push({ id: uuid(slug), slug, title, desc: lines[1], cuisine, meals: list(meals), serv: +serv, prep: +prep, cook: +cook, rest: +rest, diff: +diff, tq: list(tq), eq: list(eq), cats: list(cats), tags: list(tags), diets, art: { bg, vessel, layers }, ingredients, steps });
}
const vids = sec.techniques.flatMap((r) => list(r[8], ';').map((v) => { const [p, id, ...rest] = v.split(':'); const channel = rest.pop(); return [r[0], p, id, rest.join(':'), channel]; }));
const forRecipe = { 'stiff-porridge': 'sadza', 'one-pot-rice': 'jollof-rice', tempering: 'dal-tadka' };
// Rows travel as plain "a|b|c" text and are unpacked by the database: easy to read, easy to diff.
const rowsOf = (rs) => `(select string_to_array(l, '|') f from string_to_table(${block(rs)}, E'\\n') l) r`, A = (n, sep = ',') => `coalesce(string_to_array(nullif(f[${n}], ''), '${sep}'), '{}')`, N = (n) => `nullif(f[${n}], '')`;
const knowledge = [
  `insert into public.culinary_sources (slug, title, publisher, url) select f[1], f[2], f[3], f[4] from ${rowsOf(sec.sources)};`,
  `create temp table seed_cuisines on commit drop as select f from ${rowsOf(sec.cuisines.map((r) => [...r.slice(0, 5), list(r[5]).join(','), list(r[6]).join(','), r[7], list(r[8], ';').join(';')]))};\ninsert into public.cuisines (slug, name, country, summary, context, dishes, methods, source_slug) select f[1], f[2], f[3], f[4], f[5], ${A(6)}, ${A(7)}, ${N(8)} from seed_cuisines;\ninsert into public.cuisine_regions (cuisine_slug, position, name, note) select f[1], n, split_part(x, ':', 1), split_part(x, ':', 2) from seed_cuisines, string_to_table(f[9], ';') with ordinality t(x, n);`,
  `create temp table seed_ingredients on commit drop as select f from ${rowsOf([...ings.values()].map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], storage.get(r[0]), r[12], r[13], aliases(r)]))};\ninsert into public.ingredients (slug, name, category, colour, contains, piece_g, density_g_ml, description, flavour, texture, storage, storage_source, origin, uses) select f[1], f[2], f[3], f[4], ${A(5)}, ${N(6)}::numeric, ${N(7)}::numeric, f[8], ${N(9)}, ${N(10)}, ${N(11)}, ${N(12)}, ${N(13)}, ${N(14)} from seed_ingredients;\ninsert into public.ingredient_aliases (alias, ingredient_slug) select distinct a, f[1] from seed_ingredients, unnest(${A(15)} || array[lower(f[2]), replace(f[1], '-', ' ')]) a;`,
  `insert into public.ingredient_substitutions (original, alternative, ratio, reason, flavour, texture, implications, limits) select f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8] from ${rowsOf(sec.substitutions.map((r) => Array.from({ length: 8 }, (_, i) => r[i] ?? '')))};`,
  `insert into public.ingredient_relations (a, b, kind, note) select f[1], f[2], f[3], f[4] from ${rowsOf(sec.relations)};`,
  `create temp table seed_techniques on commit drop as select f from ${rowsOf(sec.techniques.map((r) => [r[0], r[1], r[2], ...[3].map((i) => list(r[i], ';').join(';')), r[4], ...[5, 6, 7].map((i) => list(r[i], ';').join(';'))]))};\ninsert into public.cooking_techniques (slug, name, summary, equipment, preparation, mistakes, tips) select f[1], f[2], f[3], ${A(4, ';')}, f[5], ${A(7, ';')}, ${A(8, ';')} from seed_techniques;\ninsert into public.technique_steps (technique_slug, position, body) select f[1], n, x from seed_techniques, string_to_table(f[6], ';') with ordinality t(x, n);`,
  `insert into public.video_references (provider, external_id, url, title, channel, technique_slug) select f[2], f[3], 'https://www.youtube.com/watch?v=' || f[3], f[4], f[5], f[1] from ${rowsOf(vids)};`,
];
const lines = recipes.flatMap((r) => [`=${[r.slug, r.title, r.cuisine, r.meals.join(','), r.serv, r.prep, r.cook, r.rest, r.diff, r.tq.join(','), r.eq.join(','), r.cats.join(','), r.tags.join(','), r.diets.join(','), r.art.bg, r.art.vessel, r.art.layers, r.desc].map(clean).join('|')}`, ...r.ingredients.map((i) => `-${[i.qty, i.unit, i.slug, i.note, i.optional ? 1 : 0].map(clean).join('|')}`), ...r.steps.map((x) => `*${[x.timer ?? '', x.label, x.body].map(clean).join('|')}`)]);
const cookbook = [
  `-- "=" starts a recipe, "-" is an ingredient (amount|unit|ingredient|note|optional), "*" is a step (timer seconds|timer name|text).\ncreate temp table seed_lines on commit drop as select n, left(l, 1) kind, string_to_array(substr(l, 2), '|') f, count(*) filter (where l like '=%') over (order by n) rec from string_to_table($t$${lines.join('\n')}$t$, E'\\n') with ordinality t(l, n);`,
  `create temp table seed_ids on commit drop as select rec, (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-4' || substr(h, 14, 3) || '-8' || substr(h, 18, 3) || '-' || substr(h, 21))::uuid id from (select rec, md5('savour:' || f[1]) h from seed_lines where kind = '=') x;`,
  `insert into public.recipes (id, slug, title, cuisine_slug, meal_types, servings, prep_min, cook_min, rest_min, difficulty, techniques, equipment, categories, tags, diets, art, description, visibility, provenance, attribution, published_at)\n  select id, f[1], f[2], f[3], ${A(4)}, f[5]::numeric, f[6]::int, f[7]::int, f[8]::int, f[9]::int, ${A(10)}, ${A(11)}, ${A(12)}, ${A(13)}, ${A(14)}, jsonb_build_object('bg', f[15], 'vessel', f[16], 'layers', f[17]), f[18], 'public', 'curated', 'Written for Savour', '2026-12-31' from seed_lines join seed_ids using (rec) where kind = '=' order by n;`,
  `insert into public.recipe_ingredients (recipe_id, position, qty, unit, ingredient_slug, name, note, optional) select id, row_number() over (partition by rec order by n), f[1]::numeric, f[2], f[3], i.name, f[4], f[5] = '1' from seed_lines join seed_ids using (rec) join public.ingredients i on i.slug = f[3] where kind = '-';`,
  `insert into public.recipe_steps (recipe_id, position, timer_seconds, timer_label, body) select id, row_number() over (partition by rec order by n), ${N(1)}::int, f[2], f[3] from seed_lines join seed_ids using (rec) where kind = '*';`,
  `insert into public.video_references (provider, external_id, url, title, channel, recipe_id) select v.provider, v.external_id, v.url, v.title, v.channel, r.id from public.video_references v join (values ${Object.entries(forRecipe).map(([t, r]) => `('${t}', '${r}')`).join(', ')}) x (technique, recipe) on x.technique = v.technique_slug join public.recipes r on r.slug = x.recipe;`,
];
const version = createHash('sha256').update([...knowledge, ...cookbook].join()).digest('hex').slice(0, 12);
cookbook.push(`insert into public.catalog_meta (version) values ('${version}');`);
const save = (f, parts) => writeFileSync(new URL('supabase/migrations/' + f, root), `-- Generated by scripts/seed.mjs from content/*.txt. Edit the text files, not this one.\n${parts.join('\n')}\n`);
save('20261231000004_seed_knowledge.sql', knowledge); save('20261231000005_seed_recipes.sql', cookbook);
writeFileSync(new URL('content/.plates.json', root), JSON.stringify({ recipes: recipes.map((r) => ({ slug: r.slug, art: r.art })), ingredients: [...ings.values()].map((r) => ({ slug: r[0], category: r[2], colour: r[3] })) }));
console.log(`${ings.size} ingredients, ${recipes.length} recipes, ${techs.size} techniques, ${cuisines.size} cuisines, ${sec.substitutions.length} substitutions, ${vids.length} videos; version ${version}`);
