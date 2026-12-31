// The few facts about web recipes that the whole app needs at start-up. The parsers live in web.ts and load later.
import type { Recipe } from './types';
export type SourceId = 'mealdb' | 'wikibooks';
export const SITES: Record<SourceId, string> = { mealdb: 'TheMealDB', wikibooks: 'Wikibooks Cookbook' };
export const isWeb = (id: string | null | undefined): boolean => /^(mealdb|wikibooks)-\d+$/.test(id ?? '');
/** Only these hosts are ever asked for a photo, whatever a recipe says. The security policy in public/_headers lists the same ones. */
export const isWebPhoto = (path: string | null | undefined): path is string => { try { const u = new URL(path ?? ''); return u.protocol === 'https:' && ['www.themealdb.com', 'upload.wikimedia.org', 'thumb.wikimedia.org'].includes(u.hostname); } catch { return false; } };
/** The credit that travels with a copy or an exported file. */
export const creditOf = (r: Recipe): string => (r.web ? `From ${SITES[r.web.source]}${r.web.source === 'wikibooks' ? ' contributors, CC BY-SA 4.0' : ''}, ${r.web.url}${r.web.original ? `, originally ${r.web.original}` : ''}`.slice(0, 380) : r.attribution);
