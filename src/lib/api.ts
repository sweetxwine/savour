// A small client for the parts of Supabase that Savour uses: Auth, database functions and Storage.
// It works offline by design: a network failure is reported as such and never signs anyone out.
const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
export const config = { url: (env.VITE_SUPABASE_URL ?? '').replace(/\/$/, ''), key: env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '' };
export const configured = !!config.url && !!config.key;

export class ApiError extends Error { constructor(message: string, public status = 0, public code = '', public hint = '') { super(message); } get network() { return this.status === 0; } }
export interface Session { access_token: string; refresh_token: string; expires_at: number; user: { id: string; email: string } }
const KEY = 'savour.session';
let session: Session | null = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } })();
const watchers = new Set<() => void>();
export const getSession = () => session;
export const onSession = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f); }; };
function setSession(s: Session | null) { session = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* private mode: the session lasts until the tab closes */ } watchers.forEach((f) => f()); }
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY) { session = e.newValue ? JSON.parse(e.newValue) : null; watchers.forEach((f) => f()); } });

const netWatch = new Set<(ok: boolean) => void>();
/** Hears the outcome of every real request, so the connection indicator reflects facts rather than guesses. */
export const onNetwork = (f: (ok: boolean) => void) => { netWatch.add(f); return () => { netWatch.delete(f); }; };
async function request(path: string, init: RequestInit = {}, ms = 20000): Promise<Response> {
  if (!configured) throw new ApiError('Savour is not connected to its server yet.', 500, 'unconfigured');
  let r: Response;
  try { r = await fetch(config.url + path, { ...init, headers: { apikey: config.key, ...init.headers }, signal: AbortSignal.timeout(ms) }); } catch { netWatch.forEach((f) => f(false)); throw new ApiError('You seem to be offline.', 0, 'offline'); }
  if (r.status >= 502 && r.status <= 504) { netWatch.forEach((f) => f(false)); throw new ApiError('Savour’s server is not answering right now.', 0, 'unavailable'); }
  netWatch.forEach((f) => f(true));
  if (!r.ok) { const b = await r.json().catch(() => ({})); throw new ApiError(b.msg ?? b.message ?? b.error_description ?? `Something went wrong (${r.status}).`, r.status, b.error_code ?? b.code ?? b.error ?? '', b.hint ?? ''); }
  return r;
}
const post = (path: string, body: unknown, headers = {}, method = 'POST') => request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });

const AUTH_MESSAGES: Record<string, string> = {
  invalid_credentials: 'That email and password do not match an account.', invalid_grant: 'That email and password do not match an account.', email_not_confirmed: 'Confirm your email first. Open the link we sent you, then sign in.',
  user_already_exists: 'There is already an account with that email. Sign in instead.', email_exists: 'There is already an account with that email. Sign in instead.', weak_password: 'Choose a stronger password of at least 8 characters.',
  over_email_send_rate_limit: 'Too many emails have been sent. Wait a few minutes and try again.', over_request_rate_limit: 'Too many attempts. Wait a few minutes and try again.', email_address_invalid: 'Check that email address.', same_password: 'Choose a password you have not used before.', signup_disabled: 'New accounts are switched off at the moment.',
};
export const explain = (e: unknown) => e instanceof ApiError ? AUTH_MESSAGES[e.code] ?? e.message : e instanceof Error ? e.message : 'Something went wrong.';

interface TokenBody { access_token: string; refresh_token: string; expires_in: number; user: { id: string; email: string } }
const accept = (b: TokenBody) => setSession({ access_token: b.access_token, refresh_token: b.refresh_token, expires_at: Date.now() + b.expires_in * 1000, user: { id: b.user.id, email: b.user.email } });
const back = (path: string) => `redirect_to=${encodeURIComponent(location.origin + path)}`;

/** Resolves to true when signed in straight away, or false when the email address has to be confirmed first. */
export async function signUp(email: string, password: string, display_name: string): Promise<boolean> { const b = await (await post(`/auth/v1/signup?${back('/')}`, { email, password, data: { display_name } })).json(); if (b.access_token) { accept(b); return true; } return false; }
export async function signIn(email: string, password: string) { accept(await (await post('/auth/v1/token?grant_type=password', { email, password })).json()); }
export async function recover(email: string) { await post(`/auth/v1/recover?${back('/')}`, { email }); }
export async function setPassword(password: string) { await post('/auth/v1/user', { password }, { authorization: `Bearer ${await token()}` }, 'PUT'); }
export async function signOut() { const t = session?.access_token; setSession(null); if (t) await post('/auth/v1/logout?scope=local', {}, { authorization: `Bearer ${t}` }).catch(() => {}); }

/** Reads the tokens that confirmation and password-reset links bring back in the address. */
export async function acceptLink(hash: string): Promise<{ type?: string; error?: string } | null> {
  const p = new URLSearchParams(hash.replace(/^#/, '')); if (p.get('error_description')) return { error: p.get('error_code') === 'otp_expired' ? 'That link has expired or was already used. Ask for a new one.' : p.get('error_description')! };
  const access_token = p.get('access_token'), refresh_token = p.get('refresh_token'); if (!access_token || !refresh_token) return null;
  const user = await (await request('/auth/v1/user', { headers: { authorization: `Bearer ${access_token}` } })).json(); accept({ access_token, refresh_token, expires_in: Number(p.get('expires_in') ?? 3600), user }); return { type: p.get('type') ?? '' };
}

export let expired = false;
let refreshing: Promise<void> | null = null;
async function refresh() {
  const run = async () => {
    if (!session || session.expires_at - Date.now() > 60_000) return;                // another tab got there first
    try { accept(await (await post('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token })).json()); expired = false; }
    catch (e) { if (e instanceof ApiError && !e.network && e.status < 500 && e.status !== 429) { expired = true; watchers.forEach((f) => f()); throw new ApiError('Sign in again to keep syncing. Everything on this device is safe.', 401, 'expired'); } throw e; }
  };
  refreshing ??= (navigator.locks ? navigator.locks.request('savour-token', run) : run()).finally(() => { refreshing = null; }) as Promise<void>; return refreshing;
}
async function token() { if (!session) throw new ApiError('Sign in first.', 401); if (session.expires_at - Date.now() < 60_000) await refresh(); return session!.access_token; }

export async function rpc<T>(fn: string, args: object = {}): Promise<T> { const r = await post(`/rest/v1/rpc/${fn}`, args, { authorization: `Bearer ${await token()}` }); const t = await r.text(); return (t ? JSON.parse(t) : null) as T; }
export async function insert(table: string, row: object, upsertOn?: string) { await post(`/rest/v1/${table}${upsertOn ? `?on_conflict=${upsertOn}` : ''}`, row, { authorization: `Bearer ${await token()}`, prefer: upsertOn ? 'resolution=merge-duplicates,return=minimal' : 'return=minimal' }); }
export async function remove(table: string, match: Record<string, string>) { await request(`/rest/v1/${table}?${Object.entries(match).map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`).join('&')}`, { method: 'DELETE', headers: { authorization: `Bearer ${await token()}` } }); }
export async function upload(path: string, blob: Blob) { try { await request(`/storage/v1/object/media/${path}`, { method: 'POST', body: blob, headers: { authorization: `Bearer ${await token()}`, 'content-type': blob.type, 'cache-control': 'max-age=31536000' } }, 60000); } catch (e) { if (e instanceof ApiError && (e.status === 409 || /exists|duplicate/i.test(e.message))) return; throw e; } }
export async function download(path: string): Promise<Blob> { if (!/^[0-9a-f-]{36}\/[\w-]+\.(webp|jpe?g|png)$/i.test(path)) throw new ApiError('Not a photo.', 400); return (await request(`/storage/v1/object/authenticated/media/${path}`, { headers: { authorization: `Bearer ${await token()}` } })).blob(); }
export async function removeMedia(paths: string[]) { if (paths.length) await post('/storage/v1/object/media', { prefixes: paths }, { authorization: `Bearer ${await token()}` }, 'DELETE'); }
