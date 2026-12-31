import { type AnchorHTMLAttributes, useEffect, useMemo, useSyncExternalStore } from 'react';
const subs = new Set<() => void>(); const notify = () => subs.forEach((f) => f());
const positions = new Map<string, number>(); let current = typeof location === 'undefined' ? '/' : location.pathname + location.search;
let guard: (() => boolean) | null = null;
/** Lets a screen with unsaved work ask before it is left. */
export const useLeaveGuard = (f: (() => boolean) | null) => useEffect(() => { guard = f; return () => { guard = null; }; }, [f]);
export function go(to: string, replace = false) {
  if (guard && !guard()) return; guard = null; positions.set(current, scrollY); history[replace ? 'replaceState' : 'pushState']({ inApp: true }, '', to); current = location.pathname + location.search; notify(); scrollTo(0, 0);
}
export const goBack = (fallback = '/') => (history.state?.inApp ? history.back() : go(fallback, true));
if (typeof window !== 'undefined') { history.scrollRestoration = 'manual'; addEventListener('popstate', () => { positions.set(current, scrollY); current = location.pathname + location.search; notify(); const y = positions.get(current) ?? 0; requestAnimationFrame(() => requestAnimationFrame(() => scrollTo(0, y))); }); }
export const usePath = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => current);
export function useQuery() { const p = usePath(); return useMemo(() => new URLSearchParams(p.split('?')[1] ?? ''), [p]); }
export function match(pattern: string, path: string): Record<string, string> | null { const a = pattern.split('/'), b = path.split('?')[0].replace(/\/$/, '').split('/'); if (pattern === '/') return b.length <= 1 ? {} : null; if (a.length !== b.length) return null; const out: Record<string, string> = {}; for (let i = 0; i < a.length; i++) if (a[i][0] === ':') out[a[i].slice(1)] = decodeURIComponent(b[i]); else if (a[i] !== b[i]) return null; return out; }
export function Link({ to, onClick, ...p }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...p} href={to} onClick={(e) => { onClick?.(e); if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to); }} />; }
