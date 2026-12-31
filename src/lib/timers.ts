// Timers are arithmetic on timestamps. Nothing counts down in the background: a phone can sleep, the tab can be killed,
// and the remaining time is still right the next time anyone looks.
export interface Timer { id: string; label: string; duration: number; startedAt: number | null; banked: number; rung: boolean; recipeId?: string }
export type TimerState = 'idle' | 'running' | 'paused' | 'done';
export const newTimer = (id: string, label: string, seconds: number, recipeId?: string): Timer => ({ id, label, duration: seconds * 1000, startedAt: null, banked: 0, rung: false, recipeId });
export const elapsed = (t: Timer, now: number) => t.banked + (t.startedAt === null ? 0 : Math.max(0, now - t.startedAt));   // a clock set backwards never adds time
export const remaining = (t: Timer, now: number) => Math.max(0, t.duration - elapsed(t, now));
export const stateOf = (t: Timer, now: number): TimerState => remaining(t, now) === 0 ? 'done' : t.startedAt !== null ? 'running' : t.banked > 0 ? 'paused' : 'idle';
export const start = (t: Timer, now: number): Timer => stateOf(t, now) === 'running' || stateOf(t, now) === 'done' ? t : { ...t, startedAt: now };
export const pause = (t: Timer, now: number): Timer => t.startedAt === null ? t : { ...t, banked: elapsed(t, now), startedAt: null };
export const reset = (t: Timer): Timer => ({ ...t, startedAt: null, banked: 0, rung: false });
export const extend = (t: Timer, seconds: number, now: number): Timer => stateOf(t, now) === 'done' ? { ...t, duration: seconds * 1000, banked: 0, startedAt: now, rung: false } : { ...t, duration: t.duration + seconds * 1000 };
export const clock = (ms: number) => { const s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = (n: number) => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };
