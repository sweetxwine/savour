import { type FormEvent, useState } from 'react';
import { ApiError, explain, recover, setPassword, signIn, signUp } from '../lib/api';
import { setPrefs, state } from '../lib/store';
import { useCatalog, usePrefs } from '../lib/store';
import { Chips, Field, Spinner, cx } from '../ui/kit';
import { go } from '../ui/router';

const PLATES = ['shakshuka', 'muriwo-unedovi', 'jollof-rice', 'horiatiki', 'dal-tadka', 'nyama-stew', 'guacamole', 'mushroom-risotto', 'chickpea-tagine'];
export const Wordmark = ({ className }: { className?: string }) => <span className={cx('serif inline-block font-semibold tracking-[-.04em]', className)}>Savour</span>;
function Stage({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh flex-col bg-forest text-ivory lg:grid lg:grid-cols-[1.1fr_1fr]"><div className="relative h-[34dvh] min-h-60 flex-none overflow-hidden lg:h-auto" aria-hidden><div className="absolute left-1/2 top-1/2 grid w-[150%] max-w-none -translate-x-1/2 -translate-y-[58%] rotate-[-9deg] grid-cols-3 gap-[2.5%] lg:w-[118%] lg:-translate-y-1/2">{PLATES.map((p, i) => <img key={p} src={`/plates/${p}-cut.webp`} alt="" className="settle w-full" style={{ animationDelay: `${i * 45}ms`, marginTop: i % 3 === 1 ? '-16%' : 0 }} />)}</div></div>
    <main className="relative z-10 -mt-7 grow rounded-t-xl bg-ivory px-6 pb-12 pt-9 text-ink lg:mt-0 lg:grid lg:place-items-center lg:rounded-none"><div className="mx-auto w-full max-w-sm">{children}</div></main></div>;
}
type Mode = 'in' | 'up' | 'forgot';
export function Auth({ notice }: { notice?: string }) {
  const [mode, setMode] = useState<Mode>('in'), [busy, setBusy] = useState(false), [error, setError] = useState(notice ?? ''), [sent, setSent] = useState<'' | 'up' | 'forgot'>(''), [f, set] = useState({ name: '', email: '', password: '' });
  const swap = (m: Mode) => { setMode(m); setError(''); setSent(''); };
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(''); const email = f.email.trim(); if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Enter your email address, like name@example.com.'); if (mode !== 'forgot' && f.password.length < 8) return setError('Your password needs at least 8 characters.'); if (mode === 'up' && !f.name.trim()) return setError('Tell us what to call you.');
    setBusy(true); try { if (mode === 'in') await signIn(email, f.password); else if (mode === 'up') { if (!(await signUp(email, f.password, f.name.trim()))) setSent('up'); } else { await recover(email); setSent('forgot'); } } catch (x) { setError(x instanceof ApiError && x.network ? 'You need a connection to sign in. Check it and try again.' : explain(x)); } finally { setBusy(false); }
  }
  if (sent) return <Stage><Wordmark className="mb-8 text-2xl text-forest" /><h1 className="mb-4">Check your email</h1><p className="mb-6 text-stone">{sent === 'up' ? <>We sent a link to <b className="text-ink">{f.email}</b>. Open it to confirm your account, then come back and sign in.</> : <>If there is an account for <b className="text-ink">{f.email}</b>, a link to choose a new password is on its way.</>}</p><button className="btn btn-main" onClick={() => swap('in')}>Back to sign in</button></Stage>;
  return <Stage><Wordmark className="text-2xl text-forest" /><h1 className="mb-2 mt-6">{mode === 'in' ? 'Welcome back to your kitchen' : mode === 'up' ? 'A world of food, at your fingertips' : 'Choose a new password'}</h1><p className="mb-7 text-stone">{mode === 'in' ? 'Sign in to see your pantry, plans and recipes.' : mode === 'up' ? 'Cook with what you have, plan the week, and keep every recipe with you offline.' : 'Enter your email and we will send you a link.'}</p>
    <form onSubmit={submit} noValidate className="space-y-4">{mode === 'up' && <Field label="Your name" autoComplete="name" value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} maxLength={60} />}<Field label="Email" type="email" autoComplete="email" inputMode="email" value={f.email} onChange={(e) => set({ ...f, email: e.target.value })} />{mode !== 'forgot' && <Field label="Password" type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} hint={mode === 'up' ? 'At least 8 characters' : undefined} value={f.password} onChange={(e) => set({ ...f, password: e.target.value })} />}
      {error && <p role="alert" className="rounded-md bg-beet-soft px-4 py-3 text-beet">{error}</p>}<button className="btn btn-main w-full" disabled={busy}>{busy && <Spinner />}{mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send link'}</button></form>
    <div className="mt-6 flex flex-wrap justify-between gap-3">{mode === 'in' ? <><button className="link" onClick={() => swap('up')}>Create an account</button><button className="link" onClick={() => swap('forgot')}>Forgot password</button></> : <button className="link" onClick={() => swap('in')}>I already have an account</button>}</div></Stage>;
}
export function NewPassword({ done }: { done: () => void }) {
  const [p, set] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  return <Stage><Wordmark className="mb-6 text-2xl text-forest" /><h1 className="mb-6">Choose a new password</h1><form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (p.length < 8) return setError('Your password needs at least 8 characters.'); setBusy(true); try { await setPassword(p); done(); } catch (x) { setError(explain(x)); } finally { setBusy(false); } }}><Field label="New password" type="password" autoComplete="new-password" value={p} onChange={(e) => set(e.target.value)} error={error} /><button className="btn btn-main w-full" disabled={busy}>Save password</button></form></Stage>;
}
export const NotConnected = () => <Stage><Wordmark className="mb-6 text-2xl text-forest" /><h1 className="mb-4">Connect Savour to its server</h1><p className="mb-4 text-stone">This copy was built without a Supabase address. Copy <code>.env.example</code> to <code>.env.local</code>, fill in the two values, and build again. The README has the steps.</p></Stage>;

export const DIETS: [string, string][] = [['vegetarian', 'Vegetarian'], ['vegan', 'Vegan'], ['gluten-free', 'Gluten-free'], ['dairy-free', 'Dairy-free'], ['nut-free', 'Nut-free']];
export function Welcome() {
  const p = usePrefs(), c = useCatalog(), [diets, setD] = useState(p.diets), [cuisines, setC] = useState(p.cuisines), [household, setH] = useState(String(p.household));
  const finish = (skip: boolean) => { setPrefs(skip ? { onboarded: true } : { diets, cuisines, household: Math.max(1, Math.min(50, parseInt(household) || 2)), onboarded: true }); go('/', true); }, name = state().profile?.display_name;
  return <Stage><h1 className="mb-2">{name && name !== 'Cook' ? `Hello, ${name}` : 'Hello'}</h1><p className="mb-8 text-stone">Three quick questions, so the kitchen starts out useful. You can change these any time.</p><div className="space-y-8"><Chips label="Do you follow any of these?" options={DIETS} value={diets} onChange={setD} />{c && <Chips label="Which kitchens do you love?" options={c.cuisines.map((x) => [x.slug, x.name])} value={cuisines} onChange={setC} />}<Field label="How many do you usually cook for?" type="number" min={1} max={50} inputMode="numeric" value={household} onChange={(e) => setH(e.target.value)} className="max-w-52" /></div><div className="mt-9 flex gap-3"><button className="btn btn-main" onClick={() => finish(false)}>Open my kitchen</button><button className="btn btn-soft" onClick={() => finish(true)}>Skip</button></div></Stage>;
}
