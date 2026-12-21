import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { config } from './config.js';
import { q } from './db.js';

export const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
export const sendQueue = new Queue('send', {
  connection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: true,
    removeOnFail: 1000,
  },
});
export async function enqueueMessages(ids, delays = []) {
  if (!ids.length) return;
  await sendQueue.addBulk(ids.map((id, i) => ({ name: 'send', data: { messageId: id }, opts: { jobId: id, ...(delays[i] > 0 && { delay: delays[i] }) } })));
  // The jobs are already queued here, so a failed mark must not fail the request.
  // The sweep may add them again later; jobId = message id, so a waiting job is never duplicated.
  try { await q('UPDATE messages SET enqueued_at = now() WHERE id = ANY($1::uuid[])', [ids]); }
  catch (e) { console.error('[queue] could not mark messages as queued:', e.message); }
}

// Messages saved in the database that never reached the queue (Redis down, or the process restarted mid-send).
// Rows that were confirmed once are never touched: re-adding those could send the same mail twice.
export async function requeueMissed() {
  const { rows } = await q(
    `SELECT m.id FROM messages m JOIN campaigns c ON c.id = m.campaign_id
     WHERE m.status = 'queued' AND m.enqueued_at IS NULL AND m.created_at < now() - interval '2 minutes'
       AND (c.status = 'sending' OR c.kind = 'automation')
     ORDER BY m.created_at LIMIT 500`);
  await enqueueMessages(rows.map((r) => r.id));
  return rows.length;
}
