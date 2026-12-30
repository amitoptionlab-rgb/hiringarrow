import { config } from '../config.js';
import { tx } from '../db.js';
import { isFreeEmail } from './email-policy.js';

const domainOf = (email) => String(email).split('@')[1]?.toLowerCase();

// Moves a removed member into a workspace of their own. Returns false if they have no confirmed
// email outside the company domain: then there is no safe way left for them to log in.
export async function leaveCompany(user) {
  const domain = domainOf(user.email);
  return tx(async (c) => {
    const { rows } = await c.query('SELECT email FROM user_emails WHERE user_id = $1 AND verified_at IS NOT NULL ORDER BY created_at', [user.id]);
    const outside = rows.map((r) => r.email).filter((e) => domainOf(e) !== domain);
    const next = outside.find((e) => isFreeEmail(e)) || outside[0];
    if (!next) return false;
    const { rows: [plan] } = await c.query(`SELECT id FROM plans WHERE code = 'free'`);
    const { rows: [p] } = await c.query('SELECT full_name FROM user_profiles WHERE user_id = $1', [user.id]);
    const { rows: [t] } = await c.query('INSERT INTO tenants (name, plan_id, status, daily_send_cap) VALUES ($1, $2, $3, $4) RETURNING id',
      [p?.full_name || next.split('@')[0], plan.id, config.autoApprove ? 'active' : 'review', config.autoApprove ? 5000 : 200]);
    // The company controls its own mailboxes, so no company address may stay as a way in.
    await c.query(`DELETE FROM user_identities WHERE user_id = $1 AND lower(split_part(email::text, '@', 2)) = $2`, [user.id, domain]);
    await c.query(`DELETE FROM user_emails WHERE user_id = $1 AND (email = $2 OR lower(split_part(email::text, '@', 2)) = $3)`, [user.id, next, domain]);
    await c.query(`UPDATE users SET tenant_id = $2, role = 'owner', email = $3, email_verified_at = now(), moved_at = now() WHERE id = $1`, [user.id, t.id, next]);
    return true;
  });
}
