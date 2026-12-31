import { memo, useEffect, useMemo, useState } from 'react';
import { LuWifiOff } from 'react-icons/lu';
import { download } from '../lib/api';
import type { Match } from '../lib/kitchen';
import { totalMin } from '../lib/kitchen';
import { artFor, plateSvg, safeArt } from '../lib/plate';
import { getMedia, putMedia, useLookup, useTopic } from '../lib/store';
import type { Recipe, RecipeCard } from '../lib/types';
import { isWeb, isWebPhoto } from '../lib/webid';
import { picture } from '../lib/web-sync';
import { cx, minutes } from './kit';
import { Link } from './router';

/** A stored photo, from this device when possible. Returns null while missing, so callers can fall back to the drawing. */
export function useMedia(path: string | null | undefined): string | null {
  const v = useTopic('media'), [url, set] = useState<string | null>(null);
  useEffect(() => { let live = true, u = ''; set(null); if (!path) return; (async () => { if (path.startsWith('https:')) { const b = isWebPhoto(path) ? await picture(path).catch(() => null) : null; if (!live) return; if (b) { u = URL.createObjectURL(b); set(u); } else set(''); return; } let m = (await getMedia(path))?.blob; if (!m) { try { m = await download(path); void putMedia(path, m, true).catch(() => {}); } catch { return; } } if (live) { u = URL.createObjectURL(m); set(u); } })(); return () => { live = false; if (u) URL.revokeObjectURL(u); }; }, [path]);   // eslint-disable-line
  void v; return url;
}
type Drawable = Pick<RecipeCard, 'id' | 'title' | 'slug' | 'image_path' | 'art'> & { ingredients?: Recipe['ingredients'] };
const Drawn = memo(function Drawn({ r, bare }: { r: Drawable; bare?: boolean }) { const l = useLookup(), key = (r.ingredients ?? []).map((i) => i.ingredient_slug).join(); const html = useMemo(() => plateSvg((r.art && safeArt(r.art)) || artFor({ title: r.title, ingredients: r.ingredients ?? [] }, l), r.id, { bare, id: 'x' + r.id.replace(/\W/g, '').slice(0, 6) + (bare ? 'b' : '') }), [r.id, r.title, key, bare, l]); return <div className="art size-full [&>svg]:size-full" aria-hidden dangerouslySetInnerHTML={{ __html: html }} />; }, (a, b) => a.r.id === b.r.id && a.r.title === b.r.title && a.r.ingredients === b.r.ingredients && a.bare === b.bare);
/** The cook's photo if there is one, otherwise Savour's drawing. `cut` shows only the plate. */
export function Dish({ r, className, cut, large, eager }: { r: Drawable; className?: string; cut?: boolean; large?: boolean; eager?: boolean }) {
  const web = isWeb(r.id) && !!r.image_path, photo = useMedia(cut && !web ? null : r.image_path), curated = r.slug && !r.image_path, load = eager ? 'eager' as const : 'lazy' as const;
  return <div className={cx('overflow-hidden', !cut && 'bg-cream', className)}>{photo ? <img src={photo} alt={`Photo of ${r.title}`} className={cx('size-full object-cover', cut && 'rounded-full')} /> : web && photo === null ? <div className={cx('size-full bg-mist', cut && 'rounded-full')} /> : curated ? (cut ? <img src={`/plates/${r.slug}-cut.webp`} alt="" className="size-full" width={640} height={640} loading={load} /> : <img src={`/plates/${r.slug}${large ? '' : '-s'}.webp`} srcSet={`/plates/${r.slug}-s.webp 420w, /plates/${r.slug}.webp 900w`} sizes={large ? '(min-width: 860px) 460px, 100vw' : '(min-width: 860px) 230px, 46vw'} alt="" className="size-full object-cover" width={420} height={420} loading={load} />) : <Drawn r={r} bare={cut} />}</div>;
}
/** Savour's indicator: one segment of the plate's rim for each thing counted. */
export function Rim({ total, filled, partial = 0, className, dark, children, label, w = 2.4 }: { total: number; filled: number; partial?: number; className?: string; dark?: boolean; children?: React.ReactNode; label?: string; w?: number }) {
  const n = Math.max(1, total), gap = n === 1 ? 0 : Math.min(5, 90 / n), arc = 360 / n - gap, R = 48.4, at = (d: number) => { const a = ((d - 90) * Math.PI) / 180; return `${(50 + R * Math.cos(a)).toFixed(2)} ${(50 + R * Math.sin(a)).toFixed(2)}`; };
  return <div className={cx('relative aspect-square', className)} role={label ? 'img' : undefined} aria-label={label}><div className="absolute inset-[4%]">{children}</div><svg viewBox="0 0 100 100" className="absolute inset-0 size-full overflow-visible" aria-hidden>{n === 1 ? <circle cx="50" cy="50" r={R} fill="none" strokeWidth={w} stroke={filled ? 'var(--color-maize)' : dark ? 'rgb(255 255 255 / .22)' : 'var(--color-sand)'} /> : Array.from({ length: n }, (_, i) => { const s = i * (arc + gap) + gap / 2; return <path key={i} className="seg" d={`M${at(s)}A${R} ${R} 0 ${arc > 180 ? 1 : 0} 1 ${at(s + arc)}`} fill="none" strokeLinecap="round" strokeWidth={w} stroke={i < filled ? 'var(--color-maize)' : i < filled + partial ? 'var(--color-sage)' : dark ? 'rgb(255 255 255 / .22)' : 'var(--color-sand)'} />; })}</svg></div>;
}
export const timeText = (r: { prep_min: number; cook_min: number; rest_min: number }) => { const t = totalMin(r); return t ? minutes(t) : 'No time given'; };
export const missingText = (m: Match) => m.level === 'ready' ? 'You have everything' : m.level === 'check' ? 'Check your amounts' : m.missing.length <= 2 ? `Needs ${m.missing.map((x) => x.item.name.toLowerCase()).join(' and ')}` : `Needs ${m.missing.length} things`;
export function Card({ r, m, className, note }: { r: RecipeCard & { ingredients?: Recipe['ingredients'] }; m?: Match; className?: string; note?: string }) {
  return <Link to={`/recipe/${r.id}`} className={cx('lift group block', className)}><Dish r={r} className="aspect-square rounded-md" /><h3 className="mt-3 text-[1.12rem] leading-snug group-hover:underline group-hover:decoration-maize group-hover:decoration-2 group-hover:underline-offset-4">{r.title}</h3><p className="mt-1 text-sm text-stone">{note && isWeb(r.id) && !totalMin(r) ? note : timeText(r)}{note ? (isWeb(r.id) && !totalMin(r) ? '' : `, ${note}`) : r.author ? ` by ${r.author.display_name}` : ''}</p>{m && <p className={cx('mt-0.5 text-sm font-medium', m.missing.length ? 'text-stone' : 'text-leaf')}>{missingText(m)}</p>}{!!r.rating_count && <p className="mt-0.5 text-sm text-stone">{(r.rating_sum! / r.rating_count).toFixed(1)} out of 5 from {r.rating_count}</p>}</Link>;
}
export const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">{children}</div>;
export const OfflineNote = ({ children }: { children: React.ReactNode }) => <p className="mb-6 flex items-center gap-3 rounded-md bg-mist px-4 py-3 text-sm"><LuWifiOff className="flex-none" />{children}</p>;
export function Avatar({ path, name, size = 44 }: { path?: string | null; name: string; size?: number }) { const u = useMedia(path); return u ? <img src={u} alt="" className="flex-none rounded-full object-cover" style={{ width: size, height: size }} /> : <span aria-hidden className="serif grid flex-none place-items-center rounded-full bg-leaf text-ivory" style={{ width: size, height: size, fontSize: size * .45 }}>{name.trim()[0]?.toLocaleUpperCase() ?? 'S'}</span>; }
