import { spawn } from 'node:child_process';
export const DB = process.env.SAVOUR_TEST_DB ?? 'savour_test';
const env = { ...process.env, PGHOST: process.env.PGHOST ?? '/tmp', PGPORT: process.env.PGPORT ?? '5499', PGUSER: process.env.PGUSER ?? 'postgres' };
const lit = (v) => v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) && typeof v[0] !== 'object' ? `array[${v.map(lit).join(',')}]` : `'${(typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`;
export const fill = (sql, args = []) => sql.replace(/\$(\d+)/g, (_, n) => lit(args[n - 1]));
/** Runs one statement and returns its first column as text. With `uid`, runs exactly as Supabase would for that signed-in user. */
export function run(sql, args = [], uid, role = uid === undefined ? null : 'authenticated') {
  const body = `\\set ON_ERROR_STOP 1\n\\set VERBOSITY verbose\nbegin;\n${role ? `select set_config('request.jwt.claim.sub', ${lit(uid ?? '')}, true) \\g /dev/null\nset local role ${role};\n` : ''}${fill(sql, args)};\ncommit;\n`;
  return new Promise((ok, no) => {
    const p = spawn('psql', ['-qXAt', '-d', DB, '-f', '-'], { env }); let out = '', err = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d)); p.stdin.end(body);
    p.on('close', (c) => { if (c === 0) return ok(out.trim()); const m = err.match(/ERROR:\s+(\w{5}): (.*)/); no(Object.assign(new Error(m?.[2] ?? err), { code: m?.[1], hint: err.match(/HINT:\s+(.*)/)?.[1] })); });
  });
}
export const json = async (...a) => { const t = await run(...a); return t ? JSON.parse(t) : null; };
