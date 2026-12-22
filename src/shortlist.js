import express from 'express';
import { q, HttpError } from './db.js';
import { personId } from './lib/sourcing.js';

// Each company sees only its own shortlist. Mounted by consultants.js at /shortlist.
export const shortlist = express.Router();
export const STATUSES = ['shortlisted', 'messaged', 'replied', 'submitted', 'interview', 'placed', 'rejected'];
const COLS = `id, job, name, url, status, note, to_char(follow_up, 'YYYY-MM-DD') AS follow_up, check_result`;
const txt = (v, max) => String(v ?? '').trim().slice(0, max);
const bad = (m) => { throw new HttpError(400, m); };
const rowId = (v) => (/^\d{1,15}$/.test(v) ? v : bad('Invalid id.'));

shortlist.get('/', async (req, res) => {
  const { rows } = await q(`SELECT ${COLS} FROM shortlist WHERE tenant_id = $1 ORDER BY follow_up NULLS LAST, updated_at DESC LIMIT 500`, [req.user.tid]);
  res.json({ rows, statuses: STATUSES });
});

// Adding the same person for the same job again keeps status and notes; a new deep check replaces the old one.
shortlist.post('/', async (req, res) => {
  const b = req.body || {};
  const name = txt(b.name, 200) || bad('Name is required.');
  const url = txt(b.url, 300);
  if (url && !/^https?:\/\/\S+$/i.test(url)) bad('Profile link must start with http:// or https://');
  const check = b.check && typeof b.check === 'object' ? JSON.stringify(b.check) : null;
  if (check && check.length > 20000) bad('Check result is too large.');
  const { rows: [r] } = await q(`INSERT INTO shortlist (tenant_id, job, person, name, url, check_result) VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (tenant_id, job, person) DO UPDATE SET check_result = COALESCE(excluded.check_result, shortlist.check_result), updated_at = now()
    RETURNING id, status, (xmax = 0) AS added`, [req.user.tid, txt(b.job, 80).toLowerCase(), url ? personId(url) : `name:${name.toLowerCase()}`, name, url, check]);
  res.json(r);
});

shortlist.patch('/:id', async (req, res) => {
  const b = req.body || {}, p = [req.user.tid, rowId(req.params.id)], set = [];
  const add = (col, v) => { p.push(v); set.push(`${col} = $${p.length}`); };
  if (b.status !== undefined) add('status', STATUSES.includes(b.status) ? b.status : bad('Unknown status.'));
  if (b.note !== undefined) add('note', txt(b.note, 1000));
  if (b.follow_up !== undefined) {
    const d = txt(b.follow_up, 10);
    if (d && !(/^20\d\d-\d\d-\d\d$/.test(d) && new Date(`${d}T00:00Z`).toJSON()?.startsWith(d))) bad('Invalid date.');
    add('follow_up', d || null);
  }
  if (!set.length) bad('Nothing to change.');
  const { rows: [r] } = await q(`UPDATE shortlist SET ${set.join(', ')}, updated_at = now() WHERE tenant_id = $1 AND id = $2 RETURNING ${COLS}`, p);
  if (!r) throw new HttpError(404, 'Not found.');
  res.json(r);
});

shortlist.delete('/:id', async (req, res) => {
  const { rowCount } = await q('DELETE FROM shortlist WHERE tenant_id = $1 AND id = $2', [req.user.tid, rowId(req.params.id)]);
  if (!rowCount) throw new HttpError(404, 'Not found.');
  res.json({ ok: true });
});
