import { config } from '../config.js';
import { q } from '../db.js';
import { isFreeEmail } from './email-policy.js';

export const NEED_COMPANY_EMAIL = 'Sending to contacts needs a company email. Add one in My profile \u2192 Login emails and confirm it.';

// True when an owner has a company (non-free) address: the account email, or a confirmed extra one.
export async function hasCompanyEmail(tenantId) {
  const { rows } = await q(
    `SELECT email, email_verified_at IS NOT NULL AS verified FROM users WHERE tenant_id = $1 AND role IN ('owner', 'admin')
     UNION ALL
     SELECT e.email, true FROM user_emails e JOIN users u ON u.id = e.user_id
     WHERE u.tenant_id = $1 AND u.role IN ('owner', 'admin') AND e.verified_at IS NOT NULL`, [tenantId]);
  return rows.some((r) => !isFreeEmail(r.email) && (r.verified || !config.requireEmailVerify));
}
