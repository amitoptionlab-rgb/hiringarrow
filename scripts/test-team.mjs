// Team invite and member limits. Needs the server running with the same env (DATABASE_URL, SIGN_SECRET).
import assert from 'node:assert/strict';
import { q, pool } from '../src/db.js';
import { signReset } from '../src/lib/tokens.js';
const base = process.env.BASE_URL || 'http://localhost:3000';
const call = async (method, path, body, token) => {
  const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const domain = `team${Date.now()}.example.com`;
const signup = async (email) => (await call('POST', '/auth/signup', { email, password: 'owner-password-1', company: 'Team Co' })).j.token;
const owner = await signup('owner@' + domain), other = await signup(`x${Date.now()}@example.com`);
assert.ok(owner && other, 'signup');
assert.equal((await call('POST', '/team', { email: 'a@example.org' }, owner)).s, 400, 'other domain refused');
assert.equal((await call('POST', '/team', { email: 'rec@' + domain }, owner)).s, 201);
assert.equal((await call('POST', '/team', { email: 'rec@' + domain }, owner)).s, 409, 'no duplicate');
const { rows: [u] } = await q('SELECT id, password_hash FROM users WHERE email = $1', ['rec@' + domain]);
assert.equal((await call('POST', '/auth/reset', { token: signReset(u.id, u.password_hash, 60), password: 'member-password-1' })).s, 200, 'join');
const m = (await call('POST', '/auth/login', { email: 'rec@' + domain, password: 'member-password-1' })).j.token;
assert.equal((await call('GET', '/me', null, m)).j.role, 'member');
for (const p of ['/campaigns', '/contacts', '/domains', '/automations']) assert.equal((await call('GET', p, null, m)).s, 200, 'member can read ' + p);
for (const [method, p] of [['GET', '/team'], ['POST', '/team'], ['GET', '/keys'], ['POST', '/keys'], ['PATCH', '/tenant'], ['POST', '/billing/subscribe'], ['POST', '/domains'], ['POST', '/Domains/'], ['DELETE', '/domains/' + u.id]]) {
  assert.equal((await call(method, p, method === 'GET' ? null : {}, m)).s, 403, `member refused ${method} ${p}`);
}
assert.equal((await call('DELETE', '/team/' + u.id, null, other)).s, 404, 'another company cannot remove');
assert.equal((await call('DELETE', '/team/' + u.id, null, owner)).s, 200);
assert.equal((await call('GET', '/me', null, m)).s, 401, 'removed member is logged out');
console.log('team: all checks passed');
await pool.end();
