// Feed moderation, mounted inside the admin router (x-admin-key already checked there, actions audited there).
import express from 'express';
import { q } from './db.js';

export const moderation = express.Router();

const TYPES = { feed: ['feed_posts', 'feed_id'], hotlist: ['hotlist_posts', 'hotlist_id'], comment: ['feed_social_comments', null] };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const reports = (col) => `(SELECT count(DISTINCT r.tenant_id)::int FROM feed_social_marks r WHERE r.${col} = p.id AND r.kind = 'report') AS reports,
  ARRAY(SELECT DISTINCT rt.name FROM feed_social_marks r JOIN tenants rt ON rt.id = r.tenant_id WHERE r.${col} = p.id AND r.kind = 'report') AS reporters`;
const common = `p.id::text AS id, p.created_at, p.hidden_at, t.name AS company, t.status AS company_status,
  (SELECT u.email FROM users u WHERE u.id = p.USER_COL) AS author_email`;

const POSTS = `
  SELECT 'feed' AS type, p.kind, p.title, p.body, (p.expires_at <= now()) AS expired, ${common.replace('USER_COL', 'created_by')}, ${reports('feed_id')}
    FROM feed_posts p JOIN tenants t ON t.id = p.tenant_id
  UNION ALL
  SELECT 'hotlist', 'hotlist', p.title, (cardinality(p.consultant_ids)::text || ' consultants'), (p.expires_at <= now()), ${common.replace('USER_COL', 'created_by')}, ${reports('hotlist_id')}
    FROM hotlist_posts p JOIN tenants t ON t.id = p.tenant_id`;
const COMMENTS = `
  SELECT 'comment' AS type, 'comment' AS kind, '' AS title, p.body, false AS expired, ${common.replace('USER_COL', 'user_id')}, 0 AS reports, ARRAY[]::text[] AS reporters
    FROM feed_social_comments p JOIN tenants t ON t.id = p.tenant_id`;

// GET /admin/moderation?view=reported|posts|comments|hidden&search=&offset=
moderation.get('/moderation', async (req, res) => {
  const view = ['reported', 'posts', 'comments', 'hidden'].includes(req.query.view) ? req.query.view : 'reported';
  const src = view === 'comments' ? COMMENTS : view === 'hidden' ? `${POSTS} UNION ALL ${COMMENTS}` : POSTS;
  const where = [], p = [];
  if (view === 'reported') where.push('x.reports > 0');
  if (view === 'hidden') where.push('x.hidden_at IS NOT NULL');
  if (req.query.search) {
    p.push('%' + String(req.query.search).slice(0, 100).replace(/[\\%_]/g, '\\$&') + '%');
    where.push('(x.title ILIKE $1 OR x.body ILIKE $1 OR x.company ILIKE $1 OR x.author_email ILIKE $1)');
  }
  p.push(Math.max(Math.trunc(+req.query.offset) || 0, 0));
  const { rows } = await q(`SELECT x.* FROM (${src}) x ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${view === 'reported' ? 'x.reports DESC, ' : ''}x.created_at DESC LIMIT 50 OFFSET $${p.length}`, p);
  const { rows: [n] } = await q(`SELECT count(*)::int AS reported FROM (${POSTS}) x WHERE x.reports > 0 AND x.hidden_at IS NULL`);
  res.json({ rows, open_reports: n.reported });
});

// POST /admin/moderation/:type/:pid/:act   act = hide | restore | dismiss | delete
moderation.post('/moderation/:type/:pid/:act', async (req, res) => {
  const { type, pid, act } = req.params;
  if (!Object.hasOwn(TYPES, type)) return res.status(400).json({ error: 'Bad type.' });
  const [table, col] = TYPES[type];
  if (!(type === 'hotlist' ? /^\d{1,18}$/ : UUID_RE).test(pid)) return res.status(400).json({ error: 'Bad id.' });
  let r;
  if (act === 'hide') r = await q(`UPDATE ${table} SET hidden_at = now() WHERE id = $1`, [pid]);
  else if (act === 'restore') r = await q(`UPDATE ${table} SET hidden_at = NULL WHERE id = $1`, [pid]);
  else if (act === 'delete') r = await q(`DELETE FROM ${table} WHERE id = $1`, [pid]);
  else if (act === 'dismiss' && col) r = await q(`DELETE FROM feed_social_marks WHERE ${col} = $1 AND kind = 'report'`, [pid]);
  else return res.status(400).json({ error: 'Bad action.' });
  if (!r.rowCount) return res.status(404).json({ error: 'Nothing to change.' });
  res.json({ ok: true });
});
