import { config } from '../config.js';

// Managed sender: the user sends from an address on OUR verified domain, replies go to their own inbox (Reply-To).
// The address is derived from the tenant (name + id), so it needs no DB column and cannot be shared between tenants.
export const managedEnabled = () => !!config.managedSenderDomain;

export function managedLocal(tenant) {
  const slug = String(tenant.name || 'sender').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'sender';
  return slug + '-' + String(tenant.id).replace(/-/g, '').slice(0, 6);
}
export const managedAddress = (tenant) => (managedEnabled() ? managedLocal(tenant) + '@' + config.managedSenderDomain : null);
export const isManagedDomain = (domain) => managedEnabled() && String(domain || '').toLowerCase() === config.managedSenderDomain;

// Returns { errors, domain } for a campaign whose From is on the managed domain.
export function managedChecks({ tenant, fromEmail, replyTo }) {
  const errors = [];
  const [local] = String(fromEmail || '').toLowerCase().split('@');
  if (local !== managedLocal(tenant)) errors.push('This From address belongs to Hiringarrow. Use the "Use Hiringarrow sending address" button to get your own.');
  const rt = String(replyTo || '').trim().toLowerCase();
  if (!rt) errors.push('Add a Reply-To address. Replies to a Hiringarrow address go nowhere without it.');
  else if (rt.endsWith('@' + config.managedSenderDomain)) errors.push('Reply-To must be your own inbox, not a Hiringarrow address.');
  // Same warm-up ramp as a new verified domain, counted from the day the account was created.
  return { errors, domain: { domain: config.managedSenderDomain, verified_at: tenant.created_at, dmarc_ok: true, managed: true } };
}
