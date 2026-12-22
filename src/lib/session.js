import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { q } from '../db.js';

// "pv" ties a login token to the current password: changing the password ends every older session.
const fingerprint = (hash) => crypto.createHmac('sha256', config.jwtSecret).update('pv:' + hash).digest('base64url').slice(0, 16);
const hashOf = async (id) => (await q('SELECT password_hash FROM users WHERE id = $1', [id])).rows[0]?.password_hash;

export async function signSession(u, { tid = u.tenant_id, role = u.role, expiresIn = '7d' } = {}) {
  return jwt.sign({ uid: u.id, tid, role, pv: fingerprint(await hashOf(u.id)) }, config.jwtSecret, { expiresIn });
}

export async function readSession(token) {
  let s;
  try { s = jwt.verify(token, config.jwtSecret); } catch { return null; }
  const hash = await hashOf(s.uid);
  return hash && s.pv === fingerprint(hash) ? s : null;
}
