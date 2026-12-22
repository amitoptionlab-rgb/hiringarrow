import fs from 'node:fs';
import crypto from 'node:crypto';
import { q, tx } from '../db.js';
import { config } from '../config.js';

// Every model call is counted here: per-company daily limit, whole-app monthly budget, JD cache.
export class AiLimitError extends Error {
  constructor(reason) { super(reason === 'daily' ? 'daily AI limit reached for this company' : 'monthly AI budget used up'); this.reason = reason; }
}

// The tables are created on first use, so a deploy needs no manual migration.
let ready;
const ensure = () => (ready ??= q(fs.readFileSync(new URL('../../db/018_ai_usage.sql', import.meta.url), 'utf8'))
  .catch((e) => { ready = null; throw e; }));

export const costUsd = (input, output) => (input * config.ai.priceIn + output * config.ai.priceOut) / 1e6;

// Counts the call before it is made. The lock stops parallel clicks from slipping past the limit.
export async function reserve(tenantId, feature) {
  await ensure();
  return tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('ai_usage'))`);
    const { rows: [u] } = await c.query(
      `SELECT (SELECT count(*) FROM ai_usage WHERE tenant_id = $1 AND at >= date_trunc('day', now()))::int AS today,
              (SELECT COALESCE(SUM(cost_usd), 0) FROM ai_usage WHERE at >= date_trunc('month', now()))::float AS month`, [tenantId]);
    if (u.today >= config.ai.dailyLimit) throw new AiLimitError('daily');
    if (u.month >= config.ai.monthlyBudget) throw new AiLimitError('budget');
    const { rows: [r] } = await c.query('INSERT INTO ai_usage (tenant_id, feature, model) VALUES ($1, $2, $3) RETURNING id', [tenantId, feature, config.ai.model]);
    return r.id;
  });
}

export async function record(id, { input = 0, output = 0, ok = false }) {
  await q('UPDATE ai_usage SET input_tokens = $2, output_tokens = $3, cost_usd = $4, ok = $5 WHERE id = $1',
    [id, input, output, costUsd(input, output), ok]);
}

export const jdKey = (...parts) => crypto.createHash('sha256').update(parts.join('\n')).digest('hex');

export async function cacheGet(tenantId, hash) {
  await ensure();
  const { rows } = await q(`SELECT reply FROM ai_jd_cache WHERE tenant_id = $1 AND hash = $2 AND created_at > now() - interval '30 days'`, [tenantId, hash]);
  return rows[0]?.reply || null;
}

export async function cachePut(tenantId, hash, reply) {
  await q(`DELETE FROM ai_jd_cache WHERE created_at < now() - interval '30 days'`);
  await q(`INSERT INTO ai_jd_cache (tenant_id, hash, reply) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, hash) DO UPDATE SET reply = EXCLUDED.reply, created_at = now()`, [tenantId, hash, JSON.stringify(reply)]);
}

export async function report() {
  await ensure();
  const sums = `count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS failed, COALESCE(SUM(cost_usd), 0)::float AS cost`;
  const [today, month, top] = await Promise.all([
    q(`SELECT ${sums} FROM ai_usage WHERE at >= date_trunc('day', now())`),
    q(`SELECT ${sums} FROM ai_usage WHERE at >= date_trunc('month', now())`),
    q(`SELECT t.name, count(*)::int AS calls, SUM(u.input_tokens)::int AS input, SUM(u.output_tokens)::int AS output, SUM(u.cost_usd)::float AS cost
       FROM ai_usage u JOIN tenants t ON t.id = u.tenant_id WHERE u.at >= date_trunc('month', now())
       GROUP BY t.id, t.name ORDER BY cost DESC, calls DESC LIMIT 20`),
  ]);
  return { today: today.rows[0], month: month.rows[0], top: top.rows, budget: config.ai.monthlyBudget, daily_limit: config.ai.dailyLimit };
}
