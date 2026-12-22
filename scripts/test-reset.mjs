// Password reset end to end. Needs the server running with the same env (DATABASE_URL, SIGN_SECRET, JWT_SECRET).
import assert from 'node:assert/strict';
import { q, pool } from '../src/db.js';
import { signReset } from '../src/lib/tokens.js';
const base = process.env.BASE_URL || 'http://localhost:3000';
const call = async (path, body, token) => {
  const r = await fetch(base + '/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const email = `reset${Date.now()}@example.com`;
const old = (await call('/auth/signup', { email, password: 'old-password-1', company: 'Reset Co' })).j.token;
assert.ok(old, 'signup');
assert.equal((await call('/me', null, old)).s, 200);
const a = await call('/auth/forgot', { email }), b = await call('/auth/forgot', { email: 'nobody@example.com' });
assert.deepEqual([a.s, a.j], [b.s, b.j], 'same answer for known and unknown email');
const { rows: [u] } = await q('SELECT id, password_hash FROM users WHERE email = $1', [email]);
const link = signReset(u.id, u.password_hash, 60);
assert.equal((await call('/auth/reset', { token: signReset(u.id, u.password_hash, -5), password: 'new-password-1' })).s, 400, 'expired');
assert.equal((await call('/auth/reset', { token: link.slice(0, -2) + 'xx', password: 'new-password-1' })).s, 400, 'tampered');
assert.equal((await call('/auth/reset', { token: link, password: 'short' })).s, 400, 'short password');
assert.equal((await call('/auth/reset', { token: link, password: 'new-password-1' })).s, 200, 'reset');
assert.equal((await call('/auth/reset', { token: link, password: 'new-password-2' })).s, 400, 'link works once');
assert.equal((await call('/me', null, old)).s, 401, 'old session ended');
assert.equal((await call('/auth/login', { email, password: 'old-password-1' })).s, 401);
const fresh = (await call('/auth/login', { email, password: 'new-password-1' })).j.token;
assert.equal((await call('/me', null, fresh)).s, 200);
console.log('password reset: all checks passed');
await pool.end();
