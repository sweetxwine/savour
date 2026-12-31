// Recipes from free public sources: TheMealDB and the Wikibooks Cookbook. This file only reads and tidies them.
// Nothing here talks to Supabase. store.ts keeps the result on the device, and web-sync.ts decides when to fetch.
import { type Lookup, resolve } from './kitchen';
import { add, frac, parse, toDecimal } from './quantity';
import { isWebPhoto } from './webid';
import type { Catalog, Recipe, RecipeIngredient, RecipeStep, WebInfo } from './types';

type Kitchen = Pick<Catalog, 'cuisines'> | null;

// ───────── Amounts ─────────
const UNIT: Record<string, string> = {}; for (const [u, words] of Object.entries({ g: 'g gr gm gms gram grams gramme grammes', kg: 'kg kgs kilo kilos kilogram kilograms', ml: 'ml mls milliliter milliliters millilitre millilitres', l: 'l litre litres liter liters', tsp: 'tsp tsps teaspoon teaspoons', tbsp: 'tbsp tbsps tbs tbls tblsp tblsps tablespoon tablespoons', cup: 'cup cups', oz: 'oz ounce ounces', lb: 'lb lbs pound pounds', clove: 'clove cloves', bunch: 'bunch bunches', can: 'can cans tin tins', slice: 'slice slices', pinch: 'pinch pinches' })) for (const w of words.split(' ')) UNIT[w] = u;
const GLYPH = '¼½¾⅓⅔⅛⅜⅝⅞', NUM = `(?:\\d+\\s+\\d+\\s*[/⁄]\\s*\\d+|\\d+\\s*[/⁄]\\s*\\d+|\\d+\\s*[${GLYPH}]|[${GLYPH}]|\\d*[.,]\\d+|\\d+)`, LEAD = new RegExp(`^(${NUM})(?:\\s*(?:-|–|—|to|or)\\s*(${NUM}))?(?![\\d/])\\s*`, 'i');
const flat = (s: string) => s.replace(/&nbsp;|[\u00a0\u2009\u202f]/g, ' ').replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/⁄/g, '/').replace(/\s+/g, ' ').trim();
export interface Amount { qty: string | null; unit: string; rest: string }
/** Reads the amount at the start of some text. Ranges use the smaller number and say so. Anything unclear is left as words. */
export function amount(text: string): Amount {
  const s = flat(text), m = s.match(LEAD), q = m && parse(m[1]); if (!m || !q || q.n <= 0n) return { qty: null, unit: '', rest: s };
  let rest = s.slice(m[0].length), unit = ''; const fl = rest.match(/^(?:fl\.?|fluid)\s*(?:oz|ounces?)\b\.?\s*/i), w = rest.match(/^([a-z]+)\b\.?\s*/i);
  if (fl) { unit = 'fl oz'; rest = rest.slice(fl[0].length); } else if (w && (UNIT[w[1].toLowerCase()] || w[1] === 'T')) { unit = w[1] === 'T' ? 'tbsp' : UNIT[w[1].toLowerCase()]; rest = rest.slice(w[0].length); }
  let total = q; const met = !unit && rest.match(/^([dc])l\b\.?\s*/i); if (met) { total = frac(q.n * (met[1].toLowerCase() === 'd' ? 100n : 10n), q.d); unit = 'ml'; rest = rest.slice(met[0].length); } rest = rest.replace(/^\+\s*(?=[a-z])/i, ''); if (!unit) { const late = rest.match(/^(cups?|tablespoons?|teaspoons?)\s+/i); if (late) { unit = UNIT[late[1].toLowerCase()]; rest = rest.slice(late[0].length); } }
  const plus = rest.match(new RegExp(`^(?:\\+|plus|and)\\s*(${NUM})\\s*([a-z]+)\\b\\s*`, 'i')), extra = plus && parse(plus[1]);                      // "¼ cup + 2 tbsp"
  if (plus && extra && UNIT[plus[2].toLowerCase()] === 'tbsp' && unit === 'cup') { total = add(q, frac(extra.n * 15n, extra.d * 250n)); rest = rest.slice(plus[0].length); }
  const hi = m[2] && parse(m[2]); return { qty: toDecimal(total), unit, rest: (hi ? `up to ${m[2].replace(/\s+/g, ' ')}${rest ? ', ' : ''}` : '') + rest };
}
const MEASURED = new RegExp(`^(?:about|approx\\.?|approximately|around|~|≈)?\\s*${NUM}`), cap = (s: string) => s && s[0].toLocaleUpperCase() + s.slice(1);
/** A whole ingredient line, such as "1 cup (240 g / 8.5 oz) butter, softened". Metric weights in brackets win over cups and ounces. */
export function ingredientLine(text: string, section: string, l: Lookup): RecipeIngredient | null {
  const optional = /\boptional(ly)?\b/i.test(text), a = amount(flat(text).replace(/\s*[([]\s*optional\s*[)\]]/gi, '').replace(/,?\s*optional\s*$/i, '')), notes: string[] = []; let { qty, unit, rest } = a;
  const range = rest.match(/^up to [^,]+(?:, |$)/)?.[0]; if (range) { rest = rest.slice(range.length); notes.push(range.replace(/, $/, '')); }
  const slash = rest.match(new RegExp(`^/\\s*(${NUM})\\s*([a-z]+)\\b\\.?\\s*`, 'i')); if (slash) rest = rest.slice(slash[0].length);                         // "250 g / 9 oz flour"
  rest = rest.replace(/\(([^()]*)\)/g, (_, inner: string) => { const t = inner.trim(); if (qty && MEASURED.test(t)) { const metric = t.match(new RegExp(`(${NUM})\\s*(g|grams?|kg|ml)\\b`, 'i')), v = metric && parse(metric[1]); if (v && v.n > 0n && !['g', 'kg', 'ml', 'l'].includes(unit) && !/each|per/i.test(t)) { qty = toDecimal(v); unit = UNIT[metric![2].toLowerCase()]; return ' '; } if (['g', 'kg', 'ml', 'l'].includes(unit)) return ' '; } if (t) notes.push(t); return ' '; }).replace(/\s+/g, ' ').replace(/\s+([,;:.])/g, '$1').trim();
  const late = !unit && qty ? rest.match(/^([a-z]+)\s+(?=\p{L})/iu) : null; if (late && UNIT[late[1].toLowerCase()]) { unit = UNIT[late[1].toLowerCase()]; rest = rest.slice(late[0].length); }                      // "2 (14 oz) cans tomatoes"
  rest = rest.replace(/^(?:of|each|ea\.?)\s+/i, '').replace(/^[,;:.\-–\s]+/, ''); const cut = rest.search(/[,;:]\s|\s[–—-]\s|\s(?:to taste|as needed|for (?:garnish|serving|frying|dusting|greasing|topping|brushing|decoration))\b/i); let name = cut > 0 ? rest.slice(0, cut) : rest; if (cut > 0) notes.unshift(rest.slice(cut).replace(/^[,;:–—\-\s]+/, ''));
  name = name.replace(/[.,;:\s]+$/, ''); if (!/\p{L}{2}/u.test(name)) return null; if (name.length > 120) { notes.unshift(name); name = name.slice(0, 117).replace(/\s\S*$/, '') + '…'; }
  return { section, ingredient_slug: known(name, l), name: cap(name), qty, unit, note: notes.filter(Boolean).join(', ').slice(0, 200), optional };
}
const known = (name: string, l: Lookup) => resolve(name.replace(/\s+(?:cloves?|leaf|leaves|powder)$/i, (m) => (/powder/i.test(m) ? m : '')), l) ?? resolve(name, l);

// ───────── Steps ─────────
const TIME = /(?:(\d+(?:\.\d+)?|[¼½¾]|\d+\s*[¼½¾])\s*(?:-|–|—|to|or)\s*)?(\d+(?:\.\d+)?(?:\s*[¼½¾])?|[¼½¾])\s*-?\s*(hours?|hrs?|minutes?|mins?)\b/gi;
/** A step gets a timer only when it names one time. The shorter end of a range is used, so nothing burns while waiting. */
export function timerIn(body: string): number | null {
  const hits = [...body.matchAll(TIME)]; if (hits.length !== 1 || /\b(?:up to|per|each side|every)\b/i.test(body.slice(Math.max(0, hits[0].index - 12), hits[0].index + hits[0][0].length + 12))) return null;
  const f = parse((hits[0][1] ?? hits[0][2]).trim()), sec = f ? Math.round((Number(f.n) / Number(f.d)) * (/^h/i.test(hits[0][3]) ? 3600 : 60)) : 0; return sec >= 30 && sec <= 86400 ? sec : null;
}
/** Long paragraphs become steps short enough to read while cooking. Sentences are never cut in half. */
export function split(text: string, max = 340): string[] {
  if (text.length <= max) return [text]; const out: string[] = []; let cur = '';
  for (const s of text.split(/(?<=[.!?])\s+(?=[\p{Lu}\d"“(])/u)) { if (cur && (cur + ' ' + s).length > max * .75) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s; } if (cur) out.push(cur); return out;
}
const step = (section: string, body: string): RecipeStep => ({ section: section.slice(0, 80), body: body.slice(0, 3000), timer_seconds: timerIn(body), timer_label: '', uses: [], image_path: null });

// ───────── The shape both sources end up in ─────────
const cuisineOf = (country: string, c: Kitchen): string | null => { const k = country.toLowerCase(); if (!k) return null; return c?.cuisines.find((x) => x.country.toLowerCase() === k)?.slug ?? ({ 'united kingdom': 'european', france: 'european', england: 'european', ethiopia: 'ethiopian', eritrea: 'ethiopian', nigeria: 'west-african', ghana: 'west-african', lebanon: 'levantine', syria: 'levantine', palestine: 'levantine', jordan: 'levantine', tunisia: 'levantine' } as Record<string, string>)[k] ?? null; };
const base = (id: string, web: WebInfo, when: string): Recipe => ({ id, slug: null, owner_id: null, title: '', description: '', image_path: null, art: null, cuisine_slug: null, meal_types: [], diets: [], servings: '4', prep_min: 0, cook_min: 0, rest_min: 0, difficulty: 0, provenance: 'web', author: null, published_at: null, gallery: [], categories: [], tags: [], equipment: [], techniques: [], visibility: 'public', attribution: '', variation_of: null, variation_note: '', archived: false, version: 1, created_at: when, updated_at: when, ingredients: [], steps: [], videos: [], web });
const enough = (r: Recipe) => r.title && r.ingredients.length >= 2 && r.steps.length >= 1 && r.ingredients.length <= 100 && r.steps.length <= 100;
const link = (u: unknown): string | null => { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
export const youtubeId = (u: unknown): string | null => String(u ?? '').match(/^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})(?![\w-])/)?.[1] ?? null;

// ───────── TheMealDB ─────────
const COURSE: Record<string, string[]> = { Breakfast: ['breakfast'], Dessert: ['snack'], Beef: ['dinner'], Chicken: ['dinner'], Goat: ['dinner'], Lamb: ['dinner'], Pork: ['dinner'], Pasta: ['dinner'], Seafood: ['dinner'] };
export function fromMealDb(m: Record<string, string | null>, l: Lookup, c: Kitchen, when: string): Recipe | null {
  const id = String(m.idMeal ?? ''); if (!/^\d+$/.test(id)) return null; const place = (m.strCountry ?? '').trim(), kind = (m.strCategory ?? '').trim(), title = flat(m.strMeal ?? '').slice(0, 140);
  const r = base(`mealdb-${id}`, { source: 'mealdb', url: `https://www.themealdb.com/meal/${id}`, original: link(m.strSource), place, guessed: true }, when); r.title = title;
  for (let i = 1; i <= 20; i++) { const name = flat(m[`strIngredient${i}`] ?? ''); if (!name) continue; const a = amount((m[`strMeasure${i}`] ?? '').replace(/\/\s*[\d.]+\s*(?:oz|lb|fl)\b.*$/i, '')), note = a.rest.replace(/^(?:of|x)\s+/i, '').replace(/^[([](.*)[)\]]$/, '$1').trim(); r.ingredients.push({ section: '', ingredient_slug: known(name, l), name: cap(name).slice(0, 120), qty: a.qty, unit: a.unit, note: (note && note[0].toLowerCase() + note.slice(1)).slice(0, 200), optional: /optional/i.test(note) }); }
  let lines = (m.strInstructions ?? '').split(/\r?\n/).map((x) => flat(x.replace(/[▢•●☐]/g, ' '))).filter(Boolean); const from = lines.findIndex((x) => /^(?:instructions|method|directions)\s*:?$/i.test(x)); if (from >= 0) lines = lines.slice(from + 1);
  const notes = lines.findIndex((x, i) => i > 1 && /^(?:notes?|tips?|nutrition(?:al)?(?: information)?)\s*:?$/i.test(x)); if (notes > 0) lines = lines.slice(0, notes);
  let section = ''; for (const [i, raw] of lines.entries()) {
    const x = raw.replace(/^(?:step\s*)?\d{1,2}\s*[.):–-]\s*(?!\d)/i, '').replace(/^step\s*\d+\s*/i, '').replace(/^[-–*]\s+/, '').trim(); if (!/\p{L}{2}/u.test(x) || /^(?:serves|makes|servings)\b.{0,12}$/i.test(x)) continue;
    if (i < lines.length - 1 && /^\p{Lu}[\p{L}-]*(?: [\p{L}-]+)?$/u.test(x)) { section = x; continue; }                                                                   // "Glaze" on a line of its own
    if (x.length < 60 && (/:$/.test(x) || (x === x.toUpperCase() && x.length > 3 && !/[.!]$/.test(x)))) { section = cap(x.replace(/:$/, '').toLowerCase()); continue; }
    for (const s of split(x)) { r.steps.push(step(section, s)); section = ''; }
  }
  const yt = youtubeId(m.strYoutube); if (yt) r.videos = [{ provider: 'youtube', external_id: yt, url: `https://www.youtube.com/watch?v=${yt}`, title: `How to make ${title}`.slice(0, 200), channel: '', embeddable: true }];
  if (isWebPhoto(m.strMealThumb)) r.image_path = `${m.strMealThumb}/medium`;
  r.categories = kind && kind !== 'Miscellaneous' ? [kind] : []; r.meal_types = COURSE[kind] ?? []; r.diets = kind === 'Vegan' ? ['vegan', 'vegetarian'] : kind === 'Vegetarian' ? ['vegetarian'] : []; r.tags = (m.strTags ?? '').split(',').map((t) => t.trim().toLowerCase()).filter((t) => t && t.length <= 30).slice(0, 10);
  r.cuisine_slug = cuisineOf(place, c); const what = ({ Miscellaneous: 'dish', Side: 'side dish', Starter: 'starter', Dessert: 'dessert', Breakfast: 'breakfast' } as Record<string, string>)[kind] ?? `${kind.toLowerCase()} dish`; r.description = place ? `A ${what} from ${/^(?:United|Netherlands|Philippines|Bahamas|Cayman)/.test(place) ? 'the ' : ''}${place}.` : `A ${what}.`;
  return enough(r) ? r : null;
}

// ───────── Wikibooks ─────────
/** Finds the {{template}} that starts at i, however deeply others are nested inside it. */
function braces(s: string, i: number): string { let d = 0; for (let k = i; k < s.length - 1; k++) { if (s[k] === '{' && s[k + 1] === '{') { d++; k++; } else if (s[k] === '}' && s[k + 1] === '}') { d--; k++; if (!d) return s.slice(i, k + 1); } } return s.slice(i); }
function params(t: string): string[] { const out: string[] = []; let d = 0, cur = ''; const s = t.slice(2, -2); for (let i = 0; i < s.length; i++) { const two = s.slice(i, i + 2); if (two === '{{' || two === '[[') { d++; cur += two; i++; } else if (two === '}}' || two === ']]') { d--; cur += two; i++; } else if (s[i] === '|' && !d) { out.push(cur); cur = ''; } else cur += s[i]; } out.push(cur); return out.map((x) => x.trim()); }
function template(t: string): string {
  const [head, ...p] = params(t), name = head.toLowerCase().replace(/_/g, ' '), at = p.filter((x) => !/^\w+\s*=/.test(x));
  if (name === 'convert' || name === 'cvt') return at.length > 2 && /^(?:-|–|to|or)$/.test(at[1]) ? `${at[0]}–${at[2]} ${deg(at[3] ?? '')}` : `${at[0] ?? ''} ${deg(at[1] ?? '')}`; if (name === 'frac' || name === 'fraction' || name === 'sfrac') return at.length === 3 ? `${at[0]} ${at[1]}/${at[2]}` : at.length === 2 ? `${at[0]}/${at[1]}` : `1/${at[0] ?? 1}`;
  if (name === 'lang' || name === 'transl' || name === 'transliteration') return at.at(-1) ?? ''; if (/^lang-/.test(name) || ['nowrap', 'w', 'smallcaps', 'nobold', 'abbr', 'tooltip'].includes(name)) return at[0] ?? ''; if (name === 'temp' || name === 'temperature') return `${at[0] ?? ''} ${deg(at[1] ?? 'C')}`; return '';
}
const deg = (u: string) => (/^[CF]$/i.test(u) ? `°${u.toUpperCase()}` : u);
/** Wiki markup to plain text. The result is only ever shown as text, never as HTML. */
export function plain(s: string): string {
  let t = s; for (let n = 0, i = t.lastIndexOf('{{'); i >= 0 && n < 400; n++, i = t.lastIndexOf('{{')) { const b = braces(t, i); t = t.slice(0, i) + template(b.endsWith('}}') ? b : b + '}}') + t.slice(i + b.length); }
  t = t.replace(/\[\[(?:File|Image|Category)\s*:(?:[^[\]]|\[\[[^\]]*\]\])*\]\]/gi, '').replace(/\[\[\s*https?:\S+\s+([^\]]*)\]\]/g, '$1').replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[:?(?:(?:cookbook|w|wikipedia|wiktionary|b)\s*:)?\s*([^\]]*)\]\]/gi, '$1').replace(/\[https?:\S+\s+([^\]]*)\]/g, '$1').replace(/\[https?:\S+\]/g, '').replace(/'{2,}/g, '').replace(/<br\s*\/?>/gi, ' ').replace(/<sup>(\d+)<\/sup>\s*\/?\s*<sub>(\d+)<\/sub>/gi, '$1/$2').replace(/<[^>]*>/g, '').replace(/__[A-Z]+__/g, '');
  return flat(t.replace(/&(?:frac(\d)(\d));/g, ' $1/$2').replace(/&deg;/g, '°').replace(/&(?:ndash|mdash);/g, '–').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&[a-z]+;/g, ' ')).replace(/\s+([,.;:)])/g, '$1').replace(/\(\s*[,;]?\s*\)/g, '').trim();
}
/** "1 hour 20 minutes" or "30–40 min" to minutes. Ranges use the longer end, to plan with. */
export function minutesIn(s: string): number { let n = 0; for (const m of s.matchAll(TIME)) { const f = parse(m[2].trim()); if (f) n += (Number(f.n) / Number(f.d)) * (/^h/i.test(m[3]) ? 60 : 1); } return Math.min(10080, Math.round(n)); }
export interface WikiPage { pageid: number; title: string; text: string; categories?: string[] }
const infobox = (text: string): Record<string, string> => { const i = text.search(/\{\{\s*recipe\s*_?summary/i); if (i < 0) return {}; return Object.fromEntries(params(braces(text, i)).slice(1).map((p) => { const k = p.indexOf('='); return [p.slice(0, k).trim().toLowerCase(), p.slice(k + 1).trim()]; })); };
export const wikiPhoto = (text: string): string | null => { const m = (infobox(text).image ?? '').match(/(?:\[\[)?\s*(?:File|Image)\s*:\s*([^|\]\n]+)/i) ?? text.match(/\[\[\s*(?:File|Image)\s*:\s*([^|\]\n]+\.(?:jpe?g|png|webp))/i); if (!m) return null; const f = decodeURIComponent(m[1].replace(/%(?![0-9a-f]{2})/gi, '%25')).replace(/_/g, ' ').replace(/\s+/g, ' ').trim(); return /\.(?:jpe?g|png|webp|gif|tiff?)$/i.test(f) ? 'File:' + f[0].toUpperCase() + f.slice(1) : null; };
export function fromWiki(p: WikiPage, l: Lookup, c: Kitchen, when: string): Recipe | null {
  const box = infobox(p.text), r = base(`wikibooks-${p.pageid}`, { source: 'wikibooks', url: `https://en.wikibooks.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_')).replace(/%3A/g, ':')}`, original: null, place: '', guessed: true }, when); r.title = p.title.replace(/^Cookbook:/, '').slice(0, 140);
  const cats = [...p.text.matchAll(/\[\[\s*Category\s*:\s*([^\]|]+)/gi)].map((m) => m[1].trim().toLowerCase());
  const body = p.text.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/gi, '').replace(/<ref[\s\S]*?<\/ref>/gi, '').replace(/<gallery[\s\S]*?<\/gallery>/gi, '').replace(/<(?:noinclude|math)[\s\S]*?<\/(?:noinclude|math)>/gi, '');
  let section = '', mode: 'intro' | 'in' | 'do' | 'kit' | 'skip' = 'intro', tables = 0; const intro: string[] = [], put = (raw: string) => { const x = plain(raw); if (/\p{L}{3}/u.test(x)) for (const s of split(x)) { r.steps.push(step(section, s)); section = ''; } };
  const box0 = body.search(/\{\{\s*recipe\s*_?summary/i), rest = box0 < 0 ? body : body.slice(0, box0) + '\n' + body.slice(box0 + braces(body, box0).length);
  let row: string[] = []; const flush = () => { if (mode === 'in' && row.length > 1) tableRow(row, section, r, l); row = []; };
  for (const raw of rest.split('\n')) {
    const line = raw.trim(), h = line.match(/^(={2,5})\s*(.*?)\s*\1$/);
    if (h) { const t = plain(h[2]).replace(/:$/, ''); if (h[1].length === 2) { section = ''; const did = r.steps.length > 0; mode = /ingredient/i.test(t) ? (r.ingredients.length && /altern|variation/i.test(t) ? 'skip' : 'in') : /procedure|preparation|method|direction|instruction|cooking|steps|making|assembl/i.test(t) && !(did && /detail|altern|variation/i.test(t)) ? 'do' : /equipment|utensil|tools/i.test(t) ? 'kit' : 'skip'; } else if (mode === 'skip' && !r.ingredients.length && /ingredient/i.test(t)) mode = 'in'; else if (mode === 'in' && /procedure|method|direction|instruction/i.test(t)) { mode = 'do'; section = ''; } else section = /^(?:procedure|method|ingredients)$/i.test(t) ? '' : t.slice(0, 80); continue; }
    if (/^\{\|/.test(line)) { tables++; row = []; continue; } if (tables) { if (/^\|\}/.test(line)) { flush(); tables--; } else if (/^\|-/.test(line)) flush(); else if (/^\|/.test(line)) row.push(...line.slice(1).split('||').map((x) => plain(x.replace(/^[^|[{]*\|(?!\|)/, '')))); continue; }
    if (!line || mode === 'skip') continue; const li = line.match(/^([*#:;]+)\s*(.*)$/);
    if (mode === 'intro') { const x = plain(line.replace(/\{\{\s*recipe\s*(?:\|[^}]*)?\}\}/gi, '')); if (!li && x.length > 40 && !/^\|/.test(x) && !/\|\s*Cuisine of/i.test(line)) intro.push(x); else if (li && /#|\*/.test(li[1]) && !r.ingredients.length && x.length > 3) continue; }
    else if (mode === 'in') { if (li && /[*#]/.test(li[1])) { const x = plain(li[2]); if (/:$/.test(x) && x.length < 60 && !/^\d/.test(x)) section = x.slice(0, -1).slice(0, 80); else { const i = ingredientLine(x, section, l); if (i) r.ingredients.push(i); } } else if (/^'''.*'''\s*:?$|^;/.test(line)) section = plain(line.replace(/^;/, '')).replace(/:$/, '').slice(0, 80); }
    else if (mode === 'kit') { if (li) { const x = plain(li[2]); if (x) r.equipment.push(x.slice(0, 80)); } }
    else if (li && /^(?:[*#][*#:]+)/.test(li[1]) && r.steps.length) { const last = r.steps.at(-1)!, x = plain(li[2]); if (x) Object.assign(last, step(last.section, last.body + (/[.!?:]$/.test(last.body) ? ' ' : '. ') + x)); }
    else if (/^'''[^']+'''\s*:?$/.test(line) || (li?.[1] === ';')) section = plain(line.replace(/^;/, '')).replace(/:$/, '').slice(0, 80); else put(li ? li[2] : line);
  }
  const time = (box.time ?? '').split(/<br\s*\/?>|\n|;|,(?=\s*[A-Za-z]+\s*:)/i).map(plain), named = time.filter((x) => /[a-z]\s*:/i.test(x)); if (named.length) for (const x of named) { const n = minutesIn(x); if (/^\W*prep/i.test(x)) r.prep_min += n; else if (/rest|chill|marinat|ferment|ris|soak|cool|stand|refriger|proof|freez/i.test(x.split(':')[0])) r.rest_min += n; else if (!/total/i.test(x)) r.cook_min += n; } else { r.cook_min = minutesIn(time.join(' ')); r.web!.totalOnly = r.cook_min > 0; }
  const sv = flat(plain(box.servings ?? '')).match(new RegExp(NUM)), n = sv && parse(sv[0]); if (n && n.n > 0n && n.n / n.d <= 200n && !/cup|ml|litre|liter|quart|loa|cake/i.test(box.servings)) { r.servings = toDecimal(n, 2); r.web!.guessed = false; }
  const d = parseInt(box.difficulty ?? '', 10); r.difficulty = d >= 1 ? (d <= 2 ? 1 : d === 3 ? 2 : 3) : 0;
  const text = intro.join(' '), stop = text.length > 420 ? text.slice(0, 420).lastIndexOf('. ') : -1; r.description = (text.length > 420 ? (stop > 80 ? text.slice(0, stop + 1) : text.slice(0, 400).replace(/\s\S*$/, '') + '…') : text);
  const cuisine = p.text.match(/Cuisine of (?:the )?([A-Z][A-Za-zé' -]+?)(?=[|\]])/)?.[1]?.trim() ?? ''; r.web!.place = cuisine; r.cuisine_slug = cuisineOf(cuisine, c) ?? c?.cuisines.find((x) => cats.some((k) => k === `${x.slug.replace(/-/g, ' ')} recipes`))?.slug ?? null;
  const has = (x: RegExp) => cats.some((k) => x.test(k)); r.diets = [(has(/^vegetarian recipes/) || has(/^vegan recipes/)) && 'vegetarian', has(/^vegan recipes/) && 'vegan', has(/^gluten-free recipes/) && 'gluten-free'].filter(Boolean) as string[];
  const kind = plain(box.category ?? '').replace(/\s*recipes?$/i, '').slice(0, 40); r.categories = kind ? [cap(kind)] : []; if (/breakfast/i.test(kind) || has(/breakfast/)) r.meal_types = ['breakfast']; else if (/dessert|cake|cookie|snack|candy|sweet|ice cream|pudding/i.test(kind)) r.meal_types = ['snack']; else if (/chicken|beef|pork|lamb|meat|fish|seafood|pasta|rice|stew|curry|main|casserole|soup/i.test(kind)) r.meal_types = ['dinner'];
  r.equipment = [...new Set(r.equipment)].slice(0, 20); return enough(r) ? r : null;
}
/** Baking recipes often list ingredients in a table: name first, then count, volume and weight. Grams are the most reliable, so they are preferred. */
function tableRow(cells: string[], section: string, r: Recipe, l: Lookup) {
  const [name, ...cols] = cells; if (!/\p{L}{2}/u.test(name) || /^(?:total|ingredient|formula)/i.test(name) || !cols.length) return; const read = cols.map((x) => amount(x)).filter((a) => a.qty), best = read.find((a) => ['g', 'kg', 'ml'].includes(a.unit)) ?? read.find((a) => a.unit) ?? read[0], i = ingredientLine(name, section, l); if (i) r.ingredients.push(best && !/%/.test(best.rest) ? { ...i, qty: best.qty, unit: best.unit } : i);
}
