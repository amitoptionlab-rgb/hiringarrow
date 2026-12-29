// One person can log in with their account email or any confirmed extra email.
export async function findUserByEmail(db, email) {
  const { rows: [u] } = await db.query(
    `SELECT id, tenant_id, role, password_hash, email_verified_at, 0 AS pri FROM users WHERE email = $1
     UNION ALL
     SELECT u.id, u.tenant_id, u.role, u.password_hash, e.verified_at, 1 FROM user_emails e JOIN users u ON u.id = e.user_id
     WHERE e.email = $1 AND e.verified_at IS NOT NULL
     ORDER BY pri LIMIT 1`, [email]);
  return u;
}
