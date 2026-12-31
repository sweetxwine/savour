// Exact quantities. Everything is a BigInt fraction, so 1/3 cup scaled by 3 is exactly 1 cup and 0.1 + 0.2 is 0.3.
// Rounding happens only when a number is shown to someone.
import type { Ingredient } from './types';

export interface Frac { n: bigint; d: bigint }
const gcd = (a: bigint, b: bigint): bigint => { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a || 1n; };
export const frac = (n: bigint, d = 1n): Frac => { if (d === 0n) throw new Error('Division by zero'); if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; };
export const add = (a: Frac, b: Frac) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Frac, b: Frac) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Frac, b: Frac) => frac(a.n * b.n, a.d * b.d);
export const div = (a: Frac, b: Frac) => frac(a.n * b.d, a.d * b.n);
export const cmp = (a: Frac, b: Frac) => { const x = a.n * b.d - b.n * a.d; return x < 0n ? -1 : x > 0n ? 1 : 0; };
export const toNumber = (f: Frac) => Number(f.n) / Number(f.d);

const GLYPHS: Record<string, string> = { '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
/** Reads "1.5", "1,5", "3/4", "1 1/2" and "1½". Returns null for anything else, and for zero denominators. */
export function parse(input: string | number | null | undefined): Frac | null {
  if (input === null || input === undefined) return null;
  const s = String(input).replace(/[¼½¾⅓⅔⅛⅜⅝⅞]/g, (g) => ' ' + GLYPHS[g]).replace(',', '.').trim();
  const m = s.match(/^(?:(\d{1,9})\s+)?(\d{1,9})\s*\/\s*(\d{1,9})$/);
  if (m) return m[3] !== '0' && !/^0+$/.test(m[3]) ? add(frac(BigInt(m[1] ?? 0)), frac(BigInt(m[2]), BigInt(m[3]))) : null;
  const e = s.match(/^(\d{0,9})(?:\.(\d{1,18}))?$/);
  if (!e || (!e[1] && !e[2])) return null;
  const dec = e[2] ?? ''; return frac(BigInt((e[1] || '0') + dec), 10n ** BigInt(dec.length));
}
/** Decimal text for storage: up to `places` digits, rounded half up, no trailing zeros. */
export function toDecimal(f: Frac, places = 6): string {
  const p = 10n ** BigInt(places), neg = f.n < 0n, n = neg ? -f.n : f.n, r = (n * p * 2n + f.d) / (f.d * 2n);
  const whole = r / p, rest = (r % p).toString().padStart(places, '0').replace(/0+$/, '');
  return (neg && r ? '-' : '') + whole + (rest ? '.' + rest : '');
}

type Dim = 'mass' | 'volume' | 'count';
interface Unit { dim: Dim; size: Frac; label: string; plural?: string }
const D = (s: string) => parse(s)!;
/** Mass sizes are in grams and volumes in millilitres. Cups are metric (250 ml), spoons are 5 and 15 ml. */
export const UNITS: Record<string, Unit> = {
  g: { dim: 'mass', size: D('1'), label: 'g' }, kg: { dim: 'mass', size: D('1000'), label: 'kg' },
  oz: { dim: 'mass', size: D('28.349523125'), label: 'oz' }, lb: { dim: 'mass', size: D('453.59237'), label: 'lb' },
  ml: { dim: 'volume', size: D('1'), label: 'ml' }, l: { dim: 'volume', size: D('1000'), label: 'l' },
  tsp: { dim: 'volume', size: D('5'), label: 'tsp' }, tbsp: { dim: 'volume', size: D('15'), label: 'tbsp' },
  cup: { dim: 'volume', size: D('250'), label: 'cup', plural: 'cups' }, 'fl oz': { dim: 'volume', size: D('29.5735295625'), label: 'fl oz' },
  '': { dim: 'count', size: D('1'), label: '' }, clove: { dim: 'count', size: D('1'), label: 'clove', plural: 'cloves' },
  bunch: { dim: 'count', size: D('1'), label: 'bunch', plural: 'bunches' }, can: { dim: 'count', size: D('1'), label: 'can', plural: 'cans' },
  slice: { dim: 'count', size: D('1'), label: 'slice', plural: 'slices' }, pinch: { dim: 'count', size: D('1'), label: 'pinch', plural: 'pinches' },
};
export const UNIT_OPTIONS = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', '', 'clove', 'bunch', 'can', 'slice', 'pinch', 'oz', 'lb', 'fl oz'];
type Facts = Pick<Ingredient, 'density_g_ml' | 'piece_g'> | null | undefined;

/** Converts between units, or returns null when there is no honest way to. Weight and volume convert only with a known density for that ingredient. */
export function convert(q: Frac, from: string, to: string, facts?: Facts): Frac | null {
  if (from === to) return q;
  const a = UNITS[from], b = UNITS[to]; if (!a || !b) return null;
  if (a.dim === 'count' && b.dim === 'count') return null;                 // cloves are not bunches
  if (a.dim === b.dim) return div(mul(q, a.size), b.size);
  const grams = (x: Frac, u: Unit, name: string): Frac | null => u.dim === 'mass' ? mul(x, u.size)
    : u.dim === 'volume' ? (facts?.density_g_ml ? mul(mul(x, u.size), D(String(facts.density_g_ml))) : null)
    : (name === '' && facts?.piece_g ? mul(x, D(String(facts.piece_g))) : null);
  const g = grams(q, a, from); if (!g) return null;
  const one = grams(D('1'), b, to); return one ? div(g, one) : null;
}
/** Does this conversion lean on an approximate density or typical weight? */
export const isApprox = (from: string, to: string) => from !== to && UNITS[from]?.dim !== UNITS[to]?.dim;

export function scale(qty: string | null, from: string | number, to: string | number): Frac | null {
  const q = parse(qty), a = parse(from), b = parse(to); if (!q || !a || !b || a.n === 0n) return q; return div(mul(q, b), a);
}

const KITCHEN: [Frac, string][] = [[D('0.125'), '⅛'], [D('0.25'), '¼'], [D('1/3'), '⅓'], [D('0.5'), '½'], [D('2/3'), '⅔'], [D('0.75'), '¾']];
/** Whole numbers and kitchen fractions for spoons, cups and counts. */
function kitchen(f: Frac): string {
  const whole = f.n / f.d, rest = toNumber(frac(f.n % f.d, f.d));
  let best = 0, glyph = ''; for (const [v, g] of KITCHEN) if (Math.abs(toNumber(v) - rest) < Math.abs(best - rest)) { best = toNumber(v); glyph = g; }
  if (Math.abs(1 - rest) < Math.abs(best - rest)) return String(whole + 1n);
  if (!glyph && whole === 0n) return rest > 0 ? '⅛' : '0';
  return (whole ? String(whole) : '') + glyph;
}
export interface Shown { amount: string; unit: string }
/** Picks a sensible unit and precision: 1500 g becomes 1.5 kg, 6 tsp becomes 2 tbsp, 453 g becomes 455 g. */
export function display(q: Frac | null, unit: string, system: 'metric' | 'imperial' = 'metric'): Shown {
  if (!q) return { amount: '', unit: '' };
  let u = UNITS[unit] ? unit : '', f = q; const def = UNITS[unit];
  if (!def) return { amount: kitchen(q), unit };
  if (def.dim === 'mass') {
    const g = mul(q, def.size), n = toNumber(g);
    if (system === 'imperial') { u = n >= 453 ? 'lb' : 'oz'; f = convert(g, 'g', u)!; return { amount: toDecimal(f, n >= 453 ? 2 : 1), unit: u }; }
    if (n >= 1000) return { amount: toDecimal(div(g, D('1000')), 2), unit: 'kg' };
    if (n < 10) return { amount: toDecimal(g, 1), unit: 'g' };
    if (n < 100 || g.d === 1n) return { amount: toDecimal(g, 0), unit: 'g' };
    return { amount: toDecimal(mul(frac(BigInt(Math.round(n / 5))), D('5')), 0), unit: 'g' };
  }
  if (def.dim === 'volume') {
    const ml = mul(q, def.size), n = toNumber(ml);
    if (['tsp', 'tbsp'].includes(unit)) {
      if (n < 15 && !(unit === 'tbsp' && n >= 7.5)) { u = 'tsp'; f = div(ml, D('5')); } else if (n <= 90) { u = 'tbsp'; f = div(ml, D('15')); } else { u = system === 'imperial' ? 'fl oz' : 'ml'; f = convert(ml, 'ml', u)!; if (u === 'ml') return { amount: toDecimal(f, 0), unit: u }; return { amount: toDecimal(f, 1), unit: u }; }
      return { amount: kitchen(f), unit: u };
    }
    if (unit === 'cup') return { amount: kitchen(q), unit: cmp(q, D('1')) > 0 ? 'cups' : 'cup' };
    if (system === 'imperial') return { amount: toDecimal(convert(ml, 'ml', 'fl oz')!, 1), unit: 'fl oz' };
    if (n >= 1000) return { amount: toDecimal(div(ml, D('1000')), 2), unit: 'l' };
    return { amount: toDecimal(ml.d === 1n || n < 100 ? ml : mul(frac(BigInt(Math.round(n / 5))), D('5')), 0), unit: 'ml' };
  }
  const amount = kitchen(q); return { amount, unit: cmp(q, D('1')) > 0 ? def.plural ?? def.label : def.label };
}
export const show = (q: string | Frac | null, unit: string, system?: 'metric' | 'imperial') => { const s = display(typeof q === 'object' ? q : parse(q), unit, system); return [s.amount, s.unit].filter(Boolean).join(' '); };
