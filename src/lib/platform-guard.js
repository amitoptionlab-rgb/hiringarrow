// One SES account serves every tenant, so one bad list can get sending paused for all of them.
// SES reviews an account at 5% bounce / 0.1% complaint. Stop every tenant before those lines.
// It reopens by itself as old mail leaves the 7 day window. PLATFORM_GUARD=off overrides it.
import { q } from '../db.js';
import { alert } from '../autoPause.js';

const MIN_SENT = 200;

export function platformVerdict({ sent, bounced, complained }) {
  if (sent < MIN_SENT) return null;
  if (bounced / sent >= 0.04) return `platform bounce rate ${(100 * bounced / sent).toFixed(1)}%`;
  if (complained >= 2 && complained / sent >= 0.0008) return `platform complaint rate ${(100 * complained / sent).toFixed(2)}%`;
  return null;
}

let cache = { at: 0, reason: null };
export async function platformTripped() {
  if (process.env.PLATFORM_GUARD === 'off') return false;
  if (Date.now() - cache.at < 60_000) return !!cache.reason;
  const { rows: [r] } = await q(
    `SELECT count(*)::int AS sent,
            count(*) FILTER (WHERE status = 'bounced')::int AS bounced,
            count(*) FILTER (WHERE status = 'complained')::int AS complained
       FROM messages WHERE sent_at > now() - interval '7 days'`);
  const reason = platformVerdict(r);
  if (reason && !cache.reason) await alert(`ALL SENDING STOPPED: ${reason} over ${r.sent} mails`);
  cache = { at: Date.now(), reason };
  return !!reason;
}
