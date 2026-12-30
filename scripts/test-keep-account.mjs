// A removed member keeps the account through a personal email. Needs the server running with the same env.
import assert from 'node:assert/strict';
import { q, pool } from '../src/db.js';
import { signReset } from '../src/lib/tokens.js';
import { RESET_TTL_SEC } from '../src/lib/reset-mail.js';
const base = process.env.BASE_URL || 'http://localhost:3000';
const call = async (method, path, body, token) => {
  const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const n = Date.now(), domain = `co${n}.example.com`, work = 'rec@' + domain, mine = `rec${n}@gmail.com`, pw = 'member-password-1';
const owner = (await call('POST', '/auth/signup', { email: 'owner@' + domain, password: 'owner-password-1', company: 'Co' })).j.token;
const join = async (email) => {
  assert.equal((await call('POST', '/team', { email }, owner)).s, 201, 'invite');
  const { rows: [u] } = await q('SELECT id, password_hash FROM users WHERE email = $1', [email]);
  assert.equal((await call('POST', '/auth/reset', { token: signReset(u.id, u.password_hash, 60), password: pw })).s, 200, 'join');
  return u.id;
};
const id = await join(work), plain = await join('plain@' + domain);
await q('INSERT INTO user_emails (user_id, email, verified_at) VALUES ($1, $2, now())', [id, mine]);
const before = (await call('POST', '/auth/login', { email: mine, password: pw })).j.token;
assert.ok(before, 'gmail login while in the company');
const { rows: [u] } = await q('SELECT password_hash FROM users WHERE id = $1', [id]);
const oldReset = signReset(id, u.password_hash, RESET_TTL_SEC);
assert.equal((await call('DELETE', '/team/' + id, null, owner)).j.kept, true);
assert.equal((await call('GET', '/me', null, before)).s, 401, 'old session refused');
assert.equal((await call('POST', '/auth/reset', { token: oldReset, password: 'company-took-over' })).s, 400, 'old reset link refused');
assert.equal((await call('POST', '/auth/login', { email: work, password: pw })).s, 401, 'company email no longer logs in');
await new Promise((r) => setTimeout(r, 1100));
const after = (await call('POST', '/auth/login', { email: mine, password: pw })).j.token;
const me = await call('GET', '/me', null, after);
assert.equal(me.s, 200);
assert.equal(me.j.role, 'owner');
assert.equal((await call('GET', '/team', null, owner)).j.length, 1 + 1, 'moved member is out of the company');
assert.equal((await call('DELETE', '/team/' + plain, null, owner)).j.kept, false, 'no personal email: deleted as before');
assert.equal((await call('POST', '/team', { email: work }, owner)).s, 201, 'company address is free again');
console.log('keep-account: all checks passed');
await pool.end();
