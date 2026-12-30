import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { q, pool, HttpError } from './db.js';
import { findUserByEmail } from './lib/identity.js';
import { checkEmail } from './lib/validate.js';
import { isFreeEmail } from './lib/email-policy.js';
import { config } from './config.js';
import { signReset } from './lib/tokens.js';
import { sendInviteMail, INVITE_TTL_SEC } from './lib/invite-mail.js';
import { audit } from './lib/audit.js';
import { leaveCompany } from './lib/leave-company.js';

// Mounted after auth and the owner-only guard, so only an owner or admin gets here.
export const team = express.Router();
const MAX_USERS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const inviteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: false, legacyHeaders: false, validate: false,
  keyGenerator: (req) => req.user.tid, message: { error: 'Too many invites. Try again in an hour.' } });
const invite = async (req, u) => {
  const { rows: [t] } = await q('SELECT name FROM tenants WHERE id = $1', [req.user.tid]);
  await sendInviteMail(u.email, t.name, signReset(u.id, u.password_hash, INVITE_TTL_SEC));
};

team.get('/', async (req, res) => {
  const { rows } = await q(
    `SELECT id, email, role, (email_verified_at IS NULL AND role = 'member') AS pending FROM users WHERE tenant_id = $1 ORDER BY created_at`, [req.user.tid]);
  res.json(rows);
});

team.post('/', inviteLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const chk = await checkEmail(email, { mx: config.verifyMx });
  if (!chk.ok) throw new HttpError(400, `That email can't be used: ${chk.reason}.`);
  // Same domain as the owner, so invites cannot be used to mail strangers.
  const { rows: [me] } = await q('SELECT email FROM users WHERE id = $1', [req.user.uid]);
  if (isFreeEmail(me.email)) throw new HttpError(400, 'Team invites need a company email account. Free email accounts cannot invite people.');
  const domain = String(me.email).split('@')[1].toLowerCase();
  if (email.split('@')[1] !== domain) throw new HttpError(400, `Invite people with an @${domain} email.`);
  const { rows: [{ n }] } = await q('SELECT count(*)::int AS n FROM users WHERE tenant_id = $1', [req.user.tid]);
  if (n >= MAX_USERS) throw new HttpError(400, `A company can have up to ${MAX_USERS} users.`);
  if (await findUserByEmail(pool, email)) throw new HttpError(409, 'An account with this email already exists.');
  const hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);   // nobody knows it until the invite is used
  const { rows: [u] } = await q(
    `INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, $2, $3, 'member') ON CONFLICT (email) DO NOTHING RETURNING id, email, password_hash`,
    [req.user.tid, email, hash]);
  if (!u) throw new HttpError(409, 'An account with this email already exists.');
  await audit(req, 'team.invite', { tenantId: req.user.tid, userId: req.user.uid, details: { email } });
  await invite(req, u);
  res.status(201).json({ ok: true });
});

const member = async (req) => {
  if (!UUID.test(req.params.id)) throw new HttpError(400, 'Invalid id.');
  const { rows: [u] } = await q(`SELECT id, email, password_hash, email_verified_at FROM users WHERE id = $1 AND tenant_id = $2 AND role = 'member'`, [req.params.id, req.user.tid]);
  if (!u) throw new HttpError(404, 'Team member not found.');
  return u;
};

team.post('/:id/resend', inviteLimiter, async (req, res) => {
  const u = await member(req);
  if (u.email_verified_at) throw new HttpError(400, 'This person has already joined.');
  await invite(req, u);
  res.json({ ok: true });
});

team.delete('/:id', async (req, res) => {
  const u = await member(req);
  // With a personal login email the account survives; company data always stays with the company.
  const kept = await leaveCompany(u);
  if (!kept) await q('DELETE FROM users WHERE id = $1', [u.id]);   // either way their old sessions stop working at once
  await audit(req, 'team.remove', { tenantId: req.user.tid, userId: req.user.uid, details: { email: u.email, account_kept: kept } });
  res.json({ ok: true, kept });
});
