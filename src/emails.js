// Extra login emails for the signed-in person. Mounted after auth at /api/me/emails.
import { emailLayout } from './lib/email-layout.js';
import express from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { q, pool, HttpError } from './db.js';
import { checkEmail } from './lib/validate.js';
import { findUserByEmail } from './lib/identity.js';
import { signTimed } from './lib/tokens.js';
import { sendMail } from './lib/mailer.js';

export const emails = express.Router();
const MAX_EXTRA = 2;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: false, legacyHeaders: false, validate: false,
  keyGenerator: (req) => req.user.uid, message: { error: 'Too many tries. Try again in an hour.' } });

// A stolen session alone must not be enough to add a way into the account.
async function checkPassword(req) {
  const { rows: [u] } = await q('SELECT email, password_hash FROM users WHERE id = $1', [req.user.uid]);
  if (!(await bcrypt.compare(String(req.body.password || ''), u.password_hash))) {
    throw new HttpError(400, 'Password is wrong. If you sign in with Google or LinkedIn, log out and use "Forgot password" once to set one.');
  }
  return u;
}

emails.get('/', async (req, res) => {
  const { rows: [u] } = await q('SELECT email FROM users WHERE id = $1', [req.user.uid]);
  const { rows } = await q('SELECT id, email, verified_at IS NOT NULL AS verified FROM user_emails WHERE user_id = $1 ORDER BY created_at', [req.user.uid]);
  res.json({ primary: u.email, extra: rows });
});

emails.post('/', limiter, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const me = await checkPassword(req);
  const chk = await checkEmail(email, { mx: config.verifyMx });
  if (!chk.ok) throw new HttpError(400, `That email can't be used: ${chk.reason}.`);
  if (await findUserByEmail(pool, email)) throw new HttpError(409, 'This email is already used to log in to an account.');
  const { rows: [{ n }] } = await q('SELECT count(*)::int AS n FROM user_emails WHERE user_id = $1 AND email <> $2', [req.user.uid, email]);
  if (n >= MAX_EXTRA) throw new HttpError(400, `You can add up to ${MAX_EXTRA} extra emails. Remove one first.`);
  const { rows: [row] } = await q(
    `INSERT INTO user_emails (user_id, email) VALUES ($1, $2) ON CONFLICT (user_id, email) DO UPDATE SET email = EXCLUDED.email RETURNING id`, [req.user.uid, email]);
  const link = config.baseUrl + '/add-email/' + signTimed('ae', row.id, 24 * 60 * 60);
  if (config.mailDriver === 'log') console.log('[add-email] link for ' + email + ': ' + link);
  try {
    await sendMail({ from: config.systemFrom, to: email, subject: 'Confirm this login email',
      text: `The account ${me.email} asked to add this address as a login email.\nConfirm: ${link}\n\nThe link works for 24 hours. If this was not you, ignore this email.`,
      html: emailLayout({ baseUrl: config.baseUrl, link, title: 'Confirm this login email', button: 'Review request',
        intro: `The account ${me.email} asked to add this address as a login email.`, note: 'This link works for 24 hours.' }) });
  } catch (e) {
    console.error('[add-email] mail failed:', e.message);
    throw new HttpError(502, 'We could not send the confirmation email. Try again.');
  }
  res.status(201).json({ ok: true });
});

emails.delete('/:id', limiter, async (req, res) => {
  if (!UUID.test(req.params.id)) throw new HttpError(400, 'Invalid id.');
  await checkPassword(req);
  const { rows: [gone] } = await q('DELETE FROM user_emails WHERE id = $1 AND user_id = $2 RETURNING email', [req.params.id, req.user.uid]);
  if (!gone) throw new HttpError(404, 'Email not found.');
  // Google/LinkedIn logins made with that address stop working too.
  await q('DELETE FROM user_identities WHERE user_id = $1 AND email = $2', [req.user.uid, gone.email]);
  res.json({ ok: true });
});
