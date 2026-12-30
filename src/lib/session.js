import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { q } from '../db.js';

// "pv" ties a login token to the current password: changing the password ends every older session.
const fingerprint = (hash) => crypto.createHmac('sha256', config.jwtSecret).update('pv:' + hash).digest('base64url').slice(0, 16);
const userOf = async (id) => (await q('SELECT password_hash, floor(extract(epoch FROM moved_at))::bigint AS moved FROM users WHERE id = $1', [id])).rows[0];
const hashOf = async (id) => (await userOf(id))?.password_hash;

export async function signSession(u, { tid = u.tenant_id, role = u.role, expiresIn = '7d' } = {}) {
  return jwt.sign({ uid: u.id, tid, role, pv: fingerprint(await hashOf(u.id)) }, config.jwtSecret, { expiresIn });
}

export async function readSession(token) {
  let s;
  try { s = jwt.verify(token, config.jwtSecret); } catch { return null; }
  const u = await userOf(s.uid);
  // A token issued before the person left a company still names that company, so it is refused.
  if (!u || (u.moved !== null && s.iat <= Number(u.moved))) return null;
  return s.pv === fingerprint(u.password_hash) ? s : null;
}
