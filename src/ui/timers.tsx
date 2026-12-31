import { useEffect, useRef, useState } from 'react';
import { LuPause, LuPlay, LuPlus, LuRotateCcw, LuX } from 'react-icons/lu';
import { prefs, setMeta, state, useMem } from '../lib/store';
import { clock, extend, newTimer, pause, remaining, reset, start, stateOf, type Timer } from '../lib/timers';
import { cx, toast } from './kit';
import { go } from './router';

const save = (t: Timer[]) => void setMeta('timers', t).catch(() => {});
export const useTimers = () => useMem('timers', (m) => m.timers);
export function startTimer(label: string, seconds: number, recipeId?: string) { unlock(); save([...state().timers, start(newTimer(crypto.randomUUID(), label, seconds, recipeId), Date.now())]); if (prefs().timer_notify && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); }
const change = (id: string, f: (t: Timer) => Timer | null) => save(state().timers.flatMap((t) => (t.id === id ? f(t) ?? [] : t)));
export function useNow(active: boolean) { const [now, set] = useState(Date.now()); useEffect(() => { if (!active) return; const tick = () => set(Date.now()); tick(); const i = setInterval(tick, 250); document.addEventListener('visibilitychange', tick); return () => { clearInterval(i); document.removeEventListener('visibilitychange', tick); }; }, [active]); return now; }

let audio: AudioContext | null = null; const unlock = () => { try { audio ??= new AudioContext(); void audio.resume(); } catch { /* no sound on this device */ } };
function chime() { if (!audio) return; const t0 = audio.currentTime; [0, .28, .56, 1.3, 1.58, 1.86].forEach((d, i) => { const o = audio!.createOscillator(), g = audio!.createGain(); o.frequency.value = [659, 784, 988][i % 3]; o.connect(g).connect(audio!.destination); g.gain.setValueAtTime(.0001, t0 + d); g.gain.exponentialRampToValueAtTime(.35, t0 + d + .02); g.gain.exponentialRampToValueAtTime(.0001, t0 + d + .5); o.start(t0 + d); o.stop(t0 + d + .55); }); }
/** Rings each finished timer once, however late the device noticed. */
export function TimerBell() {
  const timers = useTimers();
  useEffect(() => {
    const check = () => { const now = Date.now(), due = state().timers.filter((t) => !t.rung && stateOf(t, now) === 'done'); if (!due.length) return; save(state().timers.map((t) => (due.includes(t) ? { ...t, rung: true } : t))); const p = prefs(); if (p.timer_sound) chime(); navigator.vibrate?.([300, 150, 300]);
      for (const t of due) { toast(`${t.label} is done`, t.recipeId ? { label: 'Open', run: () => go(`/recipe/${t.recipeId}/cook`) } : undefined); if (p.timer_notify && 'Notification' in window && Notification.permission === 'granted') void navigator.serviceWorker?.ready.then((r) => r.showNotification(`${t.label} is done`, { body: 'Your Savour timer has finished.', icon: '/icons/icon-192.png', tag: t.id })); } };
    check(); const next = Math.min(...timers.filter((t) => !t.rung && t.startedAt !== null).map((t) => remaining(t, Date.now()))); const h = Number.isFinite(next) ? setTimeout(check, next + 30) : undefined; document.addEventListener('visibilitychange', check); return () => { clearTimeout(h); document.removeEventListener('visibilitychange', check); };
  }, [timers]); return null;
}
export function TimerChip({ t, dark }: { t: Timer; dark?: boolean }) {
  const s0 = stateOf(t, Date.now()), now = useNow(s0 === 'running'), s = stateOf(t, now), left = remaining(t, now), frac = left / t.duration, r = 21, c = 2 * Math.PI * r;
  return <div className={cx('flex flex-none items-center gap-2 rounded-full py-1.5 pl-1.5 pr-1', s === 'done' ? 'ringing bg-maize-soft text-pine' : dark ? 'bg-white/12' : 'bg-cream')} role="group" aria-label={`${t.label} timer`}>
    <button className="relative grid size-12 place-items-center" aria-label={s === 'running' ? `Pause ${t.label}` : s === 'done' ? `Reset ${t.label}` : `Start ${t.label}`} onClick={() => { unlock(); change(t.id, (x) => s === 'running' ? pause(x, Date.now()) : s === 'done' ? reset(x) : start(x, Date.now())); }}><svg viewBox="0 0 48 48" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="24" cy="24" r={r} fill="none" stroke="currentColor" strokeWidth="3" opacity=".2" /><circle cx="24" cy="24" r={r} fill="none" stroke="var(--color-maize)" strokeWidth="3" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} strokeLinecap="round" /></svg>{s === 'running' ? <LuPause /> : s === 'done' ? <LuRotateCcw /> : <LuPlay />}</button>
    <div className="min-w-16 leading-tight"><span className="block max-w-32 truncate text-sm opacity-80">{t.label}</span><span className="text-lg font-semibold tabular-nums">{s === 'done' ? 'Done' : clock(left)}</span></div>
    <button className="icon-btn !h-11 !w-11 text-sm" aria-label={`Add one minute to ${t.label}`} onClick={() => change(t.id, (x) => extend(x, 60, Date.now()))}><span className="flex items-center"><LuPlus size={13} />1</span></button><button className="icon-btn !h-11 !w-11" aria-label={`Remove ${t.label} timer`} onClick={() => { const old = state().timers; change(t.id, () => null); if (s === 'running') toast('Timer removed', { label: 'Undo', run: () => save(old) }); }}><LuX /></button></div>;
}
export function useWakeLock(on: boolean) { const lock = useRef<WakeLockSentinel | null>(null), [held, set] = useState(false); useEffect(() => { if (!on || !('wakeLock' in navigator)) return; let live = true; const get = () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => { if (!live) return void l.release(); lock.current = l; set(true); l.addEventListener('release', () => set(false)); }).catch(() => set(false)); }; get(); document.addEventListener('visibilitychange', get); return () => { live = false; document.removeEventListener('visibilitychange', get); void lock.current?.release(); set(false); }; }, [on]); return held; }
export const wakeLockSupported = () => 'wakeLock' in navigator;
