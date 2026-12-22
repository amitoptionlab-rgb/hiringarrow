// Needs a PostgreSQL database that already has the base schema: DATABASE_URL=... node scripts/test-ai-usage.mjs
// It creates one temporary company and removes it at the end. A fake model server is used, so nothing is billed.
import http from 'node:http';
import assert from 'node:assert/strict';

let hits = 0;
const fake = http.createServer((req, res) => { hits++; res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: '{"ok":1}' } }], usage: { prompt_tokens: 4000, completion_tokens: 1000 } })); });
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
Object.assign(process.env, { NODE_ENV: 'test', AI_BASE_URL: `http://127.0.0.1:${fake.address().port}/v1`, AI_DAILY_LIMIT: '3' });
const { q, pool } = await import('../src/db.js');
const { config } = await import('../src/config.js');
const { askLlm } = await import('../src/ai.js');
const u = await import('../src/lib/ai-usage.js');

const { rows: [t] } = await q(`INSERT INTO tenants (name) VALUES ('ai-usage-test') RETURNING id`);
const meta = { tenantId: t.id, feature: 'jd' };
const pass = (name) => console.log('PASS ', name);
try {
  await askLlm('s', 'u', meta);
  const { rows: [r] } = await q('SELECT input_tokens, output_tokens, cost_usd::float AS cost, ok FROM ai_usage WHERE tenant_id = $1', [t.id]);
  assert.deepEqual(r, { input_tokens: 4000, output_tokens: 1000, cost: 0.0009, ok: true });
  pass('call recorded with cost');

  const res = await Promise.allSettled(Array.from({ length: 5 }, () => askLlm('s', 'u', meta)));
  assert.equal(res.filter((x) => x.status === 'fulfilled').length, 2);
  assert.equal(res.find((x) => x.status === 'rejected').reason.reason, 'daily');
  assert.equal(hits, 3);
  pass('daily limit holds with parallel clicks');

  config.ai.dailyLimit = 100; config.ai.monthlyBudget = 0.001;
  await assert.rejects(askLlm('s', 'u', meta), (e) => e.reason === 'budget');
  assert.equal(hits, 3);
  pass('monthly budget stops calls');

  await u.cachePut(t.id, 'h1', { must: [] });
  assert.deepEqual(await u.cacheGet(t.id, 'h1'), { must: [] });
  assert.equal(await u.cacheGet(t.id, 'h2'), null);
  pass('JD cache');

  const rep = await u.report();
  assert.equal(rep.top.find((x) => x.name === 'ai-usage-test').calls, 3);
  pass('admin report');
} finally {
  await q('DELETE FROM tenants WHERE id = $1', [t.id]);
  await pool.end(); fake.close();
}
