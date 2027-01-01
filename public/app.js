import { createBuilder, hasDesign, newDesign, toHtml, mk, DEFAULT_STYLE, TEMPLATES } from '/editor.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n || 0).toLocaleString('en-IN');
const when = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const whenTime = (d) => d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
const pct = (a, b) => (b ? (100 * a / b) : 0);
const rate = (a, b) => (b ? pct(a, b).toFixed(pct(a, b) >= 10 ? 0 : 1) + '%' : '–');
let token = localStorage.getItem('dk_token');
let me = null;

// ---------- theme ----------
const prefersDark = () => !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
const getTheme = () => localStorage.getItem('dk_theme') || (prefersDark() ? 'dark' : 'light');
const setTheme = (t) => { localStorage.setItem('dk_theme', t); document.documentElement.dataset.theme = t; };
document.documentElement.dataset.theme = getTheme();

// ---------- helpers ----------
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = ''; }, 4500);
}
async function api(path, { method = 'GET', body, form } = {}) {
  const r = await fetch('/api' + path, {
    method,
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
    body: form || (body && JSON.stringify(body)),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token) { logout(); throw Object.assign(new Error(j.error || 'Please log in again.'), { handled: true }); }
  if (!r.ok) throw Object.assign(new Error(j.error || 'Request failed.'), { data: j, status: r.status });
  return j;
}
const logout = () => { token = null; me = null; localStorage.removeItem('dk_token'); location.hash = ''; render(); };
const busy = async (btn, fn) => {
  if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { if (!e.handled) toast(e.message, true); } finally { if (btn) btn.disabled = false; }
};

let activeModal = null;
function modal(html, cls = '') {
  closeModal();
  const o = document.createElement('div'); o.className = 'overlay';
  o.innerHTML = `<div class="dialog ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  o.addEventListener('mousedown', (e) => { if (e.target === o) closeModal(); });
  document.body.append(o); activeModal = o;
  (o.querySelector('[autofocus]') || o.querySelector('input,button'))?.focus();
  return o;
}
function closeModal() { if (activeModal) { activeModal.remove(); activeModal = null; } }

// ---------- charts (inline SVG) ----------
const niceMax = (m) => { const p = 10 ** Math.floor(Math.log10(Math.max(m, 1))); const f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
function chart({ labels, sent = [], opens = [], clicks = [], height = 210, label }) {
  const n = labels.length; if (!n) return '';
  const W = 720, H = height, L = 40, R = 10, T = 10, B = 26;
  const max = niceMax(Math.max(1, ...sent, ...opens, ...clicks));
  const x = (i) => L + (n === 1 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const bw = Math.max(3, Math.min(26, (W - L - R) / n * 0.6));
  const grid = [0, 1, 2, 3, 4].map((k) => { const v = max * k / 4; return `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; }).join('');
  const bars = sent.map((v, i) => v ? `<rect class="b-sent" x="${x(i) - bw / 2}" y="${y(v)}" width="${bw}" height="${H - B - y(v)}"><title>${esc(labels[i])}: ${num(v)} sent</title></rect>` : '').join('');
  const line = (arr, cls, name) => arr.some(Boolean) || n === 1 ? `<polyline class="${'l-' + cls}" points="${arr.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>` + arr.map((v, i) => `<circle class="d-${cls}" cx="${x(i)}" cy="${y(v)}" r="3.5"><title>${esc(labels[i])}: ${num(v)} ${name}</title></circle>`).join('') : '';
  const xl = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}">${esc(labels[i])}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>${grid}${bars}${line(opens, 'open', 'opens')}${line(clicks, 'click', 'clicks')}${xl}</svg>
  <div class="legend">${sent.length ? '<span><i style="background:var(--track);border:1px solid var(--line)"></i>Sent</span>' : ''}<span><i style="background:var(--teal)"></i>Opens</span><span><i style="background:var(--amber)"></i>Clicks</span></div>`;
}

// ---------- auth screen ----------
function authView(mode = 'login') {
  $('#app').innerHTML = `<div class="auth"><aside class="hero"><svg class="logo" viewBox="0 0 700 150" role="img" aria-label="HiringArrow"><defs><linearGradient id="lgH" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16324f"/><stop offset="1" stop-color="#5b7391"/></linearGradient><linearGradient id="lgA" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb347"/><stop offset="1" stop-color="#ff6a00"/></linearGradient><linearGradient id="lgS" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1f8fff"/><stop offset="1" stop-color="#6cc4ff"/></linearGradient></defs><g transform="translate(12 8) skewX(-10)"><path class="lg-h" d="M10 30 H34 V70 H66 V30 H90 V130 H66 V92 H34 V130 H10 Z" fill="url(#lgH)"/><path class="lg-a" fill-rule="evenodd" d="M96 130 L130 30 H156 L190 130 H165 L159 110 H127 L121 130 Z M133 90 H153 L143 58 Z" fill="url(#lgA)"/><path class="lg-sw" pathLength="100" d="M2 118 C30 168 150 160 206 76" fill="none" stroke="url(#lgS)" stroke-width="9" stroke-linecap="round"/><g class="lg-ar"><path d="M168 74 L206 26" stroke="url(#lgA)" stroke-width="9" stroke-linecap="round" fill="none"/><polygon points="222,6 216,35 194,17" fill="#ff7a00"/></g></g><text class="lg-wm" x="256" y="108" font-size="62" font-weight="800" font-style="italic" font-family="Segoe UI,Arial,sans-serif"><tspan fill="#1f5fa8">Hiring</tspan><tspan fill="#ff7a00">Arrow</tspan></text></svg><span class="pill">For recruiters, vendors and bulk senders</span><div class="big">Email your vendor network. <em>Pay only when you send.</em></div><div class="aud"><input type="radio" name="aud" id="aud1" checked><label for="aud1">I'm a recruiter</label><input type="radio" name="aud" id="aud2"><label for="aud2">I'm a vendor</label><input type="radio" name="aud" id="aud3"><label for="aud3">I send bulk email</label><div class="pane p1"><div class="who">Your vendor network, in one place.</div><div class="steps"><div class="step"><i>1</i><b>Import your vendors</b><span>Add the contacts who agreed to hear from you.</span></div><div class="step"><i>2</i><b>Explore Consultant Profiles</b><span>Check consultant profiles for free.</span></div><div class="step"><i>3</i><b>Send</b><span>Pay only for the emails you send.</span></div></div><div class="out">Free to check. Pay to send.</div></div><div class="pane p2"><div class="who">Put your hotlist in front of recruiters.</div><div class="steps"><div class="step"><i>1</i><b>Upload your hotlist</b><span>Your latest hotlist, ready to send.</span></div><div class="step"><i>2</i><b>Upload resumes</b><span>Profile checks are free.</span></div><div class="step"><i>3</i><b>Send to recruiters</b><span>Replies land in your inbox.</span></div></div><div class="out">Specific emails get read.</div></div><div class="pane p3"><div class="who">Send big lists without overpaying.</div><div class="steps"><div class="step"><i>1</i><b>Pick a plan</b><span>Monthly sends are included.</span></div><div class="step"><i>2</i><b>Import your list</b><span>Unsubscribes and bounces are skipped.</span></div><div class="step"><i>3</i><b>Add credits if you need more</b><span>Only for the extra sends.</span></div></div><div class="out">Pay for what you send.</div></div></div></aside><h1>HiringArrow</h1><p class="muted">Send email to people who asked for it, and land in the inbox.</p>
  <div class="panel"><div class="tabs"><button data-mode="login" class="${mode === 'login' ? 'on' : ''}">Log in</button><button data-mode="signup" class="${mode === 'signup' ? 'on' : ''}">Create account</button></div>
  ${socialButtons()}<form data-form="auth" data-mode="${mode}">
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Password<input name="password" type="password" required minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"></label>
    <button>${mode === 'login' ? 'Log in' : 'Create account'}</button></form>${mode === 'login' ? '<p class="small"><a href="#" data-act="forgot">Forgot password?</a></p>' : ''}</div></div>`;
}

// ---------- shell ----------
const NAV = [['overview', 'Overview'], ['feed', 'Feed'], ['me', 'My profile'], ['campaigns', 'Campaigns'], ['automations', 'Automatic emails'], ['contacts', 'Contacts'], ['consultants', 'Consultants'], ['domains', 'Email domain'], ['plan', 'Plan'], ['settings', 'Settings']];
const OWNER_PAGES = ['domains', 'plan', 'settings'];
const ICONS = {
  feed: 'M4 5h16M4 12h16M4 19h10',
  me: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',
  overview: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  campaigns: 'M3 11l18-8-8 18-2-8z',
  automations: 'M13 2L4 14h7l-1 8 9-12h-7z',
  contacts: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21a7 7 0 0114 0M16 4a4 4 0 010 7M18 14a7 7 0 014 7',
  consultants: 'M4 7h16v13H4zM9 7V4h6v3M4 12h16',
  domains: 'M3 5h18v14H3zM3 6l9 7 9-7',
  plan: 'M3 6h18v12H3zM3 10h18',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}"/></svg>`;
const isMember = () => me?.role === 'member';
async function shell(route, html) {
  const pages = NAV.filter(([k]) => !isMember() || !OWNER_PAGES.includes(k));
  const link = ([k, l]) => `<a href="#/${k}" class="${route === k ? 'on' : ''}" ${route === k ? 'aria-current="page"' : ''}>${icon(k)}<span>${l}</span></a>`;
  $('#app').innerHTML = `<div class="shell"><nav class="rail" aria-label="Main"><div class="brand">HiringArrow</div>
    ${pages.filter(([k]) => !OWNER_PAGES.includes(k)).map(link).join('')}
    <details class="more"><summary class="${OWNER_PAGES.includes(route) ? 'on' : ''}">${icon('settings')}<span>More</span></summary><div class="menu">
    ${pages.filter(([k]) => OWNER_PAGES.includes(k)).map(link).join('')}
    <div class="tools"><button class="ghost small" data-act="palette">Search &amp; jump <span class="kbd">Ctrl K</span></button>
    <button class="ghost small" data-act="theme">${getTheme() === 'dark' ? 'Light mode' : 'Dark mode'}</button></div>
    <div class="who">${esc(me.name)}<br>${esc(me.email)}</div><button class="ghost" data-act="logout">Log out</button></div></details></nav>
    <main id="main">${html}</main></div>`;
}
const skeleton = () => { const m = $('#main'); if (m) m.innerHTML = '<div class="skeleton" aria-busy="true"><i></i><i></i><i></i></div>'; };

// ---------- overview ----------
function meter(label, value, limit, fmt, hint) {
  const ratio = limit ? value / limit : 0;
  const cls = ratio >= 1 ? 'bad' : ratio >= 0.5 ? 'warn' : '';
  return `<div class="meter"><div><b>${label}</b> <span class="muted">${hint || ''}</span></div>
    <div class="track"><i class="${cls}" style="width:${Math.min(100, ratio * 100)}%"></i></div>
    <div class="lim"><span>${fmt(value)}</span><span>limit ${fmt(limit)}</span></div></div>`;
}
function checklist(c) {
  const steps = [
    [c.has_domain, 'Add your company email domain', '#/domains', 'Example: yourcompany.com. People will see your own address, like hr@yourcompany.com.'],
    [c.domain_verified, 'Prove the domain is yours', '#/domains', 'Copy 4 records into your domain provider, then press Check. Without this, mail goes to spam.'],
    [c.has_contacts, 'Import your contacts', '#/contacts', 'Upload a CSV or Excel file with people who agreed to hear from you.'],
    [c.has_campaign, 'Create your first email', '#/campaigns/new', 'Pick a template and edit it.'],
    [c.has_sent, 'Send it', '#/campaigns', 'Send a test to yourself first.'],
  ];
  if (isMember()) return '';   // setup steps are the owner's job
  // With a Hiringarrow sending address, own-domain setup is optional, so it is not a step.
  if (me.managed_sender) steps.splice(0, 2);
  const done = steps.filter((s) => s[0]).length;
  if (done === steps.length) return '';
  return `<div class="panel"><h2>Get ready to send <span class="muted" style="font-weight:400">· ${done} of ${steps.length} done</span></h2><div class="progress"><i style="width:${100 * done / steps.length}%"></i></div>
  ${(() => { const n = steps.find((x) => !x[0]); return n ? `<a class="btn nextstep" href="${n[2]}">Next: ${esc(n[1])} →</a>` : ''; })()}
  <ul class="todo">${steps.map(([ok, t, href, d]) => `<li class="${ok ? 'done' : ''}"><span class="tick" aria-hidden="true">${ok ? '✓' : ''}</span><span class="t">${ok ? esc(t) : `<a href="${href}">${esc(t)}</a>`}</span>${ok ? '' : `<span class="muted small">${esc(d)}</span>`}</li>`).join('')}</ul>${me.managed_sender && !c.domain_verified ? '<p class="muted small" style="margin:10px 0 0">Optional: <a href="#/domains">send from your own company address</a>.</p>' : ''}</div>`;
}
function dashPanels(d) {
  const bv = d.contacts.by_verification || {}, st = d.contacts.by_status || {};
  const vTotal = Object.values(bv).reduce((a, n) => a + n, 0);
  const order = ['valid', 'unknown', 'risky', 'disposable', 'invalid'];
  const keys = [...order.filter((k) => k in bv), ...Object.keys(bv).filter((k) => !order.includes(k))];
  const stat = (l, v) => `<div class="meter"><div><b>${esc(l)}</b></div><div style="font-size:26px;font-weight:700">${num(v || 0)}</div></div>`;
  const tick = (ok) => ok ? '<span style="color:#1a8f4c">✓</span>' : '<span style="color:#c0392b">✗</span>';
  const ver = vTotal ? `<div class="funnel">${keys.map((k) => `<div class="fr"><span>${esc(k)}</span><div class="bar"><i style="width:${Math.max(pct(bv[k], vTotal), bv[k] ? 1 : 0)}%"></i></div><span><b>${num(bv[k])}</b> <span class="muted">${pct(bv[k], vTotal).toFixed(1)}%</span></span></div>`).join('')}</div>`
    : '<p class="muted">No subscribed contacts yet.</p>';
  const unknown = bv.unknown || 0;
  return `<div class="panel"><h2>Contacts</h2>
    <div class="meters" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px">${stat('Total', d.contacts.total)}${stat('Subscribed', st.subscribed)}${stat('Unsubscribed', st.unsubscribed)}${stat('Bounced', st.bounced)}${stat('Complained', st.complained)}</div>
    <h3 style="margin-top:18px">Email verification</h3>${ver}
    ${unknown ? `<p class="muted">${num(unknown)} contacts are not verified yet. <a href="#/contacts">Verify contacts</a></p>` : ''}</div>
  ${isMember() ? '' : `<div class="panel"><h2>Your plan <span class="muted" style="font-weight:400">· ${esc(d.plan.name)}</span></h2>
    <div class="meters">${meter('Contacts', d.contacts.total, d.plan.max_contacts, num, '')}${meter('Sending domains', d.domains.length, d.plan.max_domains, num, '')}${meter('Monthly emails', d.usage.month.used, d.usage.month.limit || d.plan.monthly_emails, num, '')}</div>
    <p class="muted">API keys: <b>${num(d.api_keys)}</b> · <a href="#/plan">Change plan</a></p></div>
  <div class="panel"><h2>Sending domains</h2>${d.domains.length ? `<div class="tablewrap"><table><thead><tr><th>Domain</th><th>SPF</th><th>DKIM</th><th>DMARC</th><th>Status</th></tr></thead><tbody>
    ${d.domains.map((x) => `<tr><td>${esc(x.domain)}</td><td>${tick(x.spf)}</td><td>${tick(x.dkim)}</td><td>${tick(x.dmarc)}</td><td>${x.verified ? 'Verified' : '<a href="#/domains">Finish setup</a>'}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">No domain yet. <a href="#/domains">Add your sending domain</a></p>'}</div>`}
  ${d.lists.length ? `<div class="panel"><h2>Lists</h2><div class="tablewrap"><table><thead><tr><th>List</th><th class="n">Subscribers</th></tr></thead><tbody>${d.lists.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${num(x.subscribers)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
}async function overview() {
  const [s, camps, dash] = await Promise.all([api('/stats'), api('/campaigns'), api('/dashboard')]);
  const rows = [['Sent', s.sent, 100], ['Delivered', s.delivered, pct(s.delivered, s.sent)], ['Opened', s.opens, pct(s.opens, s.sent)], ['Clicked', s.clicks, pct(s.clicks, s.sent)]];
  const cr = pct(s.complained, s.sent) / 100, br = pct(s.bounced, s.sent) / 100;
  const banner = me.status === 'review' ? `<div class="banner"><b>Your account is under review.</b> You can build campaigns and send test emails to yourself. Sending to contacts unlocks once we approve your account.</div>`
    : (['suspended', 'paused'].includes(me.status) ? '<div class="banner bad"><b>Sending is switched off for your account.</b> Contact support.</div>' : '');
  const pctFmt = (v) => (v * 100).toFixed(2) + '%';
  const labels = s.series.map((d) => new Date(d.day + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
  const tiles = s.sent ? `<div class="ov-tiles">${rows.map(([l, v, p], i) => `<div class="panel ov-tile"><span class="muted">${l}</span><b>${num(v)}</b><span class="muted small">${i ? p.toFixed(1) + '% of sent' : 'emails'}</span></div>`).join('')}</div>`
    : '<div class="panel"><p class="muted">Nothing sent yet. Add contacts, then create your first email.</p></div>';
  const atRisk = s.sent && (cr >= s.circuit.complaintRate * 0.5 || br >= s.circuit.bounceRate * 0.5);
  const health = atRisk ? `<div class="banner bad"><b>Check your list.</b> Spam complaints ${pctFmt(cr)}, bounces ${pctFmt(br)}. Sending can be paused if these keep rising. See More details below.</div>` : '';
  await shell('overview', `<div class="head"><div><h1>Overview</h1><p class="muted">Last 30 days</p></div><a class="btn" href="#/campaigns/new" style="text-decoration:none">New campaign</a></div>${banner}${health}${checklist(s.checklist)}
  ${tiles}
  ${camps.length ? `<div class="panel"><h2>Recent campaigns</h2>${campaignTable(camps.slice(0, 5))}</div>` : ''}
  <details class="ov-more"><summary>More details: chart, sender health, contacts, plan, domains</summary>
  ${s.series.some((d) => d.sent || d.opens || d.clicks) ? `<div class="panel"><h2>Last 14 days</h2>${chart({ labels, sent: s.series.map((d) => d.sent), opens: s.series.map((d) => d.opens), clicks: s.series.map((d) => d.clicks), label: 'Emails sent, opens and clicks per day for the last 14 days' })}</div>` : ''}
  <div class="panel"><h2>Sender health</h2><p class="muted">Gmail and Yahoo start filtering you to spam when complaints pass 0.3%. We pause a campaign at 0.1%.</p>
    <div class="meters">${meter('Spam complaints', cr, s.circuit.complaintRate, pctFmt, 'of sent')}${meter('Bounces', br, s.circuit.bounceRate, pctFmt, 'of sent')}
    ${meter('Sent today', s.day.used, s.day.limit || s.day.used || 1, num, s.day.limit ? '' : '(no daily cap)')}${meter('Sent this month', s.month.used, s.month.limit, num, '')}</div></div>
  ${dashPanels(dash)}</details>`);
}
const statusLabel = (c) => c.status === 'scheduled' ? `scheduled · ${whenTime(c.scheduled_at)}` : c.status.replace('_', ' ');
function campaignTable(camps) {
  return `<div class="tablewrap"><table><thead><tr><th>Campaign</th><th>Status</th><th class="n">Sent</th><th class="n">Opens</th><th class="n">Clicks</th><th class="n">Bounced</th><th></th></tr></thead><tbody>
  ${camps.map((c) => `<tr><td><a href="#/campaigns/${c.id}">${esc(c.name)}</a><br><span class="muted">${esc(c.subject)}</span></td><td><span class="badge ${esc(c.status)}">${esc(statusLabel(c))}</span></td>
  <td class="n">${num(c.sent)}${c.queued ? `<br><span class="muted">${num(c.queued)} waiting</span>` : ''}</td><td class="n">${num(c.opens)}<br><span class="muted">${rate(c.opens, c.sent)}</span></td><td class="n">${num(c.clicks)}<br><span class="muted">${rate(c.clicks, c.sent)}</span></td><td class="n">${num(c.bounced)}</td>
  <td class="n">${c.status === 'sending' ? `<button class="small ghost" data-act="pause" data-id="${c.id}">Pause</button>` : c.status === 'paused' ? `<button class="small" data-act="resume" data-id="${c.id}">Resume</button>` : ''}
  <button class="small ghost" data-act="dupe" data-id="${c.id}" title="Make a copy">Copy</button></td></tr>`).join('')}</tbody></table></div>`;
}

// ---------- campaigns list ----------
async function campaigns() {
  const camps = await api('/campaigns');
  await shell('campaigns', `<div class="head"><div><h1>Campaigns</h1></div><a class="btn" href="#/campaigns/new" style="text-decoration:none">New campaign</a></div>
  <div class="panel">${camps.length ? campaignTable(camps) : '<p>No campaigns yet. Create one to send your first email.</p><a class="btn" href="#/campaigns/new" style="text-decoration:none">Create a campaign</a>'}</div>`);
}

// ---------- campaign report ----------
async function campaignReport(id) {
  const r = await api(`/campaigns/${id}/report`);
  const { campaign: c, totals: t, variants: v, timeline: tl, links, domains: dm } = r;
  const delivered = t.sent - t.bounced;
  const sentOrQueued = t.sent || 0;
  const labels = tl.map((p) => new Date(p.t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric' }));
  const ab = v.length > 1 ? (() => {
    const best = [...v].sort((a, b) => rate2(b) - rate2(a))[0];
    function rate2(x) { return x.sent ? x.opens / x.sent : 0; }
    return `<div class="panel"><h2>Subject line test</h2><div class="tablewrap"><table><thead><tr><th>Version</th><th>Subject</th><th class="n">Sent</th><th class="n">Opens</th><th class="n">Open rate</th><th class="n">Clicks</th></tr></thead><tbody>
      ${v.map((x) => `<tr><td><b>${x.variant}</b></td><td>${esc(x.variant === 'B' ? c.subject_b : c.subject)}</td><td class="n">${num(x.sent)}</td><td class="n">${num(x.opens)}</td><td class="n ${x === best && best.sent > 20 ? 'win' : ''}">${rate(x.opens, x.sent)}${x === best && best.sent > 20 ? ' ▲' : ''}</td><td class="n">${num(x.clicks)}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">${Math.min(...v.map((x) => x.sent)) < 100 ? 'Small groups can mislead. Wait for a few hundred sends per version before you trust the difference.' : 'Use the winning style for your next campaign.'}</p></div>`;
  })() : '';
  const maxClicks = Math.max(1, ...links.map((l) => l.clicks));
  const actions = [
    c.status === 'sending' ? `<button class="ghost" data-act="pause" data-id="${c.id}">Pause</button>` : '',
    c.status === 'paused' ? `<button data-act="resume" data-id="${c.id}">Resume</button>` : '',
    c.status === 'scheduled' ? `<button class="ghost" data-act="unschedule" data-id="${c.id}">Cancel schedule</button>` : '',
    ['sending', 'done'].includes(c.status) ? `<button class="ghost" data-act="send-new" data-id="${c.id}">Send to new contacts</button>` : '',
    `<button class="ghost" data-act="dupe" data-id="${c.id}">Make a copy</button>`,
  ].join('');
  await shell('campaigns', `<div class="head"><div><p class="small"><a href="#/campaigns">← All campaigns</a></p><h1>${esc(c.name)}</h1><p class="muted" style="margin:0">${esc(c.subject)}${c.subject_b ? ` <span class="muted">/ ${esc(c.subject_b)}</span>` : ''}</p>
    <span class="badge ${esc(c.status)}">${esc(statusLabel(c))}</span>${t.queued ? ` <span class="muted small">${num(t.queued)} still sending…</span>` : ''}</div><div class="actions">${actions}</div></div>
  <div class="ribbon"><div><b>${num(t.sent)}</b><span>Sent</span></div><div><b>${num(delivered)}</b><span>Delivered · ${rate(delivered, t.sent)}</span></div><div><b>${num(t.opens)}</b><span>Opened · ${rate(t.opens, t.sent)}</span></div><div><b>${num(t.clicks)}</b><span>Clicked · ${rate(t.clicks, t.sent)}</span></div><div><b>${num(t.unsubs)}</b><span>Unsubscribed</span></div><div class="${t.bounced ? 'bad' : ''}"><b>${num(t.bounced)}</b><span>Bounced · ${rate(t.bounced, t.sent)}</span></div><div class="${t.complained ? 'bad' : ''}"><b>${num(t.complained)}</b><span>Complaints</span></div></div>
  ${timelineOk(tl) ? `<div class="panel"><h2>Activity by hour</h2>${chart({ labels, sent: tl.map((p) => p.sent), opens: tl.map((p) => p.opens), clicks: tl.map((p) => p.clicks), label: 'Sent, opens and clicks per hour for this campaign' })}
    ${r.proxy_opens ? `<p class="muted small" style="margin-top:10px">${num(r.proxy_opens)} opens came through mail-provider image proxies. Open rates are approximate; clicks are the more reliable signal.</p>` : ''}</div>` : (sentOrQueued ? '<div class="panel"><p class="muted">Opens and clicks will appear here as people read the email.</p></div>' : '')}
  ${ab}
  <div class="two"><div class="panel"><h2>Top links</h2>${links.length ? links.map((l) => `<div class="hbar"><div><div class="u" title="${esc(l.url)}">${esc(l.url.replace(/^https?:\/\//, ''))}</div><div class="t"><i style="width:${100 * l.clicks / maxClicks}%"></i></div></div><b class="n">${num(l.clicks)}</b></div>`).join('') : '<p class="muted">No clicks yet.</p>'}</div>
  <div class="panel"><h2>By mailbox provider</h2>${dm.length ? `<table><thead><tr><th>Domain</th><th class="n">Sent</th><th class="n">Opens</th><th class="n">Bounced</th></tr></thead><tbody>${dm.map((d) => `<tr><td>${esc(d.domain)}</td><td class="n">${num(d.sent)}</td><td class="n">${rate(d.opens, d.sent)}</td><td class="n ${d.bounced / d.sent > 0.05 ? 'win' : ''}" style="${d.bounced / d.sent > 0.05 ? 'color:var(--red)' : ''}">${num(d.bounced)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing sent yet.</p>'}</div></div>`);
  if (c.status === 'sending' || t.queued) render.refresh = setTimeout(() => { if (location.hash === `#/campaigns/${id}`) render(); }, 5000);
}
const timelineOk = (tl) => tl.length > 0;

// ---------- campaign editor ----------
const SAMPLE_FIELDS = { first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com' };
const personalise = (html) => html.replace(/{{\s*unsubscribe_url\s*}}/gi, '#').replace(/{{\s*postal_address\s*}}/gi, 'Your address').replace(/{{\s*([a-z0-9_]+)\s*(?:\|\s*([^}]*?))?\s*}}/gi, (m, k, d) => SAMPLE_FIELDS[k.toLowerCase()] ?? (d || ''));
const RULE_DEFS = {
  engaged_within: ['Engaged in the last … days', 'number', '30'], inactive_for: ['Not engaged for … days', 'number', '90'], added_within: ['Added in the last … days', 'number', '7'],
  tag_has: ['Has tag', 'text', 'vip'], tag_not: ['Does not have tag', 'text', 'vip'], domain_is: ['Email domain is', 'text', 'gmail.com'],
  custom_equals: ['Field equals', 'text', 'city=Delhi'], custom_contains: ['Field contains', 'text', 'city=del'],
  opened_campaign: ['Opened campaign', 'campaign'], clicked_campaign: ['Clicked in campaign', 'campaign'], not_opened_campaign: ['Got campaign but did not open it', 'campaign'],
};
const SPAMMY = ['free', 'act now', 'winner', 'urgent', 'guaranteed', 'click here', 'buy now', '100%', 'cash', 'limited time'];
function subjectTip(s) {
  s = String(s || '').trim(); if (!s) return ['', ''];
  const lower = s.toLowerCase(), letters = s.replace(/[^a-z]/gi, '');
  if (letters.length > 6 && s.replace(/[^A-Z]/g, '').length / letters.length > 0.6) return ['warn', 'Too many capital letters. It looks like shouting and triggers spam filters.'];
  if ((s.match(/!/g) || []).length > 1) return ['warn', 'Several exclamation marks hurt delivery. Keep one at most.'];
  const hit = SPAMMY.find((w) => lower.includes(w)); if (hit) return ['warn', `"${hit}" often triggers spam filters.`];
  if (s.length > 70) return ['warn', `${s.length} characters. Phones show about 40, so put the key words first.`];
  if (s.length < 15) return ['warn', 'Very short. A little context helps people open it.'];
  return ['ok', `${s.length} characters. Good length.`];
}

const ed = { id: null, status: 'draft', html: '', mode: 'design', builder: null, seg: { match: 'all', rules: [] }, dirty: false, codeDirty: false, camps: [], countTimer: null, autosave: null };

async function campaignEditor(id) {
  const [lists, domains, c, camps] = await Promise.all([api('/lists'), api('/domains'), id === 'new' ? null : api('/campaigns/' + id), api('/campaigns')]);
  const v = c || { name: 'Untitled campaign', subject: '', subject_b: null, ab_split: 50, preheader: '', from_name: me.name, from_email: '', reply_to: '', list_id: '', html: newDesign('newsletter'), segment: null, status: 'draft' };
  Object.assign(ed, { id: c ? c.id : null, status: v.status, html: v.html, mode: 'design', builder: null, seg: v.segment ? JSON.parse(JSON.stringify(v.segment)) : { match: 'all', rules: [] }, dirty: false, codeDirty: false, camps: camps.filter((x) => x.id !== (c && c.id)) });
  const abOn = !!v.subject_b;
  // No verified domain yet: start a new campaign on the ready-made address, so it can be sent without DNS work.
  if (!c && me.managed_sender && !domains.some((d) => d.verified_at)) Object.assign(v, { from_email: me.managed_sender, reply_to: me.email });
  await shell('campaigns', `<form id="cform" data-form="campaign" autocomplete="off">
  <div class="sticky-actions"><div><input class="title-input" name="name" value="${esc(v.name)}" aria-label="Campaign name" required> ${c ? `<span class="badge ${esc(v.status)}">${esc(v.status.replace('_', ' '))}</span>` : ''} <span class="muted small" id="dirty"></span></div>
    <div class="actions">${aiButton()}<button type="button" class="ghost" data-act="ed-save">Save</button><button type="button" class="ghost" data-act="ed-test">Send test to me</button><button type="button" data-act="ed-send">Review &amp; send</button></div></div>
  <div class="panel"><div class="step"><b>1</b><h2>Sender</h2></div>
    <div class="row"><label>From name<input name="from_name" value="${esc(v.from_name)}" required></label>
    <label>From email<input name="from_email" type="email" value="${esc(v.from_email)}" required placeholder="news@yourdomain.com" list="doms"></label></div>
    ${me.managed_sender ? `<div class="row"><div><button type="button" class="ghost small" data-act="use-managed">Use Hiringarrow sending address</button> <span class="muted small">No DNS setup needed. Replies come to your own inbox (Reply-To).</span></div></div>` : ''}
    <div class="row"><label>Reply-To (optional)<input name="reply_to" type="email" value="${esc(v.reply_to || '')}" placeholder="you@yourcompany.com"><span class="muted small">Where replies go. Leave empty to use the From email. Required when you use a Hiringarrow sending address.</span></label></div>
    <datalist id="doms">${domains.map((d) => `<option value="hello@${esc(d.domain)}">`).join('')}</datalist>
    </div><div class="panel"><div class="step"><b>2</b><h2>Subject and preview</h2></div><label>Subject line<input name="subject" value="${esc(v.subject)}" required maxlength="150" placeholder="What is in it for the reader?"></label><div class="tip" id="tip"></div>
    <label style="display:flex;gap:10px;align-items:center;font-weight:400"><input type="checkbox" id="ab" style="width:auto;margin:0" ${abOn ? 'checked' : ''}> Test two subject lines against each other</label>
    <div id="abbox" ${abOn ? '' : 'hidden'} style="margin:10px 0 0"><label>Subject line B<input name="subject_b" value="${esc(v.subject_b || '')}" maxlength="150"></label>
      <label>Version B goes to <b id="splitv">${v.ab_split}</b>% of people<input type="range" name="ab_split" min="10" max="90" step="5" value="${v.ab_split}"></label></div>
    <label>Preview text <span class="muted">(grey text after the subject in the inbox)</span><input name="preheader" value="${esc(v.preheader || '')}" maxlength="200"></label>
    <div class="inbox" id="inbox" aria-label="Inbox preview"></div></div>
  <div class="panel"><div class="step"><b>3</b><h2>Audience</h2></div>
    <div class="row"><label>Send to<select name="list_id"><option value="">All subscribed contacts</option>${lists.map((l) => `<option value="${l.id}" ${v.list_id === l.id ? 'selected' : ''}>${esc(l.name)} (${num(l.subscribers)})</option>`).join('')}</select></label></div>
    <div id="seg"></div><div class="count" id="count" aria-live="polite"></div>
    <label style="display:flex;gap:10px;align-items:flex-start;font-weight:400;margin-top:16px"><input type="checkbox" name="send_time_opt" style="width:auto;margin:4px 0 0" ${v.send_time_opt ? 'checked' : ''}><span><b>Smart send time.</b> Deliver to each person around the hour they usually open email (needs 3 earlier opens; everyone else gets it right away). Delivery can take up to 24 hours.</span></label></div>
  <div class="panel"><div class="step"><b>4</b><h2>Design</h2></div>
    <div class="modes" role="tablist"><button type="button" role="tab" data-act="mode" data-m="design" class="on">Design</button><button type="button" role="tab" data-act="mode" data-m="preview">Preview</button><button type="button" role="tab" data-act="mode" data-m="code">HTML code</button><span class="sp"></span>
      <span class="device" id="device" hidden><button type="button" class="small ghost" data-act="device" data-d="desktop">Desktop</button><button type="button" class="small ghost" data-act="device" data-d="mobile">Phone</button></span></div>
    <div id="m-design"></div>
    <div id="m-preview" hidden><div class="frame-wrap" id="fw"><iframe sandbox title="Email preview"></iframe></div></div>
    <div id="m-code" hidden><label>Raw HTML <span class="muted">Editing here replaces the visual design. Use {{first_name | there}} to personalise.</span><textarea id="code" style="min-height:360px"></textarea></label></div></div></form>`);
  renderSeg(); updateTip(); updateInbox(); refreshCount(true); mountDesign(); setDirty(false);
  clearInterval(ed.autosave);
  ed.autosave = setInterval(() => { if (ed.dirty && ed.id && ['draft', 'preflight_failed'].includes(ed.status) && !activeModal) saveCampaign(true).catch(() => {}); }, 30000);
}
const form = () => $('#cform')?.elements;
const setDirty = (d) => { ed.dirty = d; const e = $('#dirty'); if (e) e.textContent = d ? 'Unsaved changes' : (ed.id ? 'Saved' : ''); };
function collect() {
  const f = form(), ab = $('#ab').checked;
  return { name: f.name.value, subject: f.subject.value, subject_b: ab ? f.subject_b.value : '', ab_split: +f.ab_split.value, preheader: f.preheader.value, from_name: f.from_name.value, from_email: f.from_email.value, reply_to: f.reply_to.value,
    list_id: f.list_id.value || null, segment: ed.seg.rules.length ? ed.seg : null, html: ed.html, send_time_opt: f.send_time_opt.checked };
}
function updateTip() { const f = form(); const [cls, msg] = subjectTip(f.subject.value); const t = $('#tip'); t.className = 'tip ' + cls; t.textContent = msg; }
function updateInbox() {
  const f = form(); const b = $('#ab').checked && f.subject_b.value;
  $('#inbox').innerHTML = `<div class="f">${esc(f.from_name.value || 'Sender')}</div><div class="s"><b>${esc(f.subject.value || 'Your subject line')}</b> <span class="p">– ${esc(f.preheader.value || 'preview text appears here')}</span>${b ? `<br><b>${esc(b)}</b> <span class="p">– version B</span>` : ''}</div>`;
}
function renderSeg() {
  const rules = ed.seg.rules;
  $('#seg').innerHTML = `${rules.length ? `<p class="small" style="margin:6px 0">Send only to people who match <select data-seg-match style="display:inline;width:auto;margin:0 4px"><option value="all" ${ed.seg.match === 'all' ? 'selected' : ''}>all</option><option value="any" ${ed.seg.match === 'any' ? 'selected' : ''}>any</option></select> of these:</p>` : ''}
  ${rules.map((r, i) => { const d = RULE_DEFS[r.field]; return `<div class="seg-row"><select data-seg="field" data-i="${i}" aria-label="Condition">${Object.entries(RULE_DEFS).map(([k, x]) => `<option value="${k}" ${r.field === k ? 'selected' : ''}>${x[0]}</option>`).join('')}</select>
    ${d[1] === 'campaign' ? `<select data-seg="value" data-i="${i}" aria-label="Campaign"><option value="">Choose campaign…</option>${ed.camps.map((x) => `<option value="${x.id}" ${r.value === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : `<input data-seg="value" data-i="${i}" type="${d[1]}" value="${esc(r.value)}" placeholder="${esc(d[2])}" aria-label="Value">`}
    <button type="button" class="ghost danger" data-act="seg-del" data-i="${i}" aria-label="Remove condition">✕</button></div>`; }).join('')}
  <button type="button" class="ghost small" data-act="seg-add">+ Only some people…</button>`;
}
function refreshCount(now) {
  clearTimeout(ed.countTimer);
  ed.countTimer = setTimeout(async () => {
    const el = $('#count'); if (!el) return;
    try {
      const f = form();
      const complete = ed.seg.rules.filter((r) => String(r.value).trim());
      const r = await api('/audience/preview', { method: 'POST', body: { list_id: f.list_id.value || null, segment: complete.length ? { match: ed.seg.match, rules: complete } : null, campaign_id: ed.id && ['sending', 'done'].includes(ed.status) ? ed.id : null } });
      el.innerHTML = `<b>${num(r.count)}</b> <span>${r.count === 1 ? 'person' : 'people'} will receive this</span>${r.sample.length ? `<span class="muted small">e.g. ${r.sample.map(esc).join(', ')}</span>` : ''}${r.count ? '' : (complete.length || f.list_id.value)
        ? '<span class="small">Your list or conditions leave nobody. New contacts have not opened anything yet, so "Engaged in the last days" leaves them out. <button type="button" class="ghost small" data-act="seg-clear">Send to all subscribed contacts</button></span>'
        : '<span class="small">No subscribed contacts can receive this. <a href="#/contacts">Add contacts</a></span>'}`;
    } catch (e) { el.innerHTML = `<span class="muted small">${esc(e.message)}</span>`; }
  }, now ? 0 : 450);
}
function mountDesign() {
  const box = $('#m-design'); if (ed.builder) { ed.builder.destroy(); ed.builder = null; }
  ed.builderReady = false;
  if (hasDesign(ed.html)) {
    ed.builder = createBuilder(box, { html: ed.html, onChange: (h) => { if (ed.html !== h) { ed.html = h; if (ed.builderReady) setDirty(true); } } });
    ed.builderReady = true;
  } else {
    box.innerHTML = `<div class="banner"><b>This email uses custom HTML.</b> You can keep editing it in the HTML code tab, or start a visual design (this replaces the HTML).</div>
      <div class="actions">${Object.entries(TEMPLATES).map(([k, t]) => `<button type="button" class="ghost" data-act="start-design" data-tpl="${k}">Start with “${t.label}”</button>`).join('')}</div>`;
  }
}
function setMode(m) {
  if (m === 'design' && ed.mode === 'code' && ed.codeDirty) {
    if (hasDesign(ed.html) && !confirm('Your HTML edits will be replaced by the visual design. Continue?')) return;
    ed.codeDirty = false;
  }
  if (m === 'design' && ed.mode !== 'design') mountDesign();
  ed.mode = m;
  document.querySelectorAll('[data-act=mode]').forEach((b) => { const on = b.dataset.m === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  $('#m-design').hidden = m !== 'design'; $('#m-preview').hidden = m !== 'preview'; $('#m-code').hidden = m !== 'code'; $('#device').hidden = m !== 'preview';
  if (m === 'preview') $('#fw iframe').srcdoc = personalise(ed.html);
  if (m === 'code') $('#code').value = ed.html;
}
async function saveCampaign(quiet) {
  const body = collect();
  if (ed.id) await api('/campaigns/' + ed.id, { method: 'PUT', body });
  else { const r = await api('/campaigns', { method: 'POST', body }); ed.id = r.id; history.replaceState(null, '', '#/campaigns/' + r.id); }
  ed.status = 'draft'; setDirty(false); if (!quiet) toast('Saved.');
  return ed.id;
}
const issueList = (a, cls) => (a.length ? `<ul class="issues ${cls}">${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
const FIXES = [
  [/postal address/i, 'Open Settings, fill in “Postal address”, save, then come back and press Review again.', '#/settings', 'Open Settings'],
  [/under Domains first|not verified yet/i, 'Finish the email domain steps. Once every record shows “found”, come back.', '#/domains', 'Open Email domain'],
  [/free mailbox/i, 'Change the From address at the top of the editor to your company address, like hr@yourcompany.com.'],
  [/valid From address/i, 'Type a full address in the From box, like hr@yourcompany.com.'],
  [/subject line/i, 'Type a short subject in the Subject box at the top.'],
  [/fake “?"?Re:/i, 'Delete “Re:” or “Fwd:” from the start of the subject. Inboxes treat it as a trick.'],
  [/almost no text/i, 'Write at least 2 or 3 sentences. Emails made only of an image often go to spam.'],
  [/URL shorteners/i, 'Paste the full website link instead of the short one.'],
  [/Scripts, iframes/i, 'Open the Code tab and delete any script, iframe or form tags.'],
  [/Spam score/i, 'Fix the yellow items in this list first, then press Review again.'],
  [/Nobody matches/i, 'Import contacts, or loosen the filter you chose for this email.', '#/contacts', 'Open Contacts'],
];
const issueFix = (a, cls) => (a.length ? `<ul class="issues ${cls}">${a.map((x) => { const f = FIXES.find((y) => y[0].test(x)); return `<li>${esc(x)}${f ? `<span class="fix">How to fix: ${esc(f[1])}${f[2] ? ` <a href="${f[2]}" data-act="close">${esc(f[3])}</a>` : ''}</span>` : ''}</li>`; }).join('')}</ul>` : '');
async function reviewAndSend(btn) {
  if (needsSenderDetails()) return askSenderDetails(() => reviewAndSend(btn));
  await busy(btn, async () => {
    const id = await saveCampaign(true); const body = collect();
    const [pf, aud] = await Promise.all([api(`/campaigns/${id}/preflight`, { method: 'POST' }), api('/audience/preview', { method: 'POST', body: { list_id: body.list_id, segment: body.segment, campaign_id: null } })]);
    const blocked = pf.errors.length || !aud.count;
    const cap = me.status === 'review' ? `<p class="small muted">Your account is under review, so sending to contacts is locked until we approve it. You can still send yourself a test.</p>` : '';
    modal(`<h2>${blocked ? `Fix ${pf.errors.length + (aud.count ? 0 : 1)} ${pf.errors.length + (aud.count ? 0 : 1) === 1 ? 'thing' : 'things'} before sending` : `Send to ${num(aud.count)} ${aud.count === 1 ? 'person' : 'people'}?`}</h2>
      <dl class="sumline"><dt>From</dt><dd>${esc(body.from_name)} &lt;${esc(body.from_email)}&gt;</dd><dt>Subject</dt><dd>${esc(body.subject)}${body.subject_b ? `<br>${esc(body.subject_b)} <span class="muted">(version B, ${body.ab_split}%)</span>` : ''}</dd>
      <dt>Audience</dt><dd>${num(aud.count)} ${body.segment ? 'matching your conditions' : 'subscribed contacts'}</dd><dt>Spam score</dt><dd>${pf.score}/10 ${pf.score < 3 ? '· looks safe' : ''}</dd></dl>
      ${issueFix(aud.count ? [] : ['Nobody matches this audience yet.'], 'err')}${issueFix(pf.errors, 'err')}${issueFix(pf.warnings, 'warn')}${cap}
      ${blocked ? '<div class="actions"><button data-act="close">Back to editing</button></div>' : `<label style="margin-top:14px">Or schedule it for later<input type="datetime-local" id="when"></label>
      <div class="actions"><button class="ghost" data-act="close">Cancel</button><button class="ghost" data-act="do-schedule" data-id="${id}">Schedule</button><button data-act="do-send" data-id="${id}" autofocus>Send now</button></div>`}`);
  });
}

// ---------- contacts ----------
let cstate = { page: 1, status: '', q: '', verification: '' };
const VCOL = { valid: '#1a7f37', risky: '#b7791f', invalid: '#c62828', disposable: '#c62828', unknown: '#6b7280' };
const vBadge = (r) => { const v = r.verification || 'unknown'; const c = VCOL[v] || VCOL.unknown; return `<span class="badge" style="background:${c}1f;color:${c};border:1px solid ${c}55"${r.verification_reason ? ` title="${esc(r.verification_reason)}"` : ''}>${esc(v)}</span>`; };
const vNote = (r) => (r.verification_suggestion ? ` <span class="muted small">(did you mean ${esc(r.verification_suggestion)}?)</span>` : '');
async function verifyLoop(btn) {
  btn.disabled = true; const st = $('#vstatus'); let total = 0;
  try {
    for (let i = 0; i < 200; i++) {
      const r = await api('/contacts/verify', { method: 'POST' });
      total += r.verified || 0;
      if (st) st.textContent = `Verified ${num(total)}, ${num(r.remaining)} left...`;
      if (!r.remaining || !r.verified) break;
    }
    toast(`Verified ${num(total)} contacts.`);
  } catch (e) { if (!e.handled) toast(e.message, true); }
  btn.disabled = false; render();
}
async function contacts() {
  const qs = new URLSearchParams({ page: cstate.page, status: cstate.status, q: cstate.q, verification: cstate.verification });
  const [data, lists] = await Promise.all([api('/contacts?' + qs), api('/lists')]);
  await shell('contacts', `<div class="head"><div><h1>Contacts</h1><p class="muted">${num(data.total)} ${cstate.status || 'total'}</p></div><div class="actions"><span class="muted small" id="vstatus"></span><button type="button" class="ghost" data-act="verify-contacts">Verify contacts</button></div></div>
  <div class="panel"><h2>Add contacts</h2><p class="muted">Paste email addresses, or choose a file. Invalid, disposable and previously unsubscribed addresses are skipped.</p>
  <form data-form="import"><label>Paste email addresses<textarea name="pasted" rows="3" placeholder="one@company.com, two@company.com"></textarea></label>
  <div class="row"><label>Or choose a file (CSV, Excel, TXT, JSON, VCF)<input type="file" name="file" accept=".csv,.tsv,.txt,.xlsx,.xlsm,.json,.vcf,text/csv,text/plain"></label>
  <label>Add to list<select name="list_id"><option value="">No list</option>${lists.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label></div>
  <label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" name="consent" value="true" style="width:auto;margin-top:5px" required><span>These people agreed to receive email from me. I can show when and how they agreed.</span></label>
  <p class="muted small">A file needs an <code>email</code> column. <code>first_name</code>, <code>last_name</code> and <code>tags</code> are kept for personalisation and filtering.</p>
  <button>Add contacts</button><div id="imp" style="margin-top:12px"></div></form></div>
  <div class="panel"><h2>Tag a group</h2><p class="muted">Add a tag to everyone on a list. Tags can start journeys and drive filters.</p><form data-form="tagaud" class="actions"><select name="list_id" style="max-width:220px;margin:0"><option value="">All subscribed contacts</option>${lists.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select><input name="tag" placeholder="tag, e.g. vip" required style="max-width:200px;margin:0"><button class="ghost">Add tag</button></form></div>
  <div class="panel"><h2>Lists</h2>${lists.length ? `<div class="tablewrap"><table><thead><tr><th>List</th><th class="n">Subscribers</th><th>Public signup page (asks to confirm by email)</th></tr></thead><tbody>${lists.map((l) => `<tr><td>${esc(l.name)}</td><td class="n">${num(l.subscribers)}</td><td><code>${esc(l.subscribe_url)}</code></td></tr>`).join('')}</tbody></table></div>` : ''}
  <form data-form="list" class="actions" style="margin-top:12px"><input name="name" placeholder="New list name, e.g. Newsletter" required style="max-width:300px;margin:0"><button class="ghost">Create list</button></form></div>
  <div class="panel"><form data-form="cfilter" class="actions" style="margin-bottom:12px"><input name="q" value="${esc(cstate.q)}" placeholder="Search email or name" style="max-width:260px;margin:0">
  <select name="status" style="max-width:180px;margin:0"><option value="">Any status</option>${['subscribed', 'pending', 'unsubscribed', 'bounced', 'complained'].map((s) => `<option ${cstate.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select><select name="verification" style="max-width:180px;margin:0"><option value="">Any verification</option>${['valid', 'risky', 'invalid', 'disposable', 'unknown'].map((s) => `<option ${cstate.verification === s ? 'selected' : ''}>${s}</option>`).join('')}</select><button class="ghost">Filter</button></form>
  ${data.rows.length ? `<div class="tablewrap"><table><thead><tr><th>Email</th><th>Verification</th><th>Name</th><th>Tags</th><th>Status</th><th>Added</th><th></th></tr></thead><tbody>${data.rows.map((r) => `<tr><td>${esc(r.email)}${vNote(r)}</td><td>${vBadge(r)}</td><td>${esc([r.first_name, r.last_name].filter(Boolean).join(' '))}</td><td>${(r.tags || []).map((t) => `<span class="badge">${esc(t)}</span>`).join(' ')}</td><td><span class="badge ${esc(r.status)}">${esc(r.status)}</span></td><td>${when(r.created_at)}</td><td class="n"><button class="small danger" data-act="delcontact" data-id="${r.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>
  <div class="actions" style="margin-top:12px"><button class="ghost small" data-act="cpage" data-p="${cstate.page - 1}" ${cstate.page < 2 ? 'disabled' : ''}>Previous</button><span class="muted">Page ${data.page} of ${Math.max(1, Math.ceil(data.total / data.size))}</span><button class="ghost small" data-act="cpage" data-p="${cstate.page + 1}" ${data.page * data.size >= data.total ? 'disabled' : ''}>Next</button></div>` : '<p class="muted">No contacts match. Import a file above.</p>'}</div>`);
}

// ---------- domains ----------
const dnsRes = {};
// Plain-text DNS instructions the user can forward to whoever manages the domain.
const itNote = (d) => `Please add these DNS records for ${d.domain}:\n\n` + [d.ownership_record, ...(d.dkim_records || [])].map((r) => `Type: ${r.type}\nName: ${r.host}\nValue: ${r.value}`).join('\n\n');
async function domains() {
  const ds = await api('/domains');
  const st = (ok, known) => !known ? '<span class="badge pending">not checked yet</span>' : `<span class="badge ${ok ? 'ok' : 'no'}">${ok ? '✓ found' : 'not found yet'}</span>`;
  const cp = (v) => `<button type="button" class="small ghost" data-act="copy-text" data-v="${esc(v)}">Copy</button>`;
  const rec = (r, ok, known) => `<tr><td><code>${esc(r.type)}</code></td><td><code>${esc(r.host)}</code><br>${cp(r.host)}</td><td><code>${esc(r.value)}</code><br>${cp(r.value)}</td><td>${st(ok, known)}</td></tr>`;
  const ready = ds.filter((d) => d.verified_at), todo = ds.filter((d) => !d.verified_at);
  await shell('domains', `<div class="head"><div><h1>Your email domain</h1><p class="muted">People will see your own address (like hr@yourcompany.com), not ours. To keep it out of spam, prove you own the domain. It takes 3 steps.</p></div></div>
  ${me.managed_sender ? `<div class="panel"><h2>This step is optional</h2><p>You can send now from <code>${esc(me.managed_sender)}</code>. Replies come to your own inbox.</p><a class="btn" href="#/campaigns/new" style="text-decoration:none">Create an email</a></div>` : ''}
  ${ready.map((d) => `<div class="panel"><h2>✓ ${esc(d.domain)} is ready</h2><p>You can now send from any address at <b>${esc(d.domain)}</b>, for example <code>hr@${esc(d.domain)}</code>.</p>
  <div class="actions"><a class="btn" href="#/campaigns/new" style="text-decoration:none">Create an email</a><button class="small danger ghost" data-act="deldomain" data-id="${d.id}">Remove domain</button></div></div>`).join('')}
  <div class="panel"><h2>Step 1 · Add your domain</h2><p class="muted">Type the part after the @ in your company email. For hr@acmehire.com that is <b>acmehire.com</b>.</p>
  <form data-form="domain" class="actions" style="margin-top:8px"><input name="domain" placeholder="yourcompany.com" required style="max-width:280px;margin:0"><button>Add domain</button></form></div>
  ${todo.map((d) => { const r = dnsRes[d.id], known = !!r; return `<div class="panel"><h2>Step 2 · Add these 4 records for ${esc(d.domain)}</h2>
  <p>Open the website where you bought the domain (GoDaddy, Cloudflare, Hostinger, BigRock and so on), go to <b>DNS settings</b>, and add each row below. Use the Copy buttons. Changes can take 5 to 30 minutes.</p>
  <div class="tablewrap"><table class="dnsrec"><thead><tr><th>Type</th><th>Name / Host</th><th>Value</th><th>Status</th></tr></thead><tbody>${[rec(d.ownership_record, known && r.owner, known), ...(d.dkim_records || []).map((x) => rec(x, known && r.dkim, known))].join('')}</tbody></table></div>
  ${(d.dkim_records || []).length ? '' : '<p class="muted">3 more records (CNAME) will appear here after you press the button below once.</p>'}
  <p>Someone else manages your website? ${cp(itNote(d))} these instructions and send them to that person.</p>
  <h2 style="margin-top:16px">Step 3 · Check</h2><div class="actions"><button data-act="dnscheck" data-id="${d.id}">I added them. Check now</button><button class="small danger ghost" data-act="deldomain" data-id="${d.id}">Remove domain</button></div></div>`; }).join('')}
  <details class="panel"><summary>Advanced: better inbox placement (optional)</summary>
  <p>Add a <b>DMARC</b> record (TXT on <code>_dmarc.yourcompany.com</code>): <code>v=DMARC1; p=none; rua=mailto:dmarc@yourcompany.com</code>. After a few weeks of clean reports, change <code>p=none</code> to <code>p=quarantine</code>.</p></details>`);
}

// ---------- plan & settings ----------
async function plan() {
  const [plans, s] = await Promise.all([api('/plans'), api('/stats')]);
  await shell('plan', `<div class="head"><div><h1>Plan</h1><p class="muted">You have used ${num(s.month.used)} of ${num(s.month.limit)} emails this month.</p></div></div>
  <div class="plans">${plans.map((p) => `<div class="plan ${p.code === me.plan_code ? 'cur' : ''}"><b>${esc(p.name)}</b><div class="price">${p.price_inr ? '₹' + num(p.price_inr) : 'Free'}<span class="muted" style="font-size:.9rem;font-weight:400">${p.price_inr ? ' /month' : ''}</span></div>
  <p>${num(p.monthly_emails)} emails a month<br>${num(p.max_contacts)} contacts<br>${num(p.max_domains)} sending domain${p.max_domains > 1 ? 's' : ''}<br>${p.features.automation ? 'Journeys<br>' : ''}</p>
  ${p.code === me.plan_code ? '<span class="badge ok">Current plan</span>' : `<button data-act="subscribe" data-code="${p.code}">${p.price_inr ? 'Choose ' + esc(p.name) : 'Switch to Free'}</button>`}</div>`).join('')}</div>`);
}
// ---------- AI help ----------
const aiButton = () => '<button type="button" class="ghost" data-act="ai-open">✨ Writing help</button>';
const ai = { tab: 'subjects', busy: false, subjects: null, draft: null, segment: null, err: '' };
function aiRender() {
  const d = $('.dialog.ai'); if (!d) return;
  const tabs = [['subjects', 'Subject ideas'], ['draft', 'Write the email'], ['segment', 'Find my audience']];
  const f = form();
  d.innerHTML = `<h2>✨ Writing help</h2><p class="muted small" style="margin:-6px 0 10px">${me.ai_mode === 'model' ? 'Using your connected model.' : 'Built-in helper: free, works offline, and uses only what you type. It organises your words rather than inventing new ones.'}</p><div class="modes">${tabs.map(([k, l]) => `<button type="button" data-act="ai-tab" data-t="${k}" class="${ai.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  ${ai.err ? `<div class="banner bad">${esc(ai.err)}</div>` : ''}
  ${ai.tab === 'subjects' ? `<label>What is this email about?<textarea id="ai-brief" rows="3" style="min-height:70px;font:inherit">${esc(ai.brief ?? (f.name.value + (f.subject.value ? '. ' + f.subject.value : '')))}</textarea></label>
     <label>Tone<select id="ai-tone">${['friendly', 'professional', 'playful', 'urgent but honest', 'Hinglish, casual'].map((t) => `<option>${t}</option>`).join('')}</select></label>
     <button type="button" data-act="ai-go" ${ai.busy ? 'disabled' : ''}>${ai.busy ? 'Thinking…' : 'Suggest subject lines'}</button>
     ${ai.subjects ? `<ul class="ai-list">${ai.subjects.map((x, i) => `<li><div><b>${esc(x.text)}</b>${x.ok ? '' : `<br><span class="muted small">⚠ ${esc(x.note || 'May trigger spam filters')}</span>`}</div><div class="actions"><button type="button" class="small ghost" data-act="ai-subj" data-i="${i}" data-ab="a">Use</button><button type="button" class="small ghost" data-act="ai-subj" data-i="${i}" data-ab="b">Use as B</button></div></li>`).join('')}</ul>` : ''}` : ''}
  ${ai.tab === 'draft' ? `<label>Describe the email<textarea id="ai-brief" rows="4" style="min-height:90px;font:inherit" placeholder="e.g. Diwali sale on all kurtas, 20% off till Sunday, free delivery above ₹999">${esc(ai.brief ?? '')}</textarea></label>
     <div class="row"><label>Tone<select id="ai-tone">${['friendly', 'professional', 'playful', 'Hinglish, casual'].map((t) => `<option>${t}</option>`).join('')}</select></label><label>Button link (optional)<input id="ai-url" placeholder="https://yourshop.com/sale" value="${esc(ai.url || '')}"></label></div>
     <button type="button" data-act="ai-go" ${ai.busy ? 'disabled' : ''}>${ai.busy ? 'Writing…' : 'Write a draft'}</button>
     ${ai.draft ? `<div class="panel" style="margin-top:14px"><b>${esc(ai.draft.subject)}</b><br><span class="muted">${esc(ai.draft.preheader)}</span><p class="small muted" style="margin:8px 0 0">The design is ready. Applying replaces your current email design, subject and preview text.</p><div class="actions" style="margin-top:10px"><button type="button" data-act="ai-apply-draft">Use this draft</button></div></div>` : ''}` : ''}
  ${ai.tab === 'segment' ? `<label>Who should get it?<textarea id="ai-brief" rows="3" style="min-height:70px;font:inherit" placeholder="e.g. people tagged vip who opened something in the last month">${esc(ai.brief ?? '')}</textarea></label>
     <button type="button" data-act="ai-go" ${ai.busy ? 'disabled' : ''}>${ai.busy ? 'Thinking…' : 'Build the filter'}</button>
     ${ai.segment ? `<div class="panel" style="margin-top:14px"><p style="margin:0 0 6px">${esc(ai.segment.explanation || '')}</p>${ai.segment.segment ? `<ul class="issues">${ai.segment.segment.rules.map((r) => `<li>${esc(RULE_DEFS[r.field]?.[0] || r.field)}: <b>${esc(r.value)}</b></li>`).join('')}</ul><p class="small muted" style="margin:0">Match ${ai.segment.segment.match === 'any' ? 'any' : 'all'} of these.</p><div class="actions" style="margin-top:10px"><button type="button" data-act="ai-apply-seg">Apply filter</button></div>` : '<p class="muted">That cannot be expressed with the available filters.</p>'}</div>` : ''}` : ''}
  <div class="actions"><button type="button" class="ghost" data-act="close">Close</button></div>`;
}
async function aiGo() {
  ai.err = ''; ai.busy = true; const brief = $('#ai-brief')?.value || ''; ai.brief = brief; const tone = $('#ai-tone')?.value;
  if ($('#ai-url')) ai.url = $('#ai-url').value;
  aiRender();
  try {
    if (ai.tab === 'subjects') ai.subjects = (await api('/ai/assist', { method: 'POST', body: { task: 'subjects', brief, tone } })).subjects;
    if (ai.tab === 'draft') ai.draft = await api('/ai/assist', { method: 'POST', body: { task: 'draft', brief, tone, button_url: ai.url } });
    if (ai.tab === 'segment') ai.segment = await api('/ai/assist', { method: 'POST', body: { task: 'segment', text: brief } });
  } catch (e) { ai.err = e.message; }
  ai.busy = false; aiRender();
}

// ---------- journeys ----------
const TRIGGERS = { subscribed: 'Someone subscribes', list_joined: 'Someone joins a list', tag_added: 'Someone gets a tag', link_clicked: 'Someone clicks a link in a campaign', event: 'Your website or app sends an event' };
const STEP_TYPES = { email: ['✉', 'Send an email'], wait: ['⏱', 'Wait'], condition: ['⑂', 'Only continue if…'], add_tag: ['#', 'Add a tag'], remove_tag: ['#', 'Remove a tag'] };
const sid = () => (Math.random().toString(36) + '00000000').slice(2, 10);
const mkStep = (type, extra = {}) => ({ id: sid(), type, ...({ email: { subject: '', preheader: '', html: newDesign('announcement') }, wait: { amount: 2, unit: 'days' }, condition: { check: 'opened_prev', else: 'exit' }, add_tag: { tag: '' }, remove_tag: { tag: '' } }[type]), ...extra });
const JTEMPLATES = {
  welcome: ['Welcome series', 'Greet new subscribers and follow up two days later.', { type: 'subscribed' }, () => [mkStep('email', { subject: 'Welcome! Here is what to expect' }), mkStep('wait', { amount: 2, unit: 'days' }), mkStep('email', { subject: 'Three ways to get started' })]],
  nurture: ['Follow up only if they opened', 'Send once, wait, and only follow up with people who opened.', { type: 'tag_added', tag: 'lead' }, () => [mkStep('email', { subject: 'A quick hello' }), mkStep('wait', { amount: 3, unit: 'days' }), mkStep('condition', { check: 'opened_prev', else: 'exit' }), mkStep('email', { subject: 'Thought you might like this' }), mkStep('add_tag', { tag: 'engaged' })]],
  order: ['Order thank-you', 'Starts when your shop sends an "order_placed" event.', { type: 'event', name: 'order_placed' }, () => [mkStep('email', { subject: 'Thank you for your order' }), mkStep('wait', { amount: 7, unit: 'days' }), mkStep('email', { subject: 'How is everything going?' })]],
};
const triggerText = (t, lists = [], camps = []) => ({ subscribed: 'Someone subscribes', list_joined: `Joins ${lists.find((l) => l.id === t.list_id)?.name || 'a list'}`, tag_added: `Gets tag “${t.tag}”`, link_clicked: t.campaign_id ? `Clicks in ${camps.find((c) => c.id === t.campaign_id)?.name || 'a campaign'}` : 'Clicks any campaign link', event: `Event “${t.name}”` }[t.type] || t.type);
const jr = { id: null, a: null, report: null, status: 'draft', dirty: false, template: null, lists: [], camps: [], tmpHtml: '', builder: null };

async function journeysList() {
  const [list, lists] = await Promise.all([api('/automations'), api('/lists').catch(() => [])]);
  await shell('automations', `<div class="head"><div><h1>Automatic emails</h1><p class="muted">Automatic emails that send themselves when something happens.</p></div><a class="btn" href="#/automations/new" style="text-decoration:none">New journey</a></div>
  ${list.length ? `<div class="panel"><div class="tablewrap"><table><thead><tr><th>Journey</th><th>Starts when</th><th>Status</th><th class="n">Steps</th><th class="n">Entered</th><th class="n">In progress</th><th class="n">Finished</th><th></th></tr></thead><tbody>${list.map((a) => `<tr><td><a href="#/automations/${a.id}">${esc(a.name)}</a></td><td>${esc(triggerText(a.trigger_cfg, lists))}</td><td><span class="badge ${a.status === 'active' ? 'active' : a.status === 'paused' ? 'paused' : ''}">${a.status === 'active' ? 'on' : a.status}</span></td><td class="n">${a.step_count}</td><td class="n">${num(a.entered)}</td><td class="n">${num(a.active)}</td><td class="n">${num(a.completed)}</td><td class="n">${a.status === 'active' ? `<button class="small ghost" data-act="j-pause-list" data-id="${a.id}">Pause</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
  <div class="panel"><h2>${list.length ? 'Start from a template' : 'Build your first journey'}</h2><p class="muted">Pick one and change anything. Nothing sends until you turn it on.</p>
  <div class="plans">${Object.entries(JTEMPLATES).map(([k, t]) => `<div class="plan"><b>${esc(t[0])}</b><p class="muted small">${esc(t[1])}</p><button class="ghost" data-act="j-template" data-k="${k}">Use this</button></div>`).join('')}</div></div>`);
}

async function journeyEditor(id) {
  const [lists, camps, a] = await Promise.all([api('/lists'), api('/campaigns'), id === 'new' ? null : api('/automations/' + id)]);
  const t = jr.template && id === 'new' ? JTEMPLATES[jr.template] : null; jr.template = null;
  Object.assign(jr, { id: a ? a.id : null, status: a ? a.status : 'draft', report: a ? a.report : null, dirty: false, lists, camps,
    a: a ? { name: a.name, trigger: a.trigger_cfg, from_name: a.from_name || me.name, from_email: a.from_email || '', reply_to: a.reply_to || '', steps: a.steps } : { name: t ? t[0] : 'New journey', trigger: t ? { ...t[2] } : { type: 'subscribed' }, from_name: me.name, from_email: '', reply_to: '', steps: t ? t[3]() : [] } });
  await drawJourney();
  if (jr.status === 'active') render.refresh = setTimeout(() => { if (location.hash === `#/automations/${jr.id}`) render(); }, 8000);
}
function triggerFields() {
  const t = jr.a.trigger;
  return `<div class="row"><label>Starts when<select data-trig="type">${Object.entries(TRIGGERS).map(([k, l]) => `<option value="${k}" ${t.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
  ${t.type === 'list_joined' ? `<label>Which list<select data-trig="list_id"><option value="">Choose…</option>${jr.lists.map((l) => `<option value="${l.id}" ${t.list_id === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>` : ''}
  ${t.type === 'tag_added' ? `<label>Tag<input data-trig="tag" value="${esc(t.tag || '')}" placeholder="e.g. welcome"></label>` : ''}
  ${t.type === 'link_clicked' ? `<label>In which campaign<select data-trig="campaign_id"><option value="">Any campaign</option>${jr.camps.map((c) => `<option value="${c.id}" ${t.campaign_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>` : ''}
  ${t.type === 'event' ? `<label>Event name<input data-trig="name" value="${esc(t.name || '')}" placeholder="order_placed"></label>` : ''}</div>
  <p class="muted small" style="margin:0 0 12px">${t.type === 'event' ? 'Send it from your site with POST /v1/events (see Settings, API keys). ' : ''}Each person goes through a journey once.</p>`;
}
function stepCard(s, i, locked) {
  const r = jr.report, [ic, label] = STEP_TYPES[s.type]; let stats = '';
  if (r) {
    const e = s.type === 'email' && r.emails[s.id];
    if (e) stats += `<div class="small muted">Sent ${num(e.sent)} · opened ${rate(e.opens, e.sent)} · clicked ${rate(e.clicks, e.sent)}</div>`;
    const w = s.type === 'wait' ? r.waiting[i + 1] : r.waiting[i];
    if (w) stats += `<div class="small"><b>${num(w)}</b> ${s.type === 'wait' ? 'waiting here' : 'about to run this step'}</div>`;
  }
  const inp = (k, v, ph) => `<input data-step="${i}" data-k="${k}" value="${esc(v ?? '')}" placeholder="${esc(ph || '')}">`;
  const sel = (k, v, opts) => `<select data-step="${i}" data-k="${k}">${opts.map(([val, l]) => `<option value="${val}" ${v === val ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  let body = '';
  if (s.type === 'email') body = `<label>Subject<input data-step="${i}" data-k="subject" value="${esc(s.subject)}" maxlength="150" placeholder="Subject line"></label><label>Preview text<input data-step="${i}" data-k="preheader" value="${esc(s.preheader || '')}" maxlength="200"></label><button type="button" class="ghost small" data-act="j-design" data-i="${i}">Design the email</button>`;
  if (s.type === 'wait') body = `<div class="row" style="grid-template-columns:100px 140px"><label>For<input data-step="${i}" data-k="amount" data-num="1" type="number" min="1" max="365" value="${esc(s.amount)}"></label><label>&nbsp;${sel('unit', s.unit, [['minutes', 'minutes'], ['hours', 'hours'], ['days', 'days']])}</label></div>`;
  if (s.type === 'condition') body = `<div class="row"><label>Continue only if${sel('check', s.check, [['opened_prev', 'they opened the last email'], ['clicked_prev', 'they clicked the last email'], ['has_tag', 'they have a tag'], ['not_has_tag', 'they do not have a tag']])}</label>
    ${s.check.includes('tag') ? `<label>Tag${inp('tag', s.tag, 'e.g. vip')}</label>` : ''}<label>Otherwise${sel('else', s.else, [['exit', 'leave the journey'], ['skip', 'skip the next step']])}</label></div>`;
  if (s.type === 'add_tag' || s.type === 'remove_tag') body = `<label>Tag${inp('tag', s.tag, 'e.g. engaged')}</label>`;
  return `<li class="stepcard ${s.type}"><span class="bub" aria-hidden="true">${ic}</span><div class="sc-body"><div class="sc-head"><b>${i + 1}. ${label}</b>${locked ? '' : `<span class="actions"><button type="button" class="small ghost" data-act="j-up" data-i="${i}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" class="small ghost" data-act="j-down" data-i="${i}" aria-label="Move down" ${i === jr.a.steps.length - 1 ? 'disabled' : ''}>↓</button><button type="button" class="small danger" data-act="j-del" data-i="${i}" aria-label="Remove step">✕</button></span>`}</div>${body}${stats}</div></li>`;
}
function stepsHtml() {
  const locked = jr.status === 'active';
  return `${jr.a.steps.length ? `<ol class="timeline">${jr.a.steps.map((s, i) => stepCard(s, i, locked)).join('')}</ol>` : '<p class="muted">No steps yet. Add the first one below.</p>'}
  ${locked ? '' : `<div class="actions" style="margin-top:12px">${Object.entries(STEP_TYPES).map(([k, [, l]]) => `<button type="button" class="ghost small" data-act="j-add" data-t="${k}">+ ${l.replace('…', '')}</button>`).join('')}</div>`}`;
}
async function drawJourney() {
  const a = jr.a, locked = jr.status === 'active', r = jr.report;
  await shell('automations', `<div id="jform"><div class="sticky-actions"><div><input class="title-input" data-jname value="${esc(a.name)}" aria-label="Journey name" ${locked ? 'disabled' : ''}> ${jr.id ? `<span class="badge ${jr.status === 'active' ? 'active' : jr.status === 'paused' ? 'paused' : ''}">${jr.status === 'active' ? 'on' : jr.status}</span>` : ''} <span class="muted small" id="jdirty"></span></div>
    <div class="actions">${locked ? '<button type="button" class="ghost" data-act="j-pause">Pause to edit</button>' : '<button type="button" class="ghost" data-act="j-save">Save</button><button type="button" data-act="j-on">Turn on</button>'}</div></div>
    <p class="small"><a href="#/automations">← All journeys</a></p>
    ${locked ? '<div class="banner"><b>This journey is on.</b> Pause it to change steps. People already inside keep their place.</div>' : ''}
    ${r && r.entered ? `<div class="ribbon"><div><b>${num(r.entered)}</b><span>Entered</span></div><div><b>${num(r.active)}</b><span>In progress</span></div><div><b>${num(r.completed)}</b><span>Finished</span></div><div><b>${num(r.exited)}</b><span>Left early (unsubscribed or condition)</span></div></div>` : ''}
    <fieldset ${locked ? 'disabled' : ''} style="border:0;padding:0;margin:0;min-width:0"><div class="panel"><div class="step"><b>1</b><h2>What starts it</h2></div><div id="jtrig">${triggerFields()}</div>
    </div><div class="panel"><div class="step"><b>2</b><h2>Sender</h2></div><div class="row"><label>From name<input data-jf="from_name" value="${esc(a.from_name || '')}"></label><label>From email<input data-jf="from_email" type="email" value="${esc(a.from_email || '')}" placeholder="hello@yourdomain.com"></label></div>
    <div class="row"><label>Reply-To (optional)<input data-jf="reply_to" type="email" value="${esc(a.reply_to || '')}" placeholder="you@yourcompany.com"><span class="muted small">Where replies go. Leave empty to use the From email.</span></label></div></div>
    <div class="panel"><div class="step"><b>3</b><h2>What happens</h2></div><div id="jsteps">${stepsHtml()}</div></div></fieldset></div>`);
}
const jdirty = (d = true) => { jr.dirty = d; const e = $('#jdirty'); if (e) e.textContent = d ? 'Unsaved changes' : (jr.id ? 'Saved' : ''); };
const redrawSteps = () => { const e = $('#jsteps'); if (e) e.innerHTML = stepsHtml(); };
async function saveJourney(quiet) {
  const body = { name: $('[data-jname]').value, trigger: jr.a.trigger, from_name: jr.a.from_name, from_email: jr.a.from_email, reply_to: jr.a.reply_to, steps: jr.a.steps };
  if (jr.id) await api('/automations/' + jr.id, { method: 'PUT', body });
  else { const r = await api('/automations', { method: 'POST', body }); jr.id = r.id; history.replaceState(null, '', '#/automations/' + r.id); }
  jr.a.name = body.name; jdirty(false); if (!quiet) toast('Saved.'); return jr.id;
}
async function turnOn(btn) {
  await busy(btn, async () => {
    const id = await saveJourney(true);
    const v = await api(`/automations/${id}/check`, { method: 'POST' });
    const backfill = ['subscribed', 'list_joined', 'tag_added'].includes(jr.a.trigger.type);
    modal(`<h2>${v.errors.length ? 'Fix a few things first' : 'Turn this journey on?'}</h2>${issueList(v.errors, 'err')}${issueList(v.warnings, 'warn')}
      ${v.errors.length ? '<div class="actions"><button data-act="close">Back to editing</button></div>' : `<p>New people will enter when: <b>${esc(triggerText(jr.a.trigger, jr.lists, jr.camps))}</b>.</p>
      ${backfill ? '<label style="display:flex;gap:10px;align-items:flex-start;font-weight:400"><input type="checkbox" id="backfill" style="width:auto;margin-top:4px"><span>Also start it now for people who already match. They will get the first email right away.</span></label>' : ''}
      <div class="actions"><button class="ghost" data-act="close">Cancel</button><button data-act="j-confirm-on" data-id="${id}" autofocus>Turn on</button></div>`}`);
  });
}

// ---------- settings ----------
let stab = 'company';
const STABS = [['company', 'Company'], ['team', 'Team'], ['developers', 'Developers']];
const ROLE_NAMES = { owner: 'Owner', admin: 'Admin', member: 'Recruiter' };
async function settings() {
  const [keys, people] = await Promise.all([stab === 'developers' ? api('/keys') : [], stab === 'team' ? api('/team') : []]);
  const origin = location.origin;
  const company = () => `<div class="panel narrow"><h2>Company profile</h2><form data-form="tenant">
  <label>Company or brand name<input name="name" value="${esc(me.name)}" required></label>
  <label>Postal address<textarea name="postal_address" style="min-height:80px;font:inherit" placeholder="Street, city, PIN code, country">${esc(me.postal_address || '')}</textarea></label>
  <p class="muted small">Shown in every email footer. Anti-spam laws require it, and campaigns will not send without it.</p>
  <button>Save changes</button></form></div>`;
  const team = () => `<div class="panel"><h2>Invite a recruiter</h2><p class="muted">They can use campaigns, contacts and consultants, but cannot change the email domain, plan or settings.</p>
  <form data-form="team" class="actions"><input name="email" type="email" aria-label="Recruiter email" placeholder="name@yourcompany.com" required style="max-width:320px;margin:0"><button>Send invite</button></form></div>
  <div class="panel"><h2>People</h2><div class="tablewrap"><table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${people.map((p) => `<tr><td><span class="who-cell"><span class="avatar" aria-hidden="true">${esc(p.email.slice(0, 1).toUpperCase())}</span>${esc(p.email)}</span></td><td>${ROLE_NAMES[p.role] || esc(p.role)}</td><td><span class="badge ${p.pending ? 'pending' : 'active'}">${p.pending ? 'Invited' : 'Active'}</span></td><td class="n">${p.role === 'member' ? `${p.pending ? `<button class="small ghost" data-act="team-resend" data-id="${p.id}">Send again</button> ` : ''}<button class="small danger" data-act="team-del" data-id="${p.id}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
  const developers = () => `
  <div class="panel"><h2>API keys</h2><p class="muted">For your website, shop or app. A key can add contacts and send events that start journeys. Read-only keys can only look.</p>
  ${keys.length ? `<div class="tablewrap"><table><thead><tr><th>Name</th><th>Key</th><th>Access</th><th>Last used</th><th></th></tr></thead><tbody>${keys.map((k) => `<tr><td>${esc(k.name)}</td><td><code>${esc(k.prefix)}…</code></td><td><span class="badge ${k.scope === 'write' ? 'sending' : ''}">${k.scope === 'write' ? 'read &amp; write' : 'read only'}</span></td><td>${k.last_used_at ? whenTime(k.last_used_at) : 'never'}</td><td class="n"><button class="small danger" data-act="key-del" data-id="${k.id}">Revoke</button></td></tr>`).join('')}</tbody></table></div>` : ''}
  <form data-form="key" class="actions" style="margin-top:12px"><input name="name" placeholder="Key name, e.g. Website form" required style="max-width:260px;margin:0"><select name="scope" style="max-width:170px;margin:0"><option value="write">Read &amp; write</option><option value="read">Read only</option></select><button class="ghost">Create key</button></form></div>
  <div class="panel"><h2>Use it from your code</h2><p class="muted">Add a subscriber who agreed on your site, then tell us about an event to start a journey:</p>
  <pre class="code">curl -X POST ${esc(origin)}/v1/contacts \\
  -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" \\
  -d '{"email":"asha@example.com","first_name":"Asha","tags":["customer"],"consent_source":"checkout page"}'

curl -X POST ${esc(origin)}/v1/events \\
  -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" \\
  -d '{"email":"asha@example.com","name":"order_placed"}'</pre></div>
  <div class="panel"><h2>Let Claude run it (MCP)</h2><p class="muted">Connect Claude or any MCP client, then ask in plain words: “How did last week's campaign do?”, “Draft a Diwali email for my VIP list”, “Is my sender health okay?”. The agent can read everything and create drafts. It can only send after you approve, and only with a read &amp; write key.</p>
  <pre class="code">claude mcp add --transport http hiringarrow ${esc(origin)}/mcp \\
  --header "Authorization: Bearer YOUR_KEY"</pre>
  <p class="muted small">Other clients: server URL <code>${esc(origin)}/mcp</code>, header <code>Authorization: Bearer YOUR_KEY</code>. Use a read-only key if you want the agent to look but never change anything.</p></div>
  <div class="panel"><h2>Bounce and complaint feeds</h2><p class="muted">Your email provider must tell us when a message bounces or someone reports spam. Without this, bad addresses are never removed and the complaint auto-pause cannot work. Add the matching address in your provider's webhook settings.</p>
  <p><b>Amazon SES</b> (through an SNS topic): <code>${esc(origin)}/webhooks/ses</code></p>
  <p><b>Brevo</b> (free plan works): <code>${esc(origin)}/webhooks/brevo?token=YOUR_BREVO_WEBHOOK_SECRET</code><br><span class="muted small">Tick delivered, soft bounce, hard bounce, invalid email, blocked, spam and unsubscribed. The secret is the BREVO_WEBHOOK_SECRET value in your server settings.</span></p></div>`;
  await shell('settings', `<div class="head"><div><h1>Settings</h1></div></div>
  <div class="modes">${STABS.map(([k, l]) => `<button type="button" data-act="stab" data-t="${k}" class="${stab === k ? 'on' : ''}" aria-pressed="${stab === k}">${l}</button>`).join('')}</div>
  ${{ company, team, developers }[stab]()}`);
}

// ---------- command palette ----------
const pal = { items: [], i: 0 };
async function openPalette() {
  const camps = await api('/campaigns').catch(() => []);
  const go = (h) => () => { location.hash = h; };
  pal.all = [
    ...NAV.filter(([k]) => !isMember() || !OWNER_PAGES.includes(k)).map(([k, l]) => ({ t: 'Go to ' + l, run: go('#/' + k) })),
    { t: 'New campaign', run: go('#/campaigns/new') }, { t: 'Import contacts', run: go('#/contacts') }, ...(isMember() ? [] : [{ t: 'Add a sending domain', run: go('#/domains') }]),
    { t: getTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode', run: () => { setTheme(getTheme() === 'dark' ? 'light' : 'dark'); render(); } },
    { t: 'Log out', run: logout },
    ...camps.slice(0, 12).map((c) => ({ t: 'Open: ' + c.name, s: c.status, run: go('#/campaigns/' + c.id) })),
  ];
  modal(`<input id="pq" placeholder="Type to search or jump…" aria-label="Search commands" autocomplete="off"><ul class="pal-list" id="pl" role="listbox"></ul>`, 'pal-box');
  palFilter('');
}
function palFilter(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  pal.items = pal.all.filter((x) => words.every((w) => x.t.toLowerCase().includes(w))); pal.i = 0; palDraw();
}
function palDraw() {
  const l = $('#pl'); if (!l) return;
  l.innerHTML = pal.items.map((x, i) => `<li role="option" data-act="pal-run" data-i="${i}" class="${i === pal.i ? 'on' : ''}" aria-selected="${i === pal.i}">${esc(x.t)}${x.s ? `<small>${esc(x.s)}</small>` : ''}</li>`).join('') || '<li>No matches</li>';
  l.querySelector('.on')?.scrollIntoView?.({ block: 'nearest' });
}
const palRun = (i) => { const x = pal.items[i]; closeModal(); x?.run(); };

// ---------- router ----------
async function render() {
  clearTimeout(render.refresh); clearInterval(ed.autosave); clearTimeout(ed.countTimer);
  if (ed.builder) { ed.builder.destroy(); ed.builder = null; }
  if (!token) return authView(render.mode);
  try {
    const first = !me; if (first) me = await api('/me');
    if (!first && $('#main')) skeleton();
    let [route, arg] = (location.hash.replace(/^#\//, '') || 'overview').split('/');
    if (isMember() && OWNER_PAGES.includes(route)) { route = 'overview'; history.replaceState(null, '', '#/overview'); }
    if (route === 'campaigns' && arg) {
      if (arg === 'new') return await campaignEditor('new');
      const c = await api('/campaigns/' + arg);
      return ['draft', 'preflight_failed'].includes(c.status) ? await campaignEditor(arg) : await campaignReport(arg);
    }
    if (route === 'automations' && arg) return await journeyEditor(arg);
    if (route === 'consultants' && arg) return await consultantDetail(arg);
    await ({ overview, campaigns, automations: journeysList, contacts, domains, plan, settings, consultants: consultantsPage, me: () => profilePage(arg), feed: feedPage }[route] || overview)();
  } catch (e) { if (!e.handled) { toast(e.message, true); if (/not found/i.test(e.message)) location.hash = '#/campaigns'; } }
}
window.addEventListener('hashchange', () => { const inEd = ed.dirty && $('#cform'), inJr = jr.dirty && $('#jform'); if ((inEd || inJr) && !confirm('You have unsaved changes. Leave this page anyway?')) { history.replaceState(null, '', inEd ? (ed.id ? '#/campaigns/' + ed.id : '#/campaigns/new') : (jr.id ? '#/automations/' + jr.id : '#/automations/new')); return; } render(); });

// ---------- consultants ----------
const CS = { tab: 'match', mine: [], page: 1 };
const C_AUTH = ['USC', 'GC', 'GC-EAD', 'H1B', 'H4-EAD', 'OPT', 'CPT', 'TN', 'Other'];
const C_ENG = ['C2C', 'W2', '1099'];
const cDate = (d) => (d ? String(d).slice(0, 10) : '');
const cChips = (a) => (a || []).slice(0, 8).map((s) => `<span class="badge">${esc(s)}</span>`).join(' ');
const cWhere = (r) => [r.city, r.state].filter(Boolean).join(', ') + (r.remote_ok ? ((r.city || r.state) ? ' · ' : '') + 'remote' : '');
const cGrid = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px';

async function consultantsPage() {
  const m = await api('/consultants/mine');
  CS.mine = m.rows;
  const tabBtn = (k, l) => `<button type="button" class="${CS.tab === k ? '' : 'ghost'}" data-c="tab" data-t="${k}">${l}</button>`;
  await shell('consultants', `<div class="head"><div><h1>Consultants</h1><p class="muted">Add your bench, upload resumes and search profiles. Contact details are never shown to other companies.</p></div><div class="actions"><button type="button" class="ghost" data-c="bulk">Upload resumes</button><button type="button" data-c="new">Add consultant</button></div></div>
  <div class="actions" style="margin-bottom:12px">${tabBtn('search', 'Search')}${tabBtn('match', 'JD match')}${tabBtn('feed', 'Hotlists')}${tabBtn('short', 'Shortlist')}${tabBtn('mine', `My profiles (${m.total})`)}${tabBtn('company', 'Company profile')}</div><div id="cs-body"></div>`);
  if (CS.tab === 'company') await cDrawCompany(); else if (CS.tab === 'feed') await cDrawFeed(); else if (CS.tab === 'short') await cDrawShortlist(); else if (CS.tab === 'mine') cDrawMine(); else if (CS.tab === 'match') { cDrawMatch(); if (CS.jdFromFeed) { $('#cm-jd').value = CS.jdFromFeed; CS.jdFromFeed = ''; } } else await cDrawSearch();
}

function cBulkOpen() {
  modal(`<h2>Upload resumes</h2><p class="muted small">Choose many PDF or DOCX files. A private profile is made for each one. Check the details afterwards.</p>
    <label>Files<input type="file" id="bk-files" multiple accept=".pdf,.docx"></label>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="bk-ok" style="width:auto;flex:none;margin:0"> I am allowed to store these resumes (the candidates shared them with us)</label>
    <div class="actions"><button type="button" data-c="bulk-go">Upload</button><button type="button" class="ghost" data-c="close">Close</button></div>
    <p id="bk-sum" class="small"></p><div id="bk-list" class="small" style="max-height:260px;overflow:auto"></div>`);
}

async function cBulkRun() {
  const files = [...($('#bk-files')?.files || [])];
  if (!files.length) throw new Error('Choose resume files first.');
  if (!$('#bk-ok').checked) throw new Error('Tick the permission box first.');
  const list = $('#bk-list'); list.innerHTML = '';
  let added = 0, dup = 0, failed = 0;
  for (const [i, file] of files.entries()) {
    if (!list.isConnected) break; // window closed: stop uploading
    let line;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('larger than 5 MB');
      const fd = new FormData(); fd.append('consent', 'true'); fd.append('file', file);
      const r = await api('/consultants/bulk', { method: 'POST', form: fd });
      if (r.duplicate) { dup++; line = `Already there: ${esc(r.full_name)}`; }
      else { added++; line = `Added: <b>${esc(r.full_name)}</b>, ${esc(r.title)}, ${r.skills.length} skills${r.missing.length ? ` <span style="color:var(--amber)">Fill in: ${esc(r.missing.join(', '))}</span>` : ''}`; }
    } catch (e) { failed++; line = `Failed: ${esc(e.message)}`; }
    list.insertAdjacentHTML('beforeend', `<div style="margin:0 0 6px"><span class="muted">${esc(file.name)}</span><br>${line}</div>`);
    $('#bk-sum').textContent = `${i + 1} of ${files.length} done. Added ${added}, already there ${dup}, failed ${failed}.`;
  }
  CS.tab = 'mine'; CS.mine = (await api('/consultants/mine')).rows;
  if ($('#cs-body')) cDrawMine();
}

// Questions for the first call: only what the profile does not already answer.
function cQuestions(x, jd) {
  const q = (x.missing_must || []).map((s) => `Have you worked with ${s}? Which project, and when last?`);
  for (const [s, need] of Object.entries(jd.skill_years || {})) if (x.evidence?.[s] && x.evidence[s].years < need) q.push(`How many years of ${s} in total? Resume dates show ${x.evidence[s].years}, JD asks ${need}+.`);
  if (!x.work_auth) q.push('What is your work authorization?');
  if (jd.location && jd.mode !== 'remote' && (x.distance_miles == null || x.distance_miles > 50)) q.push(`Can you work ${jd.mode === 'hybrid' ? 'hybrid' : 'onsite'} in ${jd.location.city}, ${jd.location.state}? Would you relocate?`);
  if (x.rate_usd_hr == null) q.push('What rate do you expect, and on C2C, W2 or 1099?');
  if (!x.available_from) q.push('When can you start?');
  q.push('May we submit your profile for this role? Has anyone already submitted you to this client?');
  return q;
}

async function cDrawSearch() {
  $('#cs-body').innerHTML = `<div class="panel" id="cs-filters"><div style="${cGrid}">
    <label>Keywords<input id="cs-q" placeholder="java kafka -php" maxlength="200"></label>
    <label>Skills (all of)<input id="cs-skills" placeholder="java, aws"></label>
    <label>Work authorization<select id="cs-auth"><option value="">Any</option>${C_AUTH.map((a) => `<option>${a}</option>`).join('')}</select></label>
    <label>State<input id="cs-state" placeholder="TX" maxlength="60"></label>
    <label>Max rate ($/hr)<input id="cs-rate" type="number" min="0" max="1000"></label></div>
    <div class="actions" style="margin-top:10px;align-items:center"><label style="display:inline-flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="cs-remote"> Remote OK</label>
    <label style="display:inline-flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="cs-reloc"> Will relocate</label>
    <button type="button" data-c="search">Search</button></div></div><div id="cs-results"></div>`;
  await cRunSearch(1);
}

function cDrawMatch() {
  $('#cs-body').innerHTML = `<div class="panel"><label>Paste the job description, then press Find matches<textarea id="cm-jd" rows="8" maxlength="20000" placeholder="Role, location, must-have skills, experience, visa..."></textarea></label>
    <div class="actions" style="margin-top:10px"><button type="button" data-c="match">Find matches</button></div>
    <details class="cm-more"><summary>More filters (location, visa, rate, date)</summary>
    <div style="${cGrid};margin-top:10px">
    <label>Skills (only if you want to change what the JD says)<input id="cm-skills" placeholder="java, spring boot, aws"></label>
    <label>Work authorization<select id="cm-auth"><option value="">Any</option>${C_AUTH.map((a) => `<option>${a}</option>`).join('')}</select></label>
    <div data-loc3 style="grid-column:1/-1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 16px"><label>City<input id="cm-city" placeholder="Los Angeles" maxlength="60"></label><label>State<input id="cm-state" placeholder="TX" maxlength="60"></label><label>ZIP<input id="cm-zip" placeholder="90210" maxlength="10" inputmode="numeric"></label></div><label>Min experience (yrs)<input id="cm-exp" type="number" min="0" max="60"></label><label>Engagement<select id="cm-eng"><option value="">Any</option><option>C2C</option><option>W2</option><option>1099</option></select></label><label>Available by<input id="cm-avail" type="date"></label><label>Max rate ($/hr)<input id="cm-rate" type="number" min="0" max="1000"></label><label>Min skill match %<input id="cm-mm" type="number" min="0" max="100" placeholder="e.g. 50"></label><label>Sort by<select id="cm-sort"><option value="">Best match</option><option value="rate_low">Rate: low to high</option><option value="exp_high">Experience: high to low</option><option value="available_soon">Available soonest</option></select></label></div>
    <div class="actions" style="margin-top:10px;align-items:center"><label style="display:inline-flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="cm-onsite" style="width:auto;flex:none;margin:0"> Locals only (needs State)</label><label style="display:inline-flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="cm-remote" style="width:auto;flex:none;margin:0"> Remote OK only</label><label style="display:inline-flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="cm-relocate" style="width:auto;flex:none;margin:0"> Relocate OK</label><label style="display:inline-flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="cm-hasres" style="width:auto;flex:none;margin:0"> Has resume</label></div></details></div><div id="cm-results"></div><div id="cm-bool"></div>`;
}

async function cRunMatch() {
  const v = (s) => ($(s)?.value || '').trim();
  const body = {};
  [['jd', '#cm-jd'], ['skills', '#cm-skills'], ['work_auth', '#cm-auth'], ['state', '#cm-state'], ['max_rate', '#cm-rate'], ['city', '#cm-city'], ['min_exp', '#cm-exp'], ['engagement', '#cm-eng'], ['available_by', '#cm-avail'], ['min_match', '#cm-mm'], ['sort', '#cm-sort']].forEach(([k, s]) => { if (v(s)) body[k] = v(s); });
  if ($('#cm-onsite')?.checked) body.onsite = true;
  if ($('#cm-remote')?.checked) body.remote = true;
  if ($('#cm-relocate')?.checked) body.relocate = true;
  if ($('#cm-hasres')?.checked) body.has_resume = true;
  if (!body.jd && !body.skills) throw new Error('Paste a JD or enter skills first.');
  const r = await api('/consultants/match', { method: 'POST', body });
  const used = r.skills_used || [];
  CS.match = r; cBoolDraw();
  const chip = (s, e) => `<span class="cx-sk hit" title="${esc(s)}">${esc(s)}${e ? esc(` · ${e.years}y · ${e.last}`) : ''}</span>`;
  const rows = r.rows.map((x) => `<div class="ccard cx">
    <div class="cx-head">${x.mine ? `<input type="checkbox" class="hsel" data-c="hsel" data-id="${x.id}" aria-label="Select for hotlist" style="width:auto;flex:none;margin:0">` : ''}<button type="button" class="cname" data-c="view" data-id="${x.id}">${esc(x.full_name)}</button><span class="cx-title">${esc(x.title)}</span>${x.mine ? '<span class="badge">yours</span>' : ''}<span class="badge">${x.score}% fit</span><span class="badge">${x.matched}/${used.length} skills</span></div>
    <div class="cx-skills">${(x.matched_skills || []).map((s) => chip(s, x.evidence?.[s])).join('')}</div>
    ${x.missing_must?.length ? `<p class="small" style="margin:6px 0 0"><b>Missing must-have:</b> ${x.missing_must.map(esc).join(', ')}</p>` : ''}${x.resume_only?.length ? `<p class="muted small" style="margin:4px 0 0">Found only in resume: ${x.resume_only.map(esc).join(', ')}</p>` : ''}${x.flags?.length ? `<p class="small" style="margin:4px 0 0;color:var(--amber)">Check: ${x.flags.map(esc).join(' · ')}</p>` : ''}
    <details class="small" style="margin:6px 0 0"><summary>Call questions</summary><ol>${cQuestions(x, r.jd || {}).map((t) => `<li>${esc(t)}</li>`).join('')}</ol></details>
    <div class="cx-foot"><span class="muted small">${esc(cWhere(x) || 'Location not set')}${x.distance_miles != null ? ` (${x.distance_miles} mi)` : ''} · ${esc(x.work_auth || 'Auth not set')} · ${x.rate_usd_hr != null ? '$' + esc(x.rate_usd_hr) + '/hr' : 'Rate not set'} · Available: ${x.available_from ? esc(cDate(x.available_from)) : 'Now'}</span><div class="r"><button type="button" class="ghost small" data-c="view" data-id="${x.id}">View</button></div></div></div>`).join('');
  $('#cm-results').innerHTML = `${used.length ? cJdSummary(r) : ''}${r.rows.length ? `<div class="panel">${r.rows.some((x) => x.mine) ? '<div class="actions" style="padding:12px 12px 0"><button type="button" id="hl-btn" data-c="hotlist" disabled>Send hotlist</button> <span class="muted small" id="hl-n">Select consultants to include</span></div>' : ''}<div class="cs-list">${rows}</div></div>` : `<div class="panel"><p>${used.length ? 'No available consultants match these skills and filters.' : 'No known skills found in this JD. Type them in the Skills field.'}</p></div>`}`;
}

function cJdSummary(r) {
  const j = r.jd || {};
  const line = (label, v) => (v && v.length ? `<div><b>${label}:</b> ${esc(Array.isArray(v) ? v.join(', ') : v)}</div>` : '');
  const reader = j.read_by === 'ai' ? '<div class="muted">JD read by AI. Check the skills before calling.</div>'
    : `<div style="color:var(--amber)"><b>Basic reading only</b>${j.read_by === 'rules-daily' ? ' (today’s AI limit is used up)' : j.read_by === 'rules-budget' ? ' (AI is paused for this month)' : ''}: skills outside the built-in list are missed.</div>`;
  return `<div class="panel small">${reader}${line('Visa', j.any_visa ? 'All accepted' : '')}${line('Must-have', j.must)}${line('Any one is enough', (j.any || []).map((g) => g.join(' or ')).join('; '))}${line(j.rate?.bill ? 'Bill rate (client pays)' : 'Rate', j.rate ? `$${j.rate.min}${j.rate.max > j.rate.min ? '-' + j.rate.max : ''}/hr${j.rate.flexible ? ' (flexible for a strong profile)' : ''}` : '')}${line('Duration', j.duration)}${line('Domain', j.domain)}${line('Onsite days', j.onsite_days ? `${j.onsite_days} per week` : '')}${line('Local only', j.local_only ? 'Yes' : '')}${line('Good to have', j.nice)}${line('Experience', j.min_exp ? j.min_exp + '+ years' : '')}${line('Work authorization', j.work_auth)}${line('Not accepted', [...(j.work_auth_excluded || []), ...(j.engagement_excluded || [])])}${line('Engagement', j.engagement)}${line('Work mode', j.mode)}${line('Location', j.location ? `${j.location.city}, ${j.location.state}` : '')}${j.ask?.length ? `<div style="color:var(--amber)"><b>Not found in JD, ask the client:</b> ${esc(j.ask.join(', '))}</div>` : ''}<div class="muted">Wrong skills? Type the right ones under More filters, Skills.</div>${r.capped ? '<div class="muted">Many profiles matched. Add filters to narrow down.</div>' : ''}</div>`;
}

// City/State typed in the filters win over the location read from the JD. Remote JDs have none.
function cJdPlace() {
  const typed = [$('#cm-city')?.value, $('#cm-state')?.value].map((x) => (x || '').trim()).filter(Boolean).join(', ');
  const j = CS.match?.jd;
  return typed || (j?.mode !== 'remote' && j?.location ? `${j.location.city}, ${j.location.state}` : '');
}


function cBoolDraw() {
  const box = $('#cm-bool'); if (!box) return;
  const used = CS.match?.skills_used || [];
  if (!used.length) { box.innerHTML = ''; return; }
  const area = ([k, l]) => `<label>${l}<textarea id="cb-${k}" rows="2" readonly></textarea></label><div class="actions" style="margin:4px 0 10px"><button type="button" class="ghost small" data-c="bcopy" data-k="${k}">Copy</button></div>`;
  box.innerHTML = `<details class="panel cm-out"${CS.match.rows.length ? '' : ' open'}><summary><b>Need more people? Search outside (LinkedIn, GitHub)</b></summary><p class="muted small"><b>Must</b>: every profile needs it. <b>Any one</b>: one skill from this set is enough. <b>Drop</b>: not searched.</p>
    <div id="cm-modes"><p class="muted small">Loading skills...</p></div>
    <label>Search location (City, ST)<input id="cb-loc" value="${esc(cJdPlace())}" placeholder="Dallas, TX. Empty = anywhere in the US"></label>
    <div id="cm-strings"></div>
    <div class="actions" style="margin:10px 0"><button type="button" data-c="source">Find profiles outside</button></div><div id="cm-source"></div>
    <div id="cm-deepbox"><p style="margin:14px 0 4px"><b>Deep check one profile</b></p><p class="muted small">Open a profile, copy its About and Experience (or a resume), and paste it here. The AI checks every skill and shows the proof. The text is not saved.</p><label>Resume file (PDF or DOCX)<input type="file" id="cm-deepfile" accept=".pdf,.docx"></label><label>Profile text<textarea id="cm-deeptext" rows="6" maxlength="30000"></textarea></label><div class="actions" style="margin:6px 0"><button type="button" class="ghost" data-c="deep">Run deep check</button></div><div id="cm-deep"></div></div></details>`;
  cModes().catch((e) => toast(e.message, true));
}

const cRoles = (jd) => [...(jd?.titles || []), ...(jd?.title_variants || [])];

async function cModes() {
  const m = CS.match;
  const { modes } = await api('/consultants/strings', { method: 'POST', body: { defaults: true, skills: m.skills_used, nice: m.jd?.nice || [], any: m.jd?.any || [], roles: cRoles(m.jd) } });
  if (CS.match !== m || !$('#cm-modes')) return;
  $('#cm-modes').innerHTML = m.skills_used.map((s, i) => `<fieldset class="smode" data-s="${esc(s)}"><legend>${esc(s)}</legend>${[['must', 'Must'], ['any', 'Any one'], ['drop', 'Drop']].map(([v, l]) => `<label><input type="radio" name="sm-${i}" value="${v}"${(modes[s] || 'drop') === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>`).join('');
  await cStrings();
}

function cSourceBody() {
  const m = CS.match || {};
  const pick = (v) => [...document.querySelectorAll('.smode')].filter((f) => f.querySelector('input:checked')?.value === v).map((f) => f.dataset.s);
  const used = m.skills_used || [];
  return { skills: pick('must'), anyOne: pick('any'), nice: (m.jd?.nice || []).filter((s) => !used.includes(s)), any: m.jd?.any || [], roles: cRoles(m.jd), aliases: m.skill_aliases || {}, title: m.jd?.titles?.[0] || '', min_exp: m.jd?.min_exp || null, location: ($('#cb-loc')?.value || '').trim() };
}

const cLink = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;

// Redraws the Boolean strings after every change. Free: nothing is searched outside.
let cStringsSeq = 0;
async function cStrings() {
  const seq = ++cStringsSeq, box = $('#cm-strings'); if (!box) return;
  const body = cSourceBody();
  if (!body.skills.length && !body.anyOne.length) { box.innerHTML = '<p class="muted small">Set at least one skill to Must or Any one.</p>'; return; }
  const { strings } = await api('/consultants/strings', { method: 'POST', body });
  if (seq !== cStringsSeq) return;
  const open = box.querySelector('details')?.open ?? true;
  box.innerHTML = `<details class="cm-more"${open ? ' open' : ''}><summary>Boolean strings (copy for LinkedIn, Dice, JobDiva)</summary><p class="muted small">Set the location with that site’s own filter. Start tight; move down if you get too few.</p>${strings.map((s, i) => `<div style="margin:0 0 10px"><label>${esc(s.label)}<textarea id="cb-${i}" rows="2" readonly>${esc(s.keywords)}</textarea></label><div class="actions" style="margin:4px 0"><button type="button" class="ghost small" data-c="bcopy" data-k="${i}">Copy</button> ${cLink('https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent(s.keywords), 'LinkedIn search')}${s.query.split(/\s+/).length <= 32 ? ' · ' + cLink('https://www.google.com/search?q=' + encodeURIComponent(s.query), 'Google X-ray') : ''}</div></div>`).join('')}</details>`;
}

document.addEventListener('change', (ev) => {
  if (!ev.target.closest?.('.smode') && ev.target.id !== 'cb-loc') return;
  if ($('#cm-source')?.innerHTML) $('#cm-source').innerHTML = '<p class="muted small">Your choices changed. Search again to see matching profiles.</p>';
  if ($('#cm-deep')) $('#cm-deep').innerHTML = '';
  cStrings().catch((e) => toast(e.message, true));
});

const cMarkButtons = (x, i) => `<div class="actions" style="margin:4px 0">${['right', 'wrong'].map((v) => `<button type="button" class="ghost small mark" data-c="mark" data-k="${i}" data-v="${v}" aria-pressed="${x.mark === v}">${v === 'right' ? 'Right' : 'Wrong'}</button>`).join('')}<button type="button" class="ghost small" data-c="similar" data-k="${i}">Find similar</button><button type="button" class="ghost small" data-c="sl-add" data-k="${i}">Shortlist</button></div>`;
const cStats = (rows) => (rows?.length ? `<b>Your marks by search:</b> ${rows.map((r) => `${esc(r.search)}: ${r.right} right, ${r.wrong} wrong`).join('; ')}` : 'Mark results Right or Wrong to see which searches find good people.');

async function cMark(t) {
  const x = CS.found?.[+t.dataset.k]; if (!x) return;
  const mark = x.mark === t.dataset.v ? null : t.dataset.v;
  const { stats } = await api('/consultants/source/feedback', { method: 'POST', body: { url: x.url, job: CS.foundJob, mark, verdict: x.verdict, via: x.via, title: x.title } });
  x.mark = mark;
  t.parentElement.querySelectorAll('.mark').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === mark)));
  if ($('#cm-stats')) $('#cm-stats').innerHTML = cStats(stats);
}

const cCard = (x, i) => `<div class="small" style="margin:0 0 10px">${cLink(x.url, x.title)} ${x.tag ? `<span class="badge">${esc(x.tag)}</span> ` : ''}${x.verdict ? `<span class="badge"><b>AI: ${esc({ strong: 'Strong', maybe: 'Maybe', no: 'No' }[x.verdict])}</b></span> ` : ''}<span class="badge">${x.score}% skills seen</span>${x.place ? ' <span class="badge">location seen</span>' : ''}${x.weak ? ` <span class="badge">${esc(x.weak)}</span>` : ''}${x.why ? `<div>${esc(x.why)}${x.evidence ? ` <span class="muted">(preview says: “${esc(x.evidence)}”)</span>` : ''}</div>` : ''}${x.confirm ? `<div>Confirm on call: ${esc(x.confirm)}</div>` : ''}<div>Seen: ${x.matched.map(esc).join(', ') || 'none in the preview text'}</div>${x.missing.length ? `<div class="muted">Ask about: ${x.missing.map(esc).join(', ')}</div>` : ''}${x.snippet ? `<div class="muted">${esc(x.snippet)}</div>` : ''}${cMarkButtons(x, i)}</div>`;

// CS.found holds every result of this search; hidden ones were marked Wrong for this job.
function cDrawPeople() {
  const box = $('#cm-people'); if (!box) return;
  const all = CS.found.map((x, i) => [x, i]);
  const hidden = all.filter(([x]) => x.hidden);
  // A Right mark always wins over the automatic sorting.
  const isWeak = ([x]) => x.weak && x.mark !== 'right';
  const shown = all.filter((r) => !r[0].hidden && !isWeak(r)), weak = all.filter((r) => !r[0].hidden && isWeak(r));
  const weakOpen = box.querySelector('.cm-weak')?.open;
  const cards = (rows) => rows.map(([x, i]) => cCard(x, i)).join('');
  const ai = shown.some(([x]) => x.verdict) ? ` · AI: ${['strong', 'maybe', 'no'].map((v) => `${shown.filter(([x]) => x.verdict === v).length} ${v}`).join(', ')}` : '';
  const open = box.querySelector('.cm-hidden')?.open;
  box.innerHTML = `<p style="margin:10px 0 4px"><b>LinkedIn profiles</b> (${shown.length})${ai}</p>${cards(shown) || `<div class="muted small">${weak.length ? 'No good matches. Check Weak matches below, or drop a skill or clear the location.' : 'No profiles found. Drop a skill or clear the location.'}</div>`}
    ${weak.length ? `<details class="cm-more cm-weak"${weakOpen ? ' open' : ''}><summary>Weak matches: ${weak.length} (AI said no, student or trainee, or no skill seen)</summary>${cards(weak)}</details>` : ''}
    ${hidden.length ? `<details class="cm-more cm-hidden"${open ? ' open' : ''}><summary>Hidden: ${hidden.length} you marked Wrong for this job</summary>${cards(hidden)}</details>` : ''}
    ${CS.srcPage < 9 && !CS.noMore ? '<div class="actions" style="margin:6px 0"><button type="button" class="ghost" data-c="more">Load more profiles</button></div>' : ''}`;
}

const cRows = (r, tag) => [...(r.linkedin || []).map((x) => ({ ...x, tag })), ...(r.hidden || []).map((x) => ({ ...x, hidden: true }))];

async function cRunSource() {
  const body = cSourceBody();
  if (!body.skills.length && !body.anyOne.length) throw new Error('Set at least one skill to Must or Any one.');
  $('#cm-source').innerHTML = '<p class="muted small">Searching and checking profiles, this can take up to a minute...</p>';
  const r = await api('/consultants/source', { method: 'POST', body });
  const a = cLink;
  CS.found = cRows(r); CS.foundJob = body.title; CS.srcBody = body; CS.srcPage = 0; CS.noMore = false;
  const github = r.github === null ? '' : `<p style="margin:10px 0 4px"><b>GitHub</b> (${r.github.length})</p>${r.github.map((x) => `<div class="small">${a(x.url, x.title)}</div>`).join('')}`;
  $('#cm-source').innerHTML = `<p class="small">Searching in: <b>${esc(body.location || 'anywhere in the US')}</b></p>${r.stats ? `<p class="muted small" id="cm-stats">${cStats(r.stats)}</p>` : ''}${r.linkedin === null ? '' : '<div id="cm-people"></div>'}${r.notes.map((n) => `<p class="muted small">${esc(n)}</p>`).join('')}
    ${r.live?.length ? `<details class="cm-more"><summary>Live searches that ran</summary><p class="muted small">${r.live.map(esc).join('<br>')}</p></details>` : ''}<div class="actions" style="margin:6px 0">${r.links.map((l) => a(l.url, l.label)).join(' · ')}</div>${github}
    <p class="muted small">These are leads from search preview text, not verified matches. Confirm skills, visa, rate and interest on a call.</p>`;
  cDrawPeople();
}

// Load more (next page of the same search) or Find similar (searches built from one result). Only new people are added.
async function cMore(seed) {
  const found = CS.found, page = seed ? 0 : CS.srcPage + 1;
  const r = await api('/consultants/source', { method: 'POST', body: { ...CS.srcBody, page, seen: found.map((x) => x.url), ...(seed ? { similar: { title: seed.title, matched: seed.matched } } : {}) } });
  if (CS.found !== found || !$('#cm-people')) return; // a new search replaced this one meanwhile
  // Another click may have added some of the same people.
  const have = new Set(found.map((x) => x.url));
  const rows = cRows(r, seed ? 'new · similar' : 'new').filter((x) => !have.has(x.url));
  if (!seed) { CS.srcPage = page; CS.noMore = !rows.length && !r.notes.length; }
  if (seed) found.unshift(...rows); else found.push(...rows);
  cDrawPeople();
  const n = rows.filter((x) => !x.hidden).length;
  toast(r.notes[0] || (n ? `${n} new profile${n > 1 ? 's' : ''}${seed ? ' added at the top' : ' added at the bottom'}.` : 'No new profiles found.'));
}

async function cDeep() {
  const profile = $('#cm-deeptext').value.trim();
  if (profile.length < 200) throw new Error('Paste more of the profile: the About and Experience sections.');
  const body = cSourceBody(), box = $('#cm-deep');
  box.innerHTML = '<p class="muted small">Reading the profile...</p>';
  let r;
  try { r = await api('/consultants/source/deep', { method: 'POST', body: { ...body, profile } }); }
  catch (e) { box.innerHTML = ''; throw e; }
  const word = { yes: 'Yes', partial: 'Only mentioned', no: 'Not found', unclear: 'No proof' };
  const items = (title, list) => (list.length ? `<p style="margin:8px 0 2px"><b>${title}</b></p><ul>${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  box.innerHTML = `<div class="small"><p><span class="badge"><b>AI: ${esc({ strong: 'Strong', maybe: 'Maybe', no: 'No' }[r.verdict])}</b></span> ${esc(r.summary)}</p>
    <div class="tablewrap"><table><thead><tr><th>Skill</th><th>Need</th><th>Result</th><th>Proof from the text</th></tr></thead><tbody>${r.skills.map((s) => `<tr><td>${esc(s.skill)}</td><td>${esc(s.need)}</td><td>${word[s.status]}</td><td>${esc(s.evidence)}</td></tr>`).join('')}</tbody></table></div>
    ${items('Gaps', r.gaps)}${items('Ask on the call', r.questions)}
    ${r.message ? `<label>First message (edit before sending)<textarea id="cb-msg" rows="3">${esc(r.message)}</textarea></label><div class="actions"><button type="button" class="ghost small" data-c="bcopy" data-k="msg">Copy message</button></div>` : ''}
    <label>Candidate name<input id="sl-name" maxlength="200"></label><label>Profile link (optional)<input id="sl-url" maxlength="300"></label><div class="actions" style="margin:6px 0"><button type="button" class="ghost" data-c="sl-deep">Save to shortlist</button></div></div>`;
  CS.deep = { check: r, job: body.title };
}

async function cSave(body) {
  const r = await api('/consultants/shortlist', { method: 'POST', body });
  toast(r.added ? 'Added to shortlist.' : `Already in shortlist (${r.status}).`);
}

// Today in the recruiter's own time zone, plus some days.
const slDay = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const slOpen = (r) => !['placed', 'rejected'].includes(r.status);

async function cDrawShortlist() {
  const { rows, statuses } = await api('/consultants/shortlist');
  CS.sl = rows;
  const box = $('#cs-body'); if (!box || CS.tab !== 'short') return;
  const due = rows.filter((r) => slOpen(r) && r.follow_up && r.follow_up <= slDay()).length;
  const proof = (c) => (c?.skills?.length ? `<details><summary>AI: ${esc(c.verdict)}</summary>${c.skills.map((s) => `<div>${esc(s.skill)}: ${esc(s.status)}${s.evidence ? ` (“${esc(s.evidence)}”)` : ''}</div>`).join('')}</details>` : '');
  box.innerHTML = rows.length ? `<p><b>${due}</b> follow-up${due === 1 ? '' : 's'} due today or earlier.</p><div class="tablewrap"><table><thead><tr><th>Candidate</th><th>Job</th><th>Status</th><th>Follow up</th><th>Note</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.url ? cLink(r.url, r.name) : esc(r.name)}${slOpen(r) && r.follow_up && r.follow_up <= slDay() ? ' <span class="badge">due</span>' : ''}${proof(r.check_result)}</td><td>${esc(r.job)}</td>
    <td><select data-sl="status" data-id="${r.id}" aria-label="Status">${statuses.map((s) => `<option${s === r.status ? ' selected' : ''}>${s}</option>`).join('')}</select></td>
    <td><input type="date" data-sl="follow_up" data-id="${r.id}" value="${esc(r.follow_up || '')}" aria-label="Follow up date"></td>
    <td><input data-sl="note" data-id="${r.id}" value="${esc(r.note)}" maxlength="1000" aria-label="Note"></td>
    <td><button type="button" class="ghost small danger" data-c="sl-del" data-id="${r.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">Nobody yet. Press Shortlist on a search result, or save a Deep check.</p>';
}

document.addEventListener('change', async (ev) => {
  const t = ev.target;
  try {
    if (t.id === 'cm-deepfile' && t.files[0]) {
      const form = new FormData(); form.append('file', t.files[0]);
      $('#cm-deeptext').value = (await api('/consultants/source/resume-text', { method: 'POST', form })).text;
      $('#cm-deep').innerHTML = '';
      toast('Resume read. Press Run deep check.');
    } else if (t.dataset.sl) {
      const body = { [t.dataset.sl]: t.value };
      // Marking someone messaged sets a follow-up in two days, unless a later date is already there.
      const old = CS.sl.find((r) => String(r.id) === t.dataset.id);
      if (body.status === 'messaged' && !(old?.follow_up > slDay())) body.follow_up = slDay(2);
      await api('/consultants/shortlist/' + t.dataset.id, { method: 'PATCH', body });
      if (t.dataset.sl !== 'note') await cDrawShortlist();
    }
  } catch (e) { toast(e.message, true); }
});

async function cBoolCopy(k) {
  const el = $('#cb-' + k); if (!el || !el.value) return;
  try { await navigator.clipboard.writeText(el.value); } catch { el.select(); document.execCommand('copy'); }
  toast('Copied.');
}

async function cRunSearch(page) {
  const v = (s) => ($(s)?.value || '').trim();
  const p = new URLSearchParams({ page });
  [['q', '#cs-q'], ['skills', '#cs-skills'], ['work_auth', '#cs-auth'], ['state', '#cs-state'], ['max_rate', '#cs-rate']].forEach(([k, s]) => { if (v(s)) p.set(k, v(s)); });
  if ($('#cs-remote')?.checked) p.set('remote', 'true');
  if ($('#cs-reloc')?.checked) p.set('relocate', 'true');
  const r = await api('/consultants/search?' + p);
  CS.page = r.page;
  const pages = Math.max(1, Math.ceil(r.total / r.size));
  const note = r.searched_others ? '' : '<p class="muted small">Only your own profiles are shown. Profiles from other companies appear once your account is approved.</p>';
  const terms = new Set(`${v('#cs-q')} ${v('#cs-skills').replace(/,/g, ' ')}`.toLowerCase().split(/\s+/).filter((w) => w && !w.startsWith('-')).map((w) => w.replace(/^["']+|["']+$/g, '')).filter((w) => w.length > 1 && w !== 'or' && w !== 'and'));
  const cHit = (s) => [...terms].some((w) => String(s).toLowerCase().includes(w));
  const cAgo = (d) => { const n = Math.floor((Date.now() - new Date(d)) / 864e5); return n < 1 ? 'today' : n < 31 ? n + ' d ago' : n < 365 ? Math.floor(n / 30) + ' mo ago' : Math.floor(n / 365) + ' yr ago'; };
  const rows = r.rows.map((x) => {
    const sk = [...(x.skills || [])].sort((a, b) => cHit(b) - cHit(a));
    const chip = (s) => `<span class="cx-sk${cHit(s) ? ' hit' : ''}" title="${esc(s)}">${esc(s)}</span>`;
    const more = sk.length > 12 ? `<details class="cx-more"><summary>Show More (${sk.length - 12})</summary><div class="cx-skills">${sk.slice(12).map(chip).join('')}</div></details>` : '';
    return `<div class="ccard cx">
    <div class="cx-head"><button type="button" class="cname" data-c="view" data-id="${x.id}">${esc(x.full_name)}</button><span class="cx-title">${esc(x.title)}</span>${x.mine ? '<span class="badge">yours</span>' : ''}</div>
    <div class="cx-top"><div class="cx-av" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg></div>
      <div class="cx-info">
        <div class="cx-col"><div><span class="muted">Preferred:</span> ${esc((x.engagement || []).join(' / ') || 'Not set')}</div><div><span class="muted">Location:</span> ${esc(cWhere(x) || 'Not set')}</div><div><span class="muted">Rate:</span> ${x.rate_usd_hr != null ? '$' + esc(x.rate_usd_hr) + '/hr' : 'No rate disclosed'}</div></div>
        <div class="cx-col"><div><span class="muted">Years Exp:</span> ${x.experience_yrs != null ? esc(x.experience_yrs) : 'Not disclosed'}</div><div><span class="muted">Updated:</span> ${esc(cAgo(x.updated_at))}</div><div><span class="muted">Work auth:</span> ${esc(x.work_auth || 'Not set')}</div></div>
        <div class="cx-col"><div>${x.relocate ? 'Willing to relocate' : 'Not willing to relocate'}</div><div><span class="muted">Remote:</span> ${x.remote_ok ? 'Yes' : 'No'}</div><div><span class="muted">Available:</span> ${x.available_from ? esc(cDate(x.available_from)) : 'Now'}</div></div>
      </div></div>
    <div class="cx-skills">${sk.length ? sk.slice(0, 12).map(chip).join('') : '<span class="muted small">No skills listed</span>'}</div>${more}
    <div class="cx-foot"><span class="muted small">${x.mine ? '' : 'Contact hidden'}</span><div class="r"><button type="button" class="ghost small" data-c="view" data-id="${x.id}">View</button></div></div></div>`;
  }).join('');
  $('#cs-results').innerHTML = `${note}${r.rows.length ? `<div class="panel"><div class="cs-list">${rows}</div>
    <div class="actions" style="margin-top:10px;align-items:center"><span class="muted small">${num(r.total)} found · page ${r.page} of ${pages}</span>
    ${r.page > 1 ? `<button type="button" class="ghost small" data-c="page" data-p="${r.page - 1}">Previous</button>` : ''}${r.page < pages ? `<button type="button" class="ghost small" data-c="page" data-p="${r.page + 1}">Next</button>` : ''}</div></div>` : '<div class="panel"><p>No consultants match. Try fewer filters.</p></div>'}`;
}

function cDrawMine() {
  $('#cs-body').innerHTML = CS.mine.length ? `<div class="panel"><div class="actions" style="padding:12px 12px 0"><button type="button" id="hl-btn" data-c="hotlist" disabled>Send hotlist</button> <button type="button" id="hp-btn" class="ghost" data-c="post" disabled>Post to feed</button> <span class="muted small" id="hl-n">Select consultants to include</span></div><div class="tablewrap"><table><thead><tr><th></th><th>Consultant</th><th>Skills</th><th>Status</th><th>Visibility</th><th>Resume</th><th></th></tr></thead><tbody>
    ${CS.mine.map((x) => `<tr><td><input type="checkbox" class="hsel" data-c="hsel" data-id="${x.id}" aria-label="Select for hotlist"></td><td><b>${esc(x.full_name)}</b><br><span class="muted small">${esc(x.title)}</span></td><td>${cChips(x.skills)}</td><td>${esc(x.status)}</td><td>${esc(x.visibility)}</td><td>${x.has_file ? 'Yes' : (x.has_resume ? 'Text only' : '–')}</td>
    <td><div class="actions"><button type="button" class="ghost small" data-c="edit" data-id="${x.id}">Edit</button><button type="button" class="ghost small" data-c="del" data-id="${x.id}">Delete</button></div></td></tr>`).join('')}</tbody></table></div></div>`
    : '<div class="panel"><h3 style="margin-top:0">Start by adding your resumes</h3><p class="muted">Upload PDF or DOCX files and a private profile is made for each one. Then paste a job description in JD match.</p><div class="actions"><button type="button" data-c="bulk">Upload resumes</button><button type="button" class="ghost" data-c="new">Add one by hand</button></div></div>';
}

// ---------- hotlist feed ----------
async function cDrawFeed() {
  $('#cs-body').innerHTML = `<div style="max-width:680px;margin:0 auto"><div class="panel"><div style="display:flex;gap:10px;align-items:center">${cAvatar(me.name)}<button type="button" class="ghost" data-c="tab" data-t="mine" style="flex:1;text-align:left;border-radius:24px">Share your hotlist: select consultants</button></div></div>
  <div class="panel"><div style="${cGrid}">
    <label>Skills (all of)<input id="hf-skills" placeholder="java, aws"></label>
    <label>Work auth<select id="hf-auth"><option value="">Any</option>${C_AUTH.map((a) => `<option>${a}</option>`).join('')}</select></label>
    <label>State<input id="hf-state" placeholder="TX"></label></div>
    <div class="actions"><button type="button" data-c="feed">Filter</button> </div></div><div id="hf-results"></div></div>`;
  await cRunFeed();
}

async function cRunFeed() {
  const p = new URLSearchParams({ skills: $('#hf-skills').value, work_auth: $('#hf-auth').value, state: $('#hf-state').value });
  const r = await api('/consultants/hotlists?' + p);
  const note = r.searched_others ? '' : '<p class="muted small">Only your own posts are shown. Posts from other companies appear once your account is approved.</p>';
  $('#hf-results').innerHTML = note + (r.rows.length ? r.rows.map(cPostCard).join('') : '<div class="panel"><p>No live hotlists match.</p></div>');
}

const cAvatar = (name, photo, size = 44) => String(photo || '').startsWith('data:image/jpeg;base64,') ? `<img src="${esc(photo)}" alt="" style="width:${size}px;height:${size}px;flex:none;border-radius:50%;object-fit:cover">` : `<div aria-hidden="true" style="width:${size}px;height:${size}px;flex:none;border-radius:50%;background:#1f5fa8;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700">${esc((Array.from(String(name || '').trim())[0] || '?').toUpperCase())}</div>`;
const cSince = (d) => { const m = Math.max(0, Math.floor((Date.now() - new Date(d)) / 6e4)); return m < 1 ? 'just now' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd'; };

function cPostCard(h) {
  const person = (x) => `<div style="padding:10px 0;border-top:1px solid rgba(128,128,128,.25)">
    <button type="button" class="cname" data-c="view" data-id="${x.id}">${esc(x.full_name)}</button> <span class="muted small">${esc(x.title)}</span>
    <div class="muted small">${[x.experience_yrs != null ? x.experience_yrs + ' yrs' : '', x.work_auth, cWhere(x)].filter(Boolean).map(esc).join(' · ')}</div>
    <div>${cChips(x.skills)}</div></div>`;
  const more = h.people.slice(3);
  return `<article class="panel">
    <div style="display:flex;gap:10px;align-items:center">${cAvatar(h.author_name || h.company, h.author_photo)}<div>${h.author_name ? `<button type="button" class="cname" data-c="person" data-id="${h.author_id}">${esc(h.author_name)}</button>${h.author_headline ? `<div class="muted small">${esc(h.author_headline)}</div>` : ''}` : ''}<button type="button" class="cname" data-c="company" data-id="${h.company_id}">${esc(h.company)}</button>${h.mine ? ' <span class="badge">yours</span>' : ''}<div class="muted small">${cSince(h.created_at)} · ${h.people.length} consultant(s) · expires ${esc(cDate(h.expires_at))}</div></div></div>
    <p style="margin:12px 0;font-size:16px;overflow-wrap:anywhere">${cTags(h.title)}</p>
    ${h.people.slice(0, 3).map(person).join('')}
    ${more.length ? `<details><summary>See ${more.length} more</summary>${more.map(person).join('')}</details>` : ''}
    ${h.mine ? `<div class="actions" style="margin-top:8px"><button type="button" class="ghost small" data-c="post-del" data-id="${h.id}">Delete post</button></div>` : ''}</article>`;
}

async function cDrawCompany() {
  const id = CS.company || 'me';
  const c = await api('/consultants/companies/' + id);
  const posts = (await api('/consultants/hotlists?company=' + c.id)).rows;
  const edit = c.can_edit ? `<details class="panel"${c.about ? '' : ' open'}><summary><b>Edit profile</b></summary>
    <p class="muted small">Other approved companies can see everything you enter here.</p>
    <label>About<textarea id="co-about" rows="4" maxlength="1000">${esc(c.about)}</textarea></label>
    <label>Location<input id="co-location" maxlength="80" value="${esc(c.location)}"></label>
    <label>Website<input id="co-website" maxlength="200" value="${esc(c.website)}" placeholder="yourcompany.com"></label>
    <label>Public contact email (optional)<input id="co-email" maxlength="200" value="${esc(c.contact_email)}"></label>
    <div class="actions"><button type="button" data-c="co-save">Save</button></div></details>` : '';
  $('#cs-body').innerHTML = `<div style="max-width:680px;margin:0 auto"><div class="panel">
    <div style="display:flex;gap:12px;align-items:center">${cAvatar(c.name)}<div><h2 style="margin:0">${esc(c.name)}</h2><div class="muted small">${esc(c.location)}</div></div></div>
    ${c.about ? `<p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(c.about)}</p>` : '<p class="muted">No description yet.</p>'}
    <p class="small">${c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener noreferrer nofollow">Website</a>` : ''} ${c.contact_email ? `<a href="mailto:${esc(c.contact_email)}">${esc(c.contact_email)}</a>` : ''}</p></div>
    ${edit}<h3>Live hotlists</h3>${posts.length ? posts.map(cPostCard).join('') : '<div class="panel"><p>No live hotlists.</p></div>'}</div>`;
}

async function cCompanySave() {
  await api('/consultants/companies/me', { method: 'PUT', body: { about: $('#co-about').value, location: $('#co-location').value, website: $('#co-website').value, contact_email: $('#co-email').value } });
  toast('Profile saved.');
  await cDrawCompany();
}

// ---------- feed ----------
const FEED_SKILLS = ['Java', '.NET', 'Python', 'React', 'Angular', 'Node.js', 'AWS', 'Azure', 'GCP', 'Kubernetes', 'OpenShift', 'Docker', 'Kafka', 'Apigee', 'MongoDB', 'Oracle', 'SQL Server', 'Salesforce', 'SAP', 'DevOps', 'Snowflake', 'ServiceNow'];
const cFindSkills = (text) => FEED_SKILLS.filter((k) => new RegExp(`(^|[^a-z0-9])${k.replace(/[.+]/g, '\\$&')}($|[^a-z0-9])`, 'i').test(text)).slice(0, 8);

// Reads the obvious facts out of a pasted JD, so the poster types less and readers can scan.
function cJdFacts(text) {
  const line = (label) => (text.match(new RegExp(`^[ \\t*]*(?:${label})[ \\t]*[:\\-–][ \\t]*(.+)$`, 'im'))?.[1] || '').trim();
  const years = text.match(/(\d{1,2})\s*\+?\s*(?:years|yrs)/i)?.[1];
  const visa = [...new Set((text.match(/\b(USC|US Citizens?|GC|Green Card|H1B|H-1B|OPT|CPT|EAD|TN)\b/g) || []))].slice(0, 4).join(', ');
  const terms = [...new Set((text.match(/\b(C2C|W2|1099|Contract|Full[- ]time|Remote|Hybrid|Onsite)\b/gi) || []).map((x) => x.toLowerCase()))]
    .map((x) => ({ c2c: 'C2C', w2: 'W2' }[x] || x[0].toUpperCase() + x.slice(1)));
  return {
    title: line('role name|role|job title|title|position').slice(0, 120),
    location: line('location|work location|job location').slice(0, 80),
    chips: [years && `${years}+ years`, visa, ...terms].filter(Boolean).slice(0, 5),
  };
}

// A consultant fits when they share at least half of the job's skills, up to two.
function cBenchFit(skills) {
  const want = skills.map((k) => k.toLowerCase()), need = Math.min(2, Math.ceil(want.length / 2));
  return want.length ? (CS.bench || []).filter((c) => c.status !== 'placed' && (c.skills || []).filter((k) => want.includes(k.toLowerCase())).length >= need) : [];
}

const HASHTAG = /(^|\s)#([A-Za-z][A-Za-z0-9_]{1,30})/g;
// Escapes text and turns #tags into buttons that filter the feed.
const cTags = (text) => esc(text).replace(HASHTAG, (_m, before, tag) => `${before}<button type="button" class="cname" data-c="feed-skill" data-t="#${tag}">#${tag}</button>`);

const postKey = (x) => `${x.kind === 'hotlist' ? 'hotlist' : 'feed'}:${x.id}`;
const postStats = (key) => (CS.social[key] ||= { likes: 0, comments: 0, liked: false, saved: false });
const postUrl = (key) => `/consultants/posts/${key.replace(':', '/')}`;

function cSocial(x) {
  const key = postKey(x), n = postStats(key), open = CS.openComments.has(key), list = CS.comments[key];
  const btn = (act, label, on) => `<button type="button" class="ghost feed-act${on ? ' on' : ''}" data-c="${act}" data-k="${key}" ${on === undefined ? '' : `aria-pressed="${!!on}"`}>${label}</button>`;
  return `<div class="feed-social">${btn('post-like', `${n.liked ? 'Liked' : 'Like'}${n.likes ? ' · ' + n.likes : ''}`, n.liked)}
    <button type="button" class="ghost feed-act" data-c="post-comments" data-k="${key}" aria-expanded="${open}">Comment${n.comments ? ' · ' + n.comments : ''}</button>
    ${btn('post-save', n.saved ? 'Saved' : 'Save', n.saved)}
    ${x.kind === 'hotlist' ? '' : `<button type="button" class="ghost feed-act" data-c="feed-copy" data-id="${x.id}">Copy</button>`}
    ${!x.mine ? `<button type="button" class="ghost feed-act del" data-c="post-report" data-k="${key}">Report</button>` : x.kind === 'hotlist' ? '' : `<button type="button" class="ghost feed-act del" data-c="feed-del" data-id="${x.id}">Delete</button>`}</div>
    ${open ? `<div class="feed-comments">${!list ? '<p class="muted small">Loading…</p>' : list.map((m) => `<div class="feed-comment">${cAvatar(m.author_name || m.company, m.author_photo, 32)}<div><div><b>${esc(m.author_name || m.company)}</b> <span class="muted small">${m.author_name ? esc(m.company) + ' · ' : ''}${cSince(m.created_at)}</span></div>
      <div class="feed-comment-text">${cTags(m.body)}</div></div>${m.can_delete ? `<button type="button" class="ghost feed-act del" data-c="comment-del" data-k="${key}" data-id="${m.id}">Delete</button>` : ''}</div>`).join('')}
      <form class="feed-reply" data-k="${key}"><input name="body" maxlength="500" required autocomplete="off" aria-label="Write a comment" placeholder="Write a comment…" value="${esc(CS.drafts[key] || '')}"><button type="submit" class="small">Post</button></form></div>` : ''}`;
}

async function cLoadComments(key) {
  CS.comments[key] = (await api(postUrl(key) + '/comments')).rows;
  postStats(key).comments = CS.comments[key].length;
  cFeedList();
}

async function cPostAction(c, key, id) {
  const n = postStats(key), mark = (kind, on) => api(postUrl(key) + '/mark', { method: 'POST', body: { kind, on } });
  if (c === 'post-like') { n.likes = (await mark('like', !n.liked)).likes; n.liked = !n.liked; }
  if (c === 'post-save') { await mark('save', !n.saved); n.saved = !n.saved; toast(n.saved ? 'Saved. Find it in the Saved tab.' : 'Removed from Saved.'); }
  if (c === 'post-report') {
    if (!confirm('Report this post? It will be hidden for your company.')) return;
    await mark('report', true);
    CS.feedItems = CS.feedItems.filter((x) => postKey(x) !== key);
    toast('Reported and hidden.');
  }
  if (c === 'post-comments') {
    if (CS.openComments.delete(key)) return cFeedList();
    CS.openComments.add(key); cFeedList();
    return cLoadComments(key);
  }
  if (c === 'comment-del') { if (!confirm('Delete this comment?')) return; await api('/consultants/comments/' + id, { method: 'DELETE' }); return cLoadComments(key); }
  cFeedList();
}

// Turns pasted JD text into headings, bullet lists and paragraphs. Every line is escaped.
function cJdHtml(text) {
  let out = '', list = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const bullet = line.match(/^(?:[-*•●▪◦]|\d{1,2}[.)])\s+(.*)$/);
    if (bullet) { out += `${list ? '' : '<ul>'}<li>${cTags(bullet[1])}</li>`; list = true; continue; }
    if (list) { out += '</ul>'; list = false; }
    const head = line.length < 60 && !/[.,;]$/.test(line) && (/:$/.test(line) || /^(required|preferred|key|roles?|responsibilities|qualifications|skills|job description|must have|nice to have)\b[^:]*$/i.test(line));
    out += head ? `<h4>${esc(line.replace(/:$/, ''))}</h4>` : `<p>${cTags(line)}</p>`;
  }
  return out + (list ? '</ul>' : '');
}

function cFeedCard(f) {
  const job = f.kind === 'job';
  // The card already shows title and location, so those lines are left out of the text.
  const body = job ? f.body.replace(/^[ \t]*(role name|role|job title|title|position|job location|work location|location)[ \t]*[:\-–].*$/gim, '').trim() : f.body;
  const long = body.length > 280 || body.split('\n').length > 4;
  const skills = job ? cFindSkills(`${f.title}\n${f.body}`) : [], facts = job ? cJdFacts(f.body) : null, fit = job ? cBenchFit(skills) : [];
  const have = new Set((CS.bench || []).filter((c) => c.status !== 'placed').flatMap((c) => (c.skills || []).map((k) => k.toLowerCase())));
  const meta = job ? [f.location, ...facts.chips.filter((x) => x.toLowerCase() !== String(f.location).toLowerCase())].filter(Boolean) : [];
  return `<article class="panel feed-card feed-${job ? 'job' : 'update'}">
    <div class="prof-row">${cAvatar(f.author_name || f.company, f.author_photo)}<div>${f.author_name ? `<button type="button" class="cname" data-c="person" data-id="${f.author_id}">${esc(f.author_name)}</button> · ` : ''}<button type="button" class="cname" data-c="company" data-id="${f.company_id}">${esc(f.company)}</button>
    <div class="muted small">${f.author_headline ? esc(f.author_headline) + ' · ' : ''}${cSince(f.created_at)}</div></div>${job ? '<span class="feed-kind">Job</span>' : ''}</div>
    ${job ? `<h3 class="feed-title">${esc(f.title)}</h3>` : ''}
    ${meta.length ? `<ul class="feed-meta">${meta.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${skills.length ? `<div class="feed-skills">${skills.map((k) => `<span class="${have.has(k.toLowerCase()) ? 'have' : ''}"${have.has(k.toLowerCase()) ? ' title="Someone on your bench has this skill"' : ''}>${esc(k)}</span>`).join('')}</div>` : ''}
    <div class="feed-body${job ? ' jd' : ' plain'}${long ? ' clamp' : ''}">${job ? cJdHtml(body) : cTags(body)}</div>
    ${long ? '<button type="button" class="cname" data-c="feed-more" aria-expanded="false">See more</button>' : ''}
    ${fit.length ? `<div class="feed-fit"><b>${fit.length} on your bench may fit</b>${fit.slice(0, 3).map((c) => `<button type="button" class="ghost feed-person" data-c="view" data-id="${c.id}">${cAvatar(c.full_name, null, 24)}${esc(c.full_name)}</button>`).join('')}</div>` : ''}
    ${job || (!f.mine && f.contact_email) ? `<div class="feed-foot">${job ? `<button type="button" class="small" data-c="feed-match" data-id="${f.id}">Match my consultants</button>` : ''}
    ${!f.mine && f.contact_email ? `<a class="feed-act" href="mailto:${esc(f.contact_email)}?subject=${encodeURIComponent(f.title || 'Your post on HiringArrow')}">Email ${esc(f.company)}</a>` : ''}</div>` : ''}</article>`;
}

const cPostText = (f) => [f.title, f.location, f.body].filter(Boolean).join('\n');

const cFits = (x) => x.kind === 'job' && !x.mine && cBenchFit(cFindSkills(`${x.title}\n${x.body}`)).length > 0;
const FEED_TABS = { all: () => true, job: (x) => x.kind === 'job', hotlist: (x) => x.kind === 'hotlist', update: (x) => x.kind === 'update', fit: cFits, saved: (x) => postStats(postKey(x)).saved };

function cFeedList() {
  const show = CS.feed || 'all', word = (CS.feedQ || '').trim().toLowerCase();
  // A #tag matches the whole tag only, so #java does not also find #javascript.
  const has = /^#\w+$/.test(word) ? (t) => new RegExp(`${word}(?!\\w)`).test(t) : (t) => t.includes(word);
  const items = CS.feedItems.filter((x) => FEED_TABS[show](x)
    && (!word || has([x.title, x.body, x.location, x.company, x.author_name, ...(x.people || []).flatMap((p) => [p.title, ...(p.skills || [])])].join(' ').toLowerCase())));
  const empty = word ? 'No posts match your search.' : show === 'saved' ? 'Nothing saved yet. Use Save on a post.' : show === 'fit' ? 'No jobs from other companies match your bench right now.' : 'No posts yet. Be the first to post.';
  $('#feed-list').innerHTML = items.map((x) => (x.kind === 'hotlist' ? cPostCard(x) : cFeedCard(x)).replace(/<\/article>$/, () => cSocial(x) + '</article>')).join('')
    || `<div class="panel"><p class="muted">${empty}</p></div>`;
  for (const b of document.querySelectorAll('[data-c=feed-tab]')) {
    b.classList.toggle('on', b.dataset.t === show);
    b.querySelector('span').textContent = CS.feedItems.filter(FEED_TABS[b.dataset.t]).length;
  }
}

async function feedPage() {
  const [posts, hot, me, bench, social] = await Promise.all([api('/consultants/feed'), api('/consultants/hotlists'), api('/consultants/people/me'), api('/consultants/mine').catch(() => null), api('/consultants/social')]);
  CS.social = social.posts; CS.comments = {}; CS.openComments = new Set(); CS.drafts = {};
  CS.bench = bench?.rows || [];
  CS.feedItems = [...posts.rows, ...hot.rows.map((h) => ({ ...h, kind: 'hotlist' }))].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const show = CS.feed || 'all', count = (k) => CS.feedItems.filter((x) => x.kind === k).length;
  const tab = (k, l) => `<button type="button" class="${show === k ? 'on' : ''}" data-c="feed-tab" data-t="${k}">${l} <span></span></button>`;
  // Skills asked for most often in the live job posts; a click searches the feed for one.
  const demand = {};
  for (const j of CS.feedItems.filter((x) => x.kind === 'job')) for (const k of cFindSkills(`${j.title}\n${j.body}`)) demand[k] = (demand[k] || 0) + 1;
  const top = Object.entries(demand).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const tags = {};
  for (const x of CS.feedItems) for (const t of new Set([...`${x.title} ${x.body || ''}`.matchAll(HASHTAG)].map((m) => m[2].toLowerCase()))) tags[t] = (tags[t] || 0) + 1;
  const trending = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const name = me.full_name || me.company, under = me.headline || (me.full_name ? me.company : '');
  const jobs = CS.feedItems.filter((x) => x.kind === 'job').slice(0, 5);
  const short = (k, l) => `<button type="button" data-c="feed-tab" data-t="${k}" class="ghost feed-short">${l} <span></span></button>`;
  await shell('feed', `<div class="prof feed">
    <aside class="feed-left"><div class="panel feed-me"><div class="prof-cover"></div>${cAvatar(name, me.photo, 72)}<button type="button" class="cname" data-c="person" data-id="${me.id}">${esc(name)}</button>${under ? `<div class="muted small">${esc(under)}</div>` : ''}${me.location ? `<div class="muted small">${esc(me.location)}</div>` : ''}
      <div class="feed-stats"><div><b>${CS.feedItems.filter((x) => x.mine).length}</b>your live posts</div><div><b>${CS.bench.length}</b>on your bench</div></div></div>
    <div class="panel feed-links">${short('saved', 'Saved posts')}${short('fit', 'Jobs for my bench')}<button type="button" class="ghost feed-short" data-c="tab" data-t="mine" data-go="1">My hotlists</button><a class="feed-short" href="#/consultants">My consultants</a></div></aside>
    <div class="feed-center">
    <div class="panel feed-composer"><div class="prof-row">${cAvatar(name, me.photo)}<button type="button" class="feed-start" data-c="feed-new" data-t="update">Share an update…</button></div>
    <div class="feed-make"><button type="button" class="ghost feed-act" data-c="feed-new" data-t="job">${icon('consultants')}Post a job</button><button type="button" class="ghost feed-act" data-c="tab" data-t="mine" data-go="1">${icon('contacts')}Post a hotlist</button></div></div>
    ${posts.searched_others ? '' : '<div class="banner">Your account is waiting for approval. Posts from other companies will appear once it is approved.</div>'}
    <div class="feed-bar"><input type="search" id="feed-q" aria-label="Search posts" placeholder="Search by skill, title, city or company" value="${esc(CS.feedQ || '')}">
    <div class="tabs">${tab('all', 'All')}${tab('job', 'Jobs')}${tab('hotlist', 'Hotlists')}${tab('update', 'Updates')}${tab('fit', 'For my bench')}${tab('saved', 'Saved')}</div></div>
    <div id="feed-list"></div></div>
    <aside>${jobs.length ? `<div class="panel"><h3>Latest jobs</h3>${jobs.map((j) => `<button type="button" class="ghost feed-news" data-c="feed-skill" data-t="${esc(j.title)}"><b>${esc(j.title)}</b><span>${esc(j.company)} · ${cSince(j.created_at)}</span></button>`).join('')}</div>` : ''}
    ${top.length ? `<div class="panel"><h3>Skills in demand</h3><div class="feed-demand">${top.map(([k, n]) => `<button type="button" class="ghost" data-c="feed-skill" data-t="${esc(k)}">${esc(k)} <span>${n}</span></button>`).join('')}</div></div>` : ''}
    ${trending.length ? `<div class="panel"><h3>Trending hashtags</h3><div class="feed-demand">${trending.map(([k, n]) => `<button type="button" class="ghost" data-c="feed-skill" data-t="#${esc(k)}">#${esc(k)} <span>${n}</span></button>`).join('')}</div></div>` : ''}</aside></div>`);
  cFeedList();
  $('#feed-q').addEventListener('input', (e) => { CS.feedQ = e.target.value; cFeedList(); });
  $('#feed-list').addEventListener('input', (e) => { const f = e.target.closest('.feed-reply'); if (f) CS.drafts[f.dataset.k] = e.target.value; });
  $('#feed-list').addEventListener('submit', (e) => {
    e.preventDefault();
    const { k } = e.target.dataset, body = e.target.elements.body.value;
    busy(e.target.querySelector('button'), async () => { await api(postUrl(k) + '/comments', { method: 'POST', body: { body } }); delete CS.drafts[k]; await cLoadComments(k); });
  });
}

function cFeedNew(kind) {
  const job = kind === 'job';
  modal(`<h2>${job ? 'Post a job' : 'Write an update'}</h2>
    <p class="muted small">Approved companies can see this for 30 days. Phone numbers and email addresses are hidden. Add #hashtags to be found.</p>
    <label>${job ? 'Paste the job description' : 'Your update'}<textarea id="fp-body" rows="6" maxlength="2000" style="min-height:120px;font:inherit" autofocus></textarea></label>
    ${job ? '<div class="pf-two"><label>Job title<input id="fp-title" maxlength="120" placeholder="Java Developer"></label><label>Location<input id="fp-location" maxlength="80" placeholder="Dallas, TX or Remote"></label></div>' : ''}
    <div class="actions pf-end"><button type="button" class="ghost" data-c="close">Cancel</button><button type="button" data-c="feed-save" data-t="${kind}">Post</button></div>`);
  if (!job) return;
  // Fill title and location from the JD, but never overwrite what was typed by hand.
  const typed = new Set();
  for (const id of ['title', 'location']) $(`#fp-${id}`).addEventListener('input', () => typed.add(id));
  $('#fp-body').addEventListener('input', (e) => {
    const found = cJdFacts(e.target.value);
    for (const id of ['title', 'location']) if (!typed.has(id)) $(`#fp-${id}`).value = found[id];
  });
}

async function cFeedSave(kind) {
  await api('/consultants/feed', { method: 'POST', body: { kind, title: $('#fp-title')?.value, location: $('#fp-location')?.value, body: $('#fp-body').value } });
  closeModal();
  toast('Posted.');
  CS.feed = 'all';
  await feedPage();
}

// ---------- personal profile ----------
async function profilePage(id) {
  const u = await api('/consultants/people/' + (id || 'me'));
  CS.me = u; CS.photo = u.photo;
  // Posts need an approved account, so a pending one still sees the profile.
  const all = await api('/consultants/hotlists').then((r) => r.rows, () => []);
  const posts = all.filter((h) => h.author_id === u.id), others = all.filter((h) => h.author_id !== u.id).slice(0, 4);
  const bench = u.mine ? await api('/consultants/mine').catch(() => null) : null;
  const rows = bench?.rows || [];
  const steps = [u.photo, u.full_name, u.headline, u.location, u.about], done = steps.filter(Boolean).length;
  const jump = (label, cls) => `<button type="button" class="${cls}" data-c="tab" data-t="mine" data-go="1">${label}</button>`;
  const mails = u.mine ? await api('/me/emails').catch(() => null) : null;
  const logins = mails ? `<div class="panel"><h3>Login emails</h3><div class="prof-item small">${esc(mails.primary)} <span class="muted">(account)</span></div>${mails.extra.map((m) => `<div class="prof-item small">${esc(m.email)} <span class="muted">${m.verified ? '' : '(not confirmed)'}</span> <button type="button" class="ghost small" data-c="em-del" data-id="${m.id}">Remove</button></div>`).join('')}${mails.extra.some((m) => m.verified) ? '' : '<p class="muted small">Add your personal Gmail so you keep this account if your company email stops working.</p>'}<button type="button" class="ghost small" data-c="em-add">Add email</button></div>` : '';
  const side = logins + (u.mine && done < steps.length ? `<div class="panel"><h3>Profile ${done * 20}% complete</h3><progress max="100" value="${done * 20}"></progress><p class="muted small">A photo and headline help recruiters recognise you.</p></div>` : '')
    + (others.length ? `<div class="panel"><h3>Latest hotlists</h3>${others.map((h) => `<div class="prof-item"><button type="button" class="cname" data-c="company" data-id="${h.company_id}">${esc(h.company)}</button><div class="small">${esc(h.title)}</div></div>`).join('')}</div>` : '');
  await shell('me', `<div class="prof"><div class="prof-main"><div class="panel prof-top"><div class="prof-cover"></div>
    <div class="prof-body"><div class="prof-head"><div class="prof-photo">${cAvatar(u.full_name || u.company, u.photo, 112)}</div>
    ${u.mine ? '<button type="button" class="ghost" data-c="pf-edit">Edit profile</button>' : ''}</div>
    <h1>${esc(u.full_name || u.company)}</h1>${u.headline ? `<p class="prof-headline">${esc(u.headline)}</p>` : ''}
    <p class="muted small">${u.location ? esc(u.location) + ' · ' : ''}<button type="button" class="cname" data-c="company" data-id="${u.company_id}">${u.full_name ? esc(u.company) : 'View company page'}</button></p></div></div>
    ${u.about ? `<div class="panel"><h2>About</h2><p class="prof-about">${esc(u.about)}</p></div>` : ''}
    ${rows.length ? `<div class="panel"><div class="prof-head"><h2>Bench (${bench.total})</h2>${jump('See all', 'ghost small')}</div>${rows.slice(0, 5).map((x) => `<div class="prof-item"><button type="button" class="cname" data-c="view" data-id="${x.id}">${esc(x.full_name)}</button> <span class="muted small">${esc(x.title)}</span><div>${cChips((x.skills || []).slice(0, 6))}</div></div>`).join('')}</div>` : ''}
    ${posts.length ? `<h2>Hotlists</h2>${posts.map(cPostCard).join('')}` : `<div class="panel"><h2>Hotlists</h2><p class="muted">${!u.mine ? 'No live hotlists.' : rows.length ? 'Share your available consultants with recruiters.' : 'Add your consultants, then share them as a hotlist.'}</p>${u.mine ? jump(rows.length ? 'Post a hotlist' : 'Add consultant', '') : ''}</div>`}</div>
    ${side ? `<aside>${side}</aside>` : ''}</div>`);
}

function cEmailForm(id) {
  modal(`<h2>${id ? 'Remove login email' : 'Add personal email'}</h2>
    ${id ? '' : '<label>Email<input id="em-email" type="email" placeholder="you@gmail.com" autofocus></label>'}
    <label>Your password<input id="em-pass" type="password" autocomplete="current-password"></label>
    <div class="actions pf-end"><button type="button" class="ghost" data-c="close">Cancel</button><button type="button" data-c="em-save" data-id="${id || ''}">${id ? 'Remove' : 'Send confirmation'}</button></div>`);
}

async function cEmailSave(id) {
  const password = $('#em-pass').value;
  if (id) await api('/me/emails/' + id, { method: 'DELETE', body: { password } });
  else await api('/me/emails', { method: 'POST', body: { email: $('#em-email').value, password } });
  closeModal();
  toast(id ? 'Removed.' : 'Check that inbox and confirm.');
  await profilePage();
}

function cProfileEdit() {
  const u = CS.me;
  modal(`<h2>Edit profile</h2>
    <p class="muted small">Approved companies can see these details and your photo.</p>
    <div class="pf-pic"><div id="pf-preview">${cAvatar(u.full_name || u.company, u.photo, 72)}</div>
      <label class="pf-file">${u.photo ? 'Change photo' : 'Upload photo'}<input type="file" id="pf-photo" accept="image/*" class="pf-hide"></label></div>
    <div class="pf-two"><label>Full name<input id="pf-name" maxlength="80" value="${esc(u.full_name)}" autofocus></label>
      <label>Location<input id="pf-location" maxlength="80" value="${esc(u.location)}" placeholder="Dallas, TX"></label></div>
    <label>Headline<input id="pf-headline" maxlength="120" value="${esc(u.headline)}" placeholder="Bench Sales Recruiter | Java, .NET, AWS"></label>
    <label>About<textarea id="pf-about" rows="3" maxlength="1000" style="min-height:84px;font:inherit" placeholder="What you place, and where">${esc(u.about)}</textarea></label>
    <div class="actions pf-end"><button type="button" class="ghost" data-c="close">Cancel</button><button type="button" data-c="pf-save">Save</button></div>`);
  $('#pf-photo').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { $('#pf-preview').innerHTML = cAvatar('', await cSquarePhoto(file), 72); } catch (err) { toast(err.message, true); }
  });
}

// Centre-crops to a 200px JPEG in the browser, so only a small file is stored.
async function cSquarePhoto(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('Choose a JPG or PNG photo.'); });
  const side = Math.min(img.width, img.height), cv = document.createElement('canvas');
  cv.width = cv.height = 200;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 200);
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 200, 200);
  return cv.toDataURL('image/jpeg', 0.8);
}

async function cProfileSave() {
  const file = $('#pf-photo').files[0];
  const photo = file ? await cSquarePhoto(file) : CS.photo;
  await api('/consultants/people/me', { method: 'PUT', body: { full_name: $('#pf-name').value, headline: $('#pf-headline').value, location: $('#pf-location').value, about: $('#pf-about').value, photo } });
  closeModal();
  toast('Profile saved.');
  await profilePage();
}

function cPostOpen() {
  const ids = cHotIds();
  if (!ids.length) return;
  CS.postIds = ids;
  modal(`<h2>Post hotlist</h2>
    <p class="muted small">${ids.length} consultant(s). Other approved companies see this for 7 days. Names are shortened and contact details stay hidden.</p>
    <label>Headline<input id="hp-title" maxlength="150" placeholder="5 Java developers, C2C, available now"></label>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="hp-ok" style="width:auto;flex:none;margin:0"> These consultants agreed to be listed</label>
    <div class="actions" style="margin-top:12px"><button type="button" class="ghost" data-c="close">Cancel</button><button type="button" data-c="post-make">Post</button></div>`);
}

async function cPostMake() {
  if (!$('#hp-ok').checked) throw new Error('Tick the permission box first.');
  await api('/consultants/hotlists', { method: 'POST', body: { title: $('#hp-title').value, ids: CS.postIds, consent: true } });
  closeModal(); toast('Hotlist posted.');
  CS.tab = 'feed'; await consultantsPage();
}

function cHotIds() { return [...document.querySelectorAll('.hsel:checked')].map((b) => b.dataset.id); }

function cHotCount() {
  const n = cHotIds().length, btn = $('#hl-btn'), lab = $('#hl-n');
  if (btn) btn.disabled = n === 0;
  if ($('#hp-btn')) $('#hp-btn').disabled = n === 0;
  if (lab) lab.textContent = n ? n + ' selected' : 'Select consultants to include';
}

async function cHotOpen() {
  const ids = cHotIds();
  if (!ids.length) return;
  const got = await api('/lists');
  const lists = Array.isArray(got) ? got : [];
  CS.hotIds = ids;
  modal(`<h2>Send hotlist</h2>
    <p class="muted small">${ids.length} consultant(s). This creates a draft campaign; you review, test and send it from the campaign editor. Contact email and phone are never included.</p>
    <label>Subject<input id="hl-subject" value="${esc('Hotlist: ' + ids.length + ' available consultants')}"></label>
    <label>From name<input id="hl-fname" value="${esc(me.name || '')}"></label>
    <label>From email<input id="hl-femail" value="${esc(me.email || '')}" placeholder="you@your-verified-domain.com"></label>
    <label>Vendor list<select id="hl-list"><option value="">Choose later in the editor</option>${lists.map((l) => `<option value="${esc(l.id)}">${esc(l.name)} (${esc(l.subscribers)})</option>`).join('')}</select></label>
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="hl-rate" style="width:auto;margin:0"> Show hourly rate</label>
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="hl-short" checked style="width:auto;margin:0"> Shorten names (Ravi K.)</label>
    <div class="actions" style="margin-top:12px"><button type="button" class="ghost" data-c="close">Cancel</button><button type="button" data-c="hot-make">Create draft</button></div>`);
}

// "Ravi Kumar Sharma" -> "Ravi S."; a single-word name stays as it is.
function cShortName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  if (parts.length < 2) return parts[0];
  return parts[0] + ' ' + Array.from(parts[parts.length - 1])[0].toUpperCase() + '.';
}

async function cHotMake() {
  const ids = (CS.hotIds || []).map(String);
  const rows = CS.mine.filter((x) => ids.includes(String(x.id)));
  if (!rows.length) throw new Error('Nothing selected.');
  const subject = $('#hl-subject').value.trim();
  const from_name = $('#hl-fname').value.trim();
  const from_email = $('#hl-femail').value.trim();
  const list_id = $('#hl-list').value || null;
  const showRate = $('#hl-rate').checked;
  const shortNames = $('#hl-short').checked;
  if (!subject) throw new Error('Add a subject line.');
  if (!from_name) throw new Error('Add a From name.');
  if (!from_email) throw new Error('Add a From email on your verified domain.');
  const list = rows.map((x) => ({
    name: shortNames ? cShortName(x.full_name) : x.full_name, title: x.title || '', skills: (x.skills || []).slice(0, 8).join(', '),
    exp: x.experience_yrs != null ? x.experience_yrs + ' yrs' : '',
    auth: x.work_auth || '', loc: cWhere(x) || '',
    avail: x.available_from ? 'Available ' + cDate(x.available_from) : '',
    // A hidden rate is never stored in the draft.
    rate: showRate && x.rate_usd_hr != null ? '$' + x.rate_usd_hr + '/hr' : '',
  }));
  const html = toHtml({ style: { ...DEFAULT_STYLE }, blocks: [
    mk('text', { text: 'Hi {{first_name | there}},\n\nConsultants available now:' }),
    mk('hotlist', { rows: list }),
    mk('text', { text: 'Reply to this email for full profiles and resumes.' }),
  ] });
  const name = 'Hotlist ' + new Date().toLocaleDateString('en-CA');
  const res = await api('/campaigns', { method: 'POST', body: { name, subject, from_name, from_email, reply_to: me.email || '', html, list_id } });
  closeModal(); toast('Draft campaign created.');
  location.hash = '#/campaigns/' + res.id;
}

async function cView(id) {
  const c = await api('/consultants/' + id);
  const text = String(c.resume_text || '');
  const facts = [c.experience_yrs != null ? c.experience_yrs + ' yrs' : '', c.work_auth, (c.engagement || []).join('/'), c.rate_usd_hr != null ? '$' + c.rate_usd_hr + '/hr' : '', cWhere(c), c.available_from ? 'available ' + cDate(c.available_from) : ''].filter(Boolean).map(esc).join(' · ');
  modal(`<h2>${esc(c.full_name)}</h2><p class="muted">${esc(c.title)}</p><p>${cChips(c.skills)}</p><p class="small">${facts}</p>
    ${c.mine ? `<p class="small">${esc(c.contact_email || '')} ${esc(c.contact_phone || '')}</p>` : '<p class="muted small">Contact details are hidden.</p>'}
    ${text ? `<h3>Resume text</h3><div class="small" style="white-space:pre-wrap;max-height:260px;overflow:auto">${esc(text.slice(0, 3000))}${text.length > 3000 ? '…' : ''}</div>` : ''}
    <div class="actions" style="margin-top:12px"><button type="button" class="ghost" data-c="close">Close</button></div>`);
}

function cResumeBlock(id) {
  const r = CS.mine.find((x) => x.id === id) || {};
  return `<div class="muted small">${r.has_file ? 'A resume is on file. Uploading a new one replaces it.' : 'No resume yet. PDF or DOCX, up to 5 MB. Its text becomes searchable.'}</div>
    <div class="actions" style="margin-top:8px;align-items:center"><input type="file" id="cf-file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
    <button type="button" class="ghost" data-c="r-up" data-id="${id}">Upload</button>${r.has_file ? `<button type="button" class="ghost" data-c="r-down" data-id="${id}">Download</button><button type="button" class="ghost" data-c="r-del" data-id="${id}">Remove</button>` : ''}</div>`;
}

function cOpenForm(id) {
  const r = CS.mine.find((x) => x.id === id) || {};
  const inp = (k, label, extra = '') => `<label>${label}<input id="cf-${k}" value="${esc(r[k] ?? '')}" ${extra}></label>`;
  const sel = (k, label, opts, cur) => `<label>${label}<select id="cf-${k}">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const eng = (r.engagement || []).map((x) => String(x).toUpperCase());
  modal(`<h2>${id ? 'Edit consultant' : 'Add consultant'}</h2>
    <div style="${cGrid}">${inp('full_name', 'Full name', 'maxlength="120" autofocus')}${inp('title', 'Job title', 'maxlength="150"')}
    <label>Skills (comma separated)<input id="cf-skills" value="${esc((r.skills || []).join(', '))}" placeholder="java, spring boot, aws"></label>
    ${inp('experience_yrs', 'Experience (years)', 'type="number" min="0" max="60" step="0.5"')}
    ${sel('work_auth', 'Work authorization', [['', 'Not set'], ...C_AUTH.map((a) => [a, a])], r.work_auth || '')}
    ${inp('rate_usd_hr', 'Rate ($/hr)', 'type="number" min="0" max="1000" step="0.01"')}
    ${inp('city', 'City', 'maxlength="60"')}${inp('state', 'State', 'maxlength="60"')}
    <label>Available from<input id="cf-available_from" type="date" value="${esc(cDate(r.available_from))}"></label>
    ${sel('status', 'Status', [['available', 'Available'], ['placed', 'Placed'], ['inactive', 'Inactive']], r.status || 'available')}
    ${sel('visibility', 'Visible to other companies', [['public', 'Public (name masked)'], ['private', 'Private (only you)']], r.visibility || 'public')}
    ${inp('contact_email', 'Contact email (private)', 'type="email" maxlength="200"')}${inp('contact_phone', 'Contact phone (private)', 'maxlength="30"')}</div>
    <div class="actions" style="margin:10px 0;align-items:center">${C_ENG.map((e) => `<label style="display:inline-flex;gap:4px;align-items:center;margin:0"><input type="checkbox" data-ceng value="${e}" ${eng.includes(e) ? 'checked' : ''}> ${e}</label>`).join('')}
    <label style="display:inline-flex;gap:4px;align-items:center;margin:0"><input type="checkbox" id="cf-relocate" ${r.relocate ? 'checked' : ''}> Will relocate</label>
    <label style="display:inline-flex;gap:4px;align-items:center;margin:0"><input type="checkbox" id="cf-remote_ok" ${r.remote_ok ? 'checked' : ''}> Remote OK</label></div>
    <h3>Resume</h3>${id ? `<div id="cf-rbox">${cResumeBlock(id)}</div>` : '<p class="muted small">Save the profile first, then upload a resume.</p>'}
    <div class="actions" style="margin-top:14px"><button type="button" class="ghost" data-c="close">Cancel</button><button type="button" data-c="save" data-id="${id || ''}">Save</button></div>`);
}

function cCollect() {
  const g = (k) => ($(`#cf-${k}`)?.value ?? '').trim();
  return { full_name: g('full_name'), title: g('title'), skills: g('skills'), experience_yrs: g('experience_yrs'), work_auth: g('work_auth'),
    engagement: [...document.querySelectorAll('[data-ceng]:checked')].map((e) => e.value), rate_usd_hr: g('rate_usd_hr'), city: g('city'), state: g('state'),
    relocate: !!$('#cf-relocate')?.checked, remote_ok: !!$('#cf-remote_ok')?.checked, available_from: g('available_from'), status: g('status'), visibility: g('visibility'),
    contact_email: g('contact_email'), contact_phone: g('contact_phone') };
}

const cBC = 'BroadcastChannel' in window ? new BroadcastChannel('ha-consultants') : null;
if (cBC) cBC.onmessage = (e) => {
  if (location.hash === '#/consultants/' + e.data?.id) consultantDetail(e.data.id).catch(() => {});
};

async function cRefreshMine(id) {
  CS.mine = (await api('/consultants/mine')).rows;
  const box = $('#cf-rbox'); if (box && id) box.innerHTML = cResumeBlock(id);
  if (id) cBC?.postMessage({ id });
  if (CS.tab === 'mine' && $('#cs-body')) cDrawMine();
}

async function consultantDetail(id) {
  await shell('consultants', '<div class="skeleton" aria-busy="true"><i></i><i></i><i></i></div>');
  try {
    const c = await api('/consultants/' + id);
    let hasFile = false;
    if (c.mine) { CS.mine = (await api('/consultants/mine')).rows; hasFile = !!CS.mine.find((x) => x.id === id)?.has_file; }
    if (location.hash !== '#/consultants/' + id) return;
    const showText = c.mine; // false = dusri companies ko resume text nahi dikhana
    const ago = (d) => { const n = Math.floor((Date.now() - new Date(d)) / 864e5); return n < 1 ? 'today' : n < 31 ? n + ' d ago' : n < 365 ? Math.floor(n / 30) + ' mo ago' : Math.floor(n / 365) + ' yr ago'; };
    const f = (label, val) => `<div class="cd-f"><span class="muted small">${label}</span><b>${esc(val == null || val === '' ? '-' : val)}</b></div>`;
    const sk = c.skills || [];
    const text = String(c.resume_text || '');
    const personal = [
      f('Job Title', c.title), f('Work Authorization', c.work_auth), f('Years of Experience', c.experience_yrs),
      f('Engagement', (c.engagement || []).join(' / ')), f('Rate', c.rate_usd_hr != null ? '$' + c.rate_usd_hr + '/hr' : ''), f('Candidate Status', c.status),
      f('City', c.city), f('State', c.state), f('Country', c.country),
      f('Willing to relocate', c.relocate ? 'Yes' : 'No'), f('Remote Status', c.remote_ok ? 'Remote OK' : 'On-site'), f('Available From', cDate(c.available_from)),
      c.mine ? f('Visibility', c.visibility) + f('Contact Email', c.contact_email) + f('Contact Phone', c.contact_phone) : f('Contact', 'Hidden from other companies'),
    ].join('');
    $('#main').innerHTML = `<div class="panel cd-head"><div class="cx-av" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg></div>
      <div class="cd-id"><h1>${esc(c.full_name)}</h1><div class="muted">${esc(c.title)}</div><div class="small">${esc(cWhere(c) || 'Location not set')}${c.experience_yrs != null ? ' · ' + esc(c.experience_yrs) + ' yrs experience' : ''}</div></div>
      <div class="cd-side small muted">Status: <b>${esc(c.status)}</b><br>Updated ${esc(ago(c.updated_at))}${c.mine ? '<br><span class="badge">yours</span>' : ''}</div></div>
      <details class="panel cd-sec" open><summary>Personal Details</summary><div class="cd-grid">${personal}</div></details>
      <details class="panel cd-sec" open><summary>Skills (${sk.length})</summary><div class="cx-skills" style="margin-top:12px">${sk.length ? sk.map((s) => `<span class="cx-sk" title="${esc(s)}">${esc(s)}</span>`).join('') : '<span class="muted small">No skills listed</span>'}</div></details>
      <details class="panel cd-sec" open><summary>Resume</summary>${hasFile ? '<div id="cd-prev" class="cd-prev"><p class="muted small">Loading resume...</p></div>' : showText ? (text ? `<div class="cd-text">${esc(text)}</div>` : '<p class="muted small">No resume on this profile.</p>') : '<p class="muted small">Resume is not shown to other companies.</p>'}</details>
      <div class="cd-bar"><a class="cd-btn" href="#/consultants">Previous</a>${hasFile ? `<button type="button" class="ghost" data-c="r-full">Full screen</button>` : ''}${hasFile ? `<button type="button" class="ghost" data-c="r-down" data-id="${id}">Download Resume</button>` : ''}</div>`;
    cLoadPreview(id);
  } catch (e) {
    if (location.hash !== '#/consultants/' + id) return;
    $('#main').innerHTML = `<div class="panel"><p>${esc(e.message || 'Could not load this profile.')}</p><a class="cd-btn" href="#/consultants">Back to consultants</a></div>`;
  }
}

document.addEventListener('click', (e) => {
  if (e.target.closest && e.target.closest('.cd-exit') && document.fullscreenElement) document.exitFullscreen();
});

async function cLoadPreview(id) {
  const box = $('#cd-prev'); if (!box) return;
  try {
    const p = await api(`/consultants/${id}/resume/preview`);
    if (p.kind === 'docx') {
      box.innerHTML = '<iframe class="cd-frame" sandbox="" title="Resume preview"></iframe><button type="button" class="cd-exit">Exit full screen</button>';
      box.firstChild.srcdoc = `<!doctype html><meta charset="utf-8"><style>body{font:14px/1.5 Georgia,serif;margin:0 auto;padding:24px;max-width:820px;color:#111;background:#fff}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 8px}img{max-width:100%}</style>${p.html}`;
      return;
    }
    const r = await fetch(`/api/consultants/${id}/resume`, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error('Preview failed.');
    const url = URL.createObjectURL(await r.blob());
    box.innerHTML = `<iframe class="cd-frame" src="${url}#view=FitH" title="Resume preview"></iframe><a class="cd-btn cd-open" href="${url}" target="_blank" rel="noopener">Open in new tab</a><button type="button" class="cd-exit">Exit full screen</button>`;
  } catch (e) {
    box.innerHTML = `<p class="muted small">${esc(e.message || 'Preview not available.')} Use Download Resume.</p>`;
  }
}

async function cDownload(id) {
  const r = await fetch(`/api/consultants/${id}/resume`, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Download failed.'); }
  const m = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a'); a.href = url; a.download = m ? m[1] : 'resume'; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && ev.target.closest?.('#cs-filters') && ev.target.tagName === 'INPUT' && ev.target.type !== 'checkbox') { ev.preventDefault(); busy(null, () => cRunSearch(1)); }
});

document.addEventListener('click', (ev) => {
  const menu = $('details.more[open]');
  if (menu && (!menu.contains(ev.target) || ev.target.closest('a, button'))) menu.open = false;
  const t = ev.target.closest('[data-c]'); if (!t) return;
  const { c, id } = t.dataset;
  if (c === 'close') return closeModal();
  if (c === 'company') { CS.tab = 'company'; CS.company = id; if (location.hash.startsWith('#/consultants')) return busy(null, consultantsPage); location.hash = '#/consultants'; return; }
  if (c === 'person') { location.hash = '#/me/' + id; return; }
  if (c === 'pf-edit') return cProfileEdit();
  if (c === 'em-add' || c === 'em-del') return cEmailForm(id);
  if (c === 'em-save') return busy(t, () => cEmailSave(id));
  if (c === 'feed-new') return cFeedNew(t.dataset.t);
  if (c === 'feed-save') return busy(t, () => cFeedSave(t.dataset.t));
  if (c === 'feed-tab') { CS.feed = t.dataset.t; return cFeedList(); }
  if (c.startsWith('post-') && t.dataset.k || c === 'comment-del') return busy(t, () => cPostAction(c, t.dataset.k, id));
  if (c === 'feed-skill') { CS.feed = 'all'; CS.feedQ = t.dataset.t; if (!$('#feed-q')) { location.hash = '#/feed'; return; } $('#feed-q').value = CS.feedQ; return cFeedList(); }
  if (c === 'feed-more') { const open = !t.previousElementSibling.classList.toggle('clamp'); t.textContent = open ? 'See less' : 'See more'; t.setAttribute('aria-expanded', open); return; }
  if (c === 'feed-copy') return navigator.clipboard.writeText(cPostText(CS.feedItems.find((x) => x.id === id))).then(() => toast('Copied.'), () => toast('Could not copy.', true));
  if (c === 'feed-match') { CS.jdFromFeed = cPostText(CS.feedItems.find((x) => x.id === id)); CS.tab = 'match'; CS.company = null; location.hash = '#/consultants'; return; }
  if (c === 'feed-del') { if (!confirm('Delete this post?')) return; return busy(t, async () => { await api('/consultants/feed/' + id, { method: 'DELETE' }); toast('Deleted.'); await feedPage(); }); }
  if (c === 'pf-save') return busy(t, cProfileSave);
  if (c === 'co-save') return busy(t, cCompanySave);
  if (c === 'tab') { CS.company = null; CS.tab = t.dataset.t; if (t.dataset.go) { location.hash = '#/consultants'; return; } return busy(null, consultantsPage); }
  if (c === 'new') return cOpenForm(null);
  if (c === 'bulk') return cBulkOpen();
  if (c === 'bulk-go') return busy(t, cBulkRun);
  if (c === 'edit') return cOpenForm(id);
  if (c === 'hsel') return cHotCount();
  if (c === 'hotlist') return busy(t, cHotOpen);
  if (c === 'hot-make') return busy(t, cHotMake);
  if (c === 'post') return cPostOpen();
  if (c === 'post-make') return busy(t, cPostMake);
  if (c === 'feed') return busy(t, cRunFeed);
  if (c === 'post-del') { if (!confirm('Delete this post?')) return; return busy(t, async () => { await api('/consultants/hotlists/' + id, { method: 'DELETE' }); await ($('#hf-results') ? cRunFeed() : $('.feed') ? feedPage() : $('.prof') ? profilePage() : cDrawCompany()); }); }
  if (c === 'view') { window.open('#/consultants/' + id, '_blank'); return; }
  if (c === 'search') return busy(t, () => cRunSearch(1));
  if (c === 'match') return busy(t, cRunMatch);
  if (c === 'source') return busy(t, cRunSource);
  if (c === 'mark') return busy(t, () => cMark(t));
  if (c === 'more') return busy(t, () => cMore());
  if (c === 'similar') return busy(t, () => cMore(CS.found[+t.dataset.k]));
  if (c === 'deep') return busy(t, cDeep);
  if (c === 'sl-add') { const x = CS.found[+t.dataset.k]; return busy(t, () => cSave({ name: x.title.replace(/\s*\|\s*LinkedIn\s*$/i, ''), url: x.url, job: CS.foundJob })); }
  if (c === 'sl-deep') return busy(t, () => cSave({ name: $('#sl-name').value, url: $('#sl-url').value.trim(), job: CS.deep.job, check: CS.deep.check }));
  if (c === 'sl-del') { if (!confirm('Remove from shortlist?')) return; return busy(t, async () => { await api('/consultants/shortlist/' + id, { method: 'DELETE' }); await cDrawShortlist(); }); }
  if (c === 'bcopy') return busy(t, () => cBoolCopy(t.dataset.k));
  if (c === 'page') return busy(t, () => cRunSearch(+t.dataset.p));
  if (c === 'save') return busy(t, async () => {
    const res = await api(id ? '/consultants/' + id : '/consultants', { method: id ? 'PUT' : 'POST', body: cCollect() });
    closeModal(); toast('Saved.'); CS.tab = 'mine'; await consultantsPage();
    if (!id) cOpenForm(res.id);
  });
  if (c === 'del') { if (!confirm('Delete this profile and its resume?')) return; return busy(t, async () => { await api('/consultants/' + id, { method: 'DELETE' }); toast('Deleted.'); await consultantsPage(); }); }
  if (c === 'r-up') return busy(t, async () => {
    const file = $('#cf-file')?.files[0];
    if (!file) throw new Error('Choose a PDF or DOCX file first.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Resume must be 5 MB or smaller.');
    const fd = new FormData(); fd.append('file', file);
    const r = await api(`/consultants/${id}/resume`, { method: 'POST', form: fd });
    toast(r.text_extracted ? 'Resume uploaded and indexed for search.' : 'Resume saved, but no text could be read (scanned PDF?), so it is not searchable.');
    await cRefreshMine(id);
  });
  if (c === 'r-full') { const el = $('#cd-prev'); if (el && el.requestFullscreen) el.requestFullscreen().catch(() => toast('Full screen not available.')); else toast('Full screen not available.'); return; }
  if (c === 'r-down') return busy(t, () => cDownload(id));
  if (c === 'r-del') { if (!confirm('Remove this resume?')) return; return busy(t, async () => { await api(`/consultants/${id}/resume`, { method: 'DELETE' }); toast('Resume removed.'); await cRefreshMine(id); }); }
});
// ---------- events ----------
document.addEventListener('keydown', (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k' && token && me) { ev.preventDefault(); return activeModal ? closeModal() : openPalette(); }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's' && $('#cform')) { ev.preventDefault(); return saveCampaign().catch((e) => toast(e.message, true)); }
  if (ev.key === 'Escape' && activeModal) return closeModal();
  if (activeModal && $('#pl')) {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); pal.i = Math.min(pal.items.length - 1, pal.i + 1); palDraw(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); pal.i = Math.max(0, pal.i - 1); palDraw(); }
    if (ev.key === 'Enter') { ev.preventDefault(); palRun(pal.i); }
  }
});
document.addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.id === 'pq') return palFilter(t.value);
  if (t.dataset?.jname !== undefined || t.dataset?.jf || t.dataset?.trig || t.dataset?.step !== undefined) {
    if (t.dataset.jf) jr.a[t.dataset.jf] = t.value;
    else if (t.dataset.trig) { const k = t.dataset.trig; if (k === 'type') { jr.a.trigger = { type: t.value }; $('#jtrig').innerHTML = triggerFields(); } else jr.a.trigger[k] = t.value || null; }
    else if (t.dataset.step !== undefined) { const st = jr.a.steps[+t.dataset.step]; st[t.dataset.k] = t.dataset.num ? Number(t.value) : t.value; if (t.tagName === 'SELECT' && t.dataset.k === 'check') redrawSteps(); }
    return jdirty(true);
  }
  if (t.id === 'ai-brief' || t.id === 'ai-tone' || t.id === 'ai-url') return;

  if (t.id === 'code') { ed.html = t.value; ed.codeDirty = true; return setDirty(true); }
  if (!t.closest?.('#cform')) return;
  if (t.dataset.seg) {
    const r = ed.seg.rules[+t.dataset.i];
    if (t.dataset.seg === 'field') { r.field = t.value; r.value = ''; renderSeg(); } else r.value = t.value;
    refreshCount();
  } else if (t.dataset.segMatch !== undefined) { ed.seg.match = t.value; refreshCount(); }
  else if (t.name === 'list_id') refreshCount();
  if (t.id === 'ab') { $('#abbox').hidden = !t.checked; }
  if (t.name === 'ab_split') $('#splitv').textContent = t.value;
  if (t.closest('#m-design,#m-code')) return;
  updateTip(); updateInbox(); setDirty(true);
});

document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-act],button[data-mode]'); if (!t) return;
  if (t.dataset.act === 'forgot') {
    ev.preventDefault();
    return modal('<h2>Reset password</h2><p class="muted">We will email you a link to set a new password.</p><form data-form="forgot"><label>Email<input name="email" type="email" required autocomplete="email"></label><div class="actions"><button type="button" class="ghost" data-act="close">Cancel</button><button>Send link</button></div></form>');
  }
  if (t.dataset.mode) { render.mode = t.dataset.mode; return authView(render.mode); }
  const { act, id } = t.dataset;
  const done = (fn) => busy(t, fn);
  if (act === 'close') { const fresh = !!$('#newkey'); closeModal(); if (fresh) render(); return; }
  if (act === 'copy-text') { navigator.clipboard?.writeText(t.dataset.v || ''); return toast('Copied.'); }
  if (act === 'copy-key') { navigator.clipboard?.writeText($('#newkey').textContent); return toast('Copied.'); }
  if (act === 'logout') return logout();
  if (act === 'stab') { stab = t.dataset.t; return render(); }
  if (act === 'team-resend') return done(async () => { await api('/team/' + id + '/resend', { method: 'POST' }); toast('Invite sent again.'); });
  if (act === 'team-del') { if (!confirm('Remove this person? They will be logged out at once. Company data stays here. If they added a personal login email, they keep their own account.')) return; return done(async () => { await api('/team/' + id, { method: 'DELETE' }); render(); }); }
  if (act === 'theme') { setTheme(getTheme() === 'dark' ? 'light' : 'dark'); return render(); }
  if (act === 'palette') return openPalette();
  if (act === 'pal-run') return palRun(+t.dataset.i);
  if (act === 'pause') return done(async () => { await api(`/campaigns/${id}/pause`, { method: 'POST' }); toast('Paused'); render(); });
  if (act === 'resume') return done(async () => { const r = await api(`/campaigns/${id}/resume`, { method: 'POST' }); toast(`Resumed. ${num(r.requeued)} emails back in the queue.`); render(); });
  if (act === 'unschedule') return done(async () => { await api(`/campaigns/${id}/unschedule`, { method: 'POST' }); toast('Schedule cancelled. It is a draft again.'); location.hash = '#/campaigns/' + id; render(); });
  if (act === 'dupe') return done(async () => { const r = await api(`/campaigns/${id}/duplicate`, { method: 'POST' }); toast('Copied. You are editing the new draft.'); location.hash = '#/campaigns/' + r.id; });
  if (act === 'send-new') return done(async () => { const r = await api(`/campaigns/${id}/send`, { method: 'POST' }); toast(`${num(r.queued)} more emails queued.`); render(); });
  if (act === 'delcontact') return done(async () => { await api('/contacts/' + id, { method: 'DELETE' }); render(); });
  if (act === 'verify-contacts') return verifyLoop(t);
  if (act === 'cpage') { cstate.page = +t.dataset.p; return render(); }
  if (act === 'deldomain') return done(async () => { await api('/domains/' + id, { method: 'DELETE' }); render(); });
  if (act === 'dnscheck') return done(async () => {
    const r = await api(`/domains/${id}/check`, { method: 'POST' });
    dnsRes[id] = r;
    toast(r.verified ? 'Done. Your domain is verified.' : (!r.owner ? 'We could not find the ownership (TXT) record yet. DNS can take 5 to 30 minutes, try again soon.' : (r.ses_dkim_status !== 'SUCCESS' ? 'Ownership found. Still waiting for the 3 CNAME records. DNS can take up to 30 minutes.' : 'Some records are still missing. DNS can take 5 to 30 minutes.')), !r.verified); render();
  });
  if (act === 'subscribe') return done(async () => {
    const r = await api('/billing/subscribe', { method: 'POST', body: { plan_code: t.dataset.code } });
    if (r.checkout_url) return (location.href = r.checkout_url);
    me = null; toast('Plan updated.'); render();
  });
  // AI help
  if (act === 'ai-open') { ai.subjects = ai.draft = ai.segment = null; ai.err = ''; ai.brief = undefined; ai.tab = 'subjects'; modal('', 'ai wide'); return aiRender(); }
  if (act === 'ai-tab') { ai.brief = $('#ai-brief')?.value ?? ai.brief; ai.tab = t.dataset.t; ai.err = ''; if (ai.tab !== 'subjects' && ai.brief && ai.brief === (form().name.value + (form().subject.value ? '. ' + form().subject.value : ''))) ai.brief = ''; return aiRender(); }
  if (act === 'ai-go') return aiGo();
  if (act === 'ai-subj') { const x = ai.subjects[+t.dataset.i]; const f = form(); if (t.dataset.ab === 'b') { $('#ab').checked = true; $('#abbox').hidden = false; f.subject_b.value = x.text; } else f.subject.value = x.text; updateTip(); updateInbox(); setDirty(true); toast('Subject updated.'); return; }
  if (act === 'ai-apply-draft') { const f = form(), d = ai.draft; ed.html = d.html; f.subject.value = d.subject; f.preheader.value = d.preheader || ''; updateTip(); updateInbox(); mountDesign(); if (ed.mode !== 'design') setMode('design'); setDirty(true); closeModal(); return toast('Draft applied. Review it, then save.'); }
  if (act === 'ai-apply-seg') { ed.seg = JSON.parse(JSON.stringify(ai.segment.segment)); renderSeg(); refreshCount(true); setDirty(true); closeModal(); return toast('Filter applied.'); }
  // journeys
  if (act === 'j-template') { jr.template = t.dataset.k; location.hash = '#/automations/new'; return; }
  if (act === 'j-pause-list') return done(async () => { await api(`/automations/${id}/pause`, { method: 'POST' }); toast('Paused.'); render(); });
  if (act === 'j-pause') return done(async () => { await api(`/automations/${jr.id}/pause`, { method: 'POST' }); toast('Paused. You can edit now.'); render(); });
  if (act === 'j-add') { jr.a.steps.push(mkStep(t.dataset.t)); redrawSteps(); return jdirty(true); }
  if (act === 'j-del') { jr.a.steps.splice(+t.dataset.i, 1); redrawSteps(); return jdirty(true); }
  if (act === 'j-up' || act === 'j-down') { const i = +t.dataset.i, j = act === 'j-up' ? i - 1 : i + 1; [jr.a.steps[i], jr.a.steps[j]] = [jr.a.steps[j], jr.a.steps[i]]; redrawSteps(); return jdirty(true); }
  if (act === 'j-save') return done(() => saveJourney());
  if (act === 'j-on') return needsSenderDetails() ? askSenderDetails(() => turnOn(t)) : turnOn(t);
  if (act === 'j-confirm-on') return done(async () => { const r = await api(`/automations/${id}/activate`, { method: 'POST', body: { enroll_existing: !!$('#backfill')?.checked } }); closeModal(); toast(r.enrolled ? `Journey is on. ${num(r.enrolled)} people started.` : 'Journey is on.'); render(); });
  if (act === 'j-design') {
    const i = +t.dataset.i; jr.tmpHtml = jr.a.steps[i].html;
    modal(`<h2>Design the email</h2><div id="jb"></div><div class="actions"><button type="button" class="ghost" data-act="close">Cancel</button><button type="button" data-act="j-design-done" data-i="${i}">Done</button></div>`, 'wide');
    jr.builder = createBuilder($('#jb'), { html: jr.tmpHtml, onChange: (h) => { jr.tmpHtml = h; } }); return;
  }
  if (act === 'j-design-done') { jr.a.steps[+t.dataset.i].html = jr.tmpHtml; closeModal(); jdirty(true); return toast('Email design kept. Save the journey to store it.'); }
  if (act === 'key-del') return done(async () => { if (!confirm('Revoke this key? Anything using it stops working.')) return; await api('/keys/' + id, { method: 'DELETE' }); render(); });
  // campaign editor
  if (act === 'mode') return setMode(t.dataset.m);
  if (act === 'device') { $('#fw').classList.toggle('mobile', t.dataset.d === 'mobile'); return; }
  if (act === 'seg-add') { ed.seg.rules.push({ field: 'engaged_within', value: '' }); renderSeg(); return; }
  if (act === 'seg-clear') { ed.seg.rules = []; form().list_id.value = ''; renderSeg(); refreshCount(true); return setDirty(true); }
  if (act === 'seg-del') { ed.seg.rules.splice(+t.dataset.i, 1); renderSeg(); refreshCount(); return setDirty(true); }
  if (act === 'start-design') { ed.html = newDesign(t.dataset.tpl); mountDesign(); return setDirty(true); }
  if (act === 'use-managed') { const f = form(); f.from_email.value = me.managed_sender; if (!f.reply_to.value.trim()) f.reply_to.value = me.email; f.from_email.dispatchEvent(new Event('input', { bubbles: true })); return setDirty(true); }
  if (act === 'ed-save') return done(() => saveCampaign());
  if (act === 'ed-test') return done(async () => { const cid = await saveCampaign(true); const r = await api(`/campaigns/${cid}/test`, { method: 'POST' }); toast('Test email sent to ' + r.sent_to); });
  if (act === 'ed-send') return reviewAndSend(t);
  if (act === 'do-send') return done(async () => {
    try { const r = await api(`/campaigns/${id}/send`, { method: 'POST' }); closeModal(); toast(`${num(r.queued)} emails queued.${r.note ? ' ' + r.note : ''}`); location.hash = '#/campaigns/' + id; render(); }
    catch (e) { if (e.data?.errors) { closeModal(); toast(e.message, true); } else throw e; }
  });
  if (act === 'do-schedule') return done(async () => {
    const v = $('#when').value; if (!v) throw new Error('Pick a date and time first.');
    const r = await api(`/campaigns/${id}/schedule`, { method: 'POST', body: { at: new Date(v).toISOString() } });
    closeModal(); toast('Scheduled for ' + whenTime(r.scheduled_at)); location.hash = '#/campaigns/' + id; render();
  });
});

document.addEventListener('submit', async (ev) => {
  const f = ev.target.closest('form[data-form]'); if (!f) return; ev.preventDefault();
  const kind = f.dataset.form; const btn = f.querySelector('button:not([type=button])');
  if (kind === 'campaign') return busy(null, () => saveCampaign());
  const val = Object.fromEntries(new FormData(f).entries());
  await busy(btn, async () => {
    if (kind === 'auth') {
      const r = await api('/auth/' + (f.dataset.mode === 'signup' ? 'signup' : 'login'), { method: 'POST', body: val });
      if (r.verify && r.mailSent === false) { f.innerHTML = '<p><b>Account created, but the confirmation email could not be sent.</b> Try logging in later to get a new link.</p>'; return; }
      if (r.verify) { f.innerHTML = '<p><b>Check your inbox.</b> We sent a confirmation link to ' + esc(r.email) + '. Click it, then log in.</p>'; return; }
      token = r.token; localStorage.setItem('dk_token', token); me = null; location.hash = '#/overview'; render();
    } else if (kind === 'forgot') {
      await api('/auth/forgot', { method: 'POST', body: val });
      f.innerHTML = '<p>If an account exists for that email, a reset link is on its way. It works for 30 minutes.</p><div class="actions"><button type="button" data-act="close">OK</button></div>';
    } else if (kind === 'reset') {
      await api('/auth/reset', { method: 'POST', body: { token: f.dataset.token, password: val.password } });
      token = null; me = null; localStorage.removeItem('dk_token');
      closeModal(); render.mode = 'login'; render(); toast('Password saved. Now log in.');
    } else if (kind === 'team') { await api('/team', { method: 'POST', body: val }); toast('Invite sent.'); render(); }
    else if (kind === 'tenant') { await api('/tenant', { method: 'PATCH', body: val }); me = null; toast('Saved.'); render(); }
    else if (kind === 'key') {
      const r = await api('/keys', { method: 'POST', body: val });
      modal(`<h2>Your new key</h2><p>Copy it now. For safety we only show it once.</p><pre class="code" id="newkey">${esc(r.key)}</pre><div class="actions"><button type="button" class="ghost" data-act="close">Done</button><button type="button" data-act="copy-key">Copy key</button></div>`);
    } else if (kind === 'tagaud') { const r = await api('/audience/tag', { method: 'POST', body: { tag: val.tag, list_id: val.list_id || null } }); toast(`Tagged ${num(r.tagged)} people.`); }
    else if (kind === 'list') { await api('/lists', { method: 'POST', body: val }); render(); }
    else if (kind === 'domain') { await api('/domains', { method: 'POST', body: val }); render(); }
    else if (kind === 'cfilter') { cstate = { page: 1, status: val.status, q: val.q, verification: val.verification }; render(); }
    else if (kind === 'import') {
      const fd = new FormData(f);
      const pasted = String(fd.get('pasted') || '').trim(), hasFile = !!f.file.files.length;
      fd.delete('pasted');
      if (!pasted && !hasFile) throw new Error('Paste an email address or choose a file.');
      if (pasted && hasFile) throw new Error('Use either the paste box or a file, not both.');
      if (pasted) fd.set('file', new Blob([pasted.split(/[\s,;<>]+/).filter((x) => x.includes('@')).join('\n')], { type: 'text/plain' }), 'pasted.txt');
      const r = await api('/contacts/import', { method: 'POST', form: fd });
      $('#imp').innerHTML = `<p><b>${num(r.added)}</b> added, ${num(r.updated)} updated, ${num(r.duplicates)} duplicates, <b>${num(r.rejected)}</b> skipped.</p>${r.rejected_sample.length ? `<p class="muted">Skipped: ${r.rejected_sample.map((x) => esc(x.email) + ' (' + esc(x.reason) + ')').join(', ')}</p>` : ''}`;
      toast('Import finished.');
    }
  });
});
// ---------- social login (Google, LinkedIn) ----------
const AUTH_ERRORS = {
  cancelled: 'Sign-in was cancelled.',
  email_unverified: 'That account has no verified email address, so we cannot use it.',
  account_exists: 'An account with this email already exists. Log in with your password.',
  free_email: 'Please use your company email. Gmail, Yahoo and other free email addresses are not allowed.',
  email_invalid: 'That email address cannot be used to create an account.',
  domain_taken: 'A company account for this email domain already exists. Ask your account owner to add you.',
  not_configured: 'That sign-in method is not available yet.',
  failed: 'Sign-in failed. Please try again, or use email and password.',
};
const GOOGLE_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
const LINKEDIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="4" fill="#0A66C2"/><text x="12" y="17" font-size="13" font-weight="700" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif">in</text></svg>';
let providers = {};
function socialButtons() {
  const items = [['google', 'Google', GOOGLE_SVG], ['linkedin', 'LinkedIn', LINKEDIN_SVG]].filter(([k]) => providers[k]);
  if (!items.length) return '';
  return `<div class="sso">${items.map(([k, l, svg]) => `<a href="/auth/${k}" rel="nofollow">${svg}<span>Continue with ${l}</span></a>`).join('')}</div><div class="or"><span>or use email</span></div>`;
}
fetch('/auth/providers').then((r) => r.json()).then((p) => {
  providers = p || {};
  const em = $('.auth input[name=email]');
  if (!token && em && !em.value) authView(render.mode);
}).catch(() => {});
(function socialReturn() {
  const m = location.hash.match(/^#social=([^&]+)(&new=1)?$/);
  if (m) {
    token = m[1]; localStorage.setItem('dk_token', token); me = null;
    history.replaceState(null, '', location.pathname + '#/overview');
  }
  const err = new URLSearchParams(location.search).get('auth_error');
  if (err) {
    history.replaceState(null, '', location.pathname + location.hash);
    setTimeout(() => toast(AUTH_ERRORS[err] || AUTH_ERRORS.failed, true), 300);
  }
})();
// Company name and postal address are asked when the owner first sends, not at signup.
const needsSenderDetails = () => !isMember() && !(me?.postal_address || '').trim();
let afterDetails = null;
function askSenderDetails(next) {
  afterDetails = next;
  modal(`<h2>Before you send</h2><p class="muted">Every email needs your company or brand name and a postal address. Anti-spam laws require it. We ask only once.</p>
    <form id="senderform"><label>Company or brand name<input name="name" value="${esc(me.name || '')}" maxlength="100" required autofocus></label>
    <label>Postal address<textarea name="postal_address" maxlength="300" required style="min-height:80px;font:inherit" placeholder="Street, city, PIN code, country"></textarea></label>
    <div class="actions"><button type="button" class="ghost" data-act="close">Cancel</button><button>Save and continue</button></div></form>`);
}
document.addEventListener('submit', async (ev) => {
  const f = ev.target.closest('#senderform'); if (!f) return; ev.preventDefault();
  const name = f.elements.name.value.trim(), postal_address = f.elements.postal_address.value.trim();
  if (!name || !postal_address) return;
  await busy(f.querySelector('button:not([type=button])'), async () => {
    const before = me.managed_sender;
    await api('/tenant', { method: 'PATCH', body: { name, postal_address } });
    me = await api('/me');
    // A HiringArrow sending address is built from the name, so swap an old one already typed in the form.
    document.querySelectorAll('[name=from_email], [data-jf=from_email]').forEach((el) => {
      if (before && el.value === before) { el.value = me.managed_sender; el.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    closeModal();
    await afterDetails?.();
  });
});

// ---------- password reset link (/#reset=...) ----------
function resetReturn() {
  const m = location.hash.match(/^#(reset|invite)=([\w.-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  modal(`<h2>${m[1] === 'invite' ? 'Join your team' : 'Set a new password'}</h2><form data-form="reset" data-token="${esc(m[2])}"><label>New password<input name="password" type="password" required minlength="8" autocomplete="new-password"></label><div class="actions"><button>Save password</button></div></form>`);
}
window.addEventListener('hashchange', resetReturn);
resetReturn();

window.addEventListener('beforeunload', (e) => { if ((ed.dirty && $('#cform')) || (jr.dirty && $('#jform'))) { e.preventDefault(); e.returnValue = ''; } });

render();

// JD match: ZIP -> City/State autofill (US)
document.addEventListener('input', async (e) => {
  if (!e.target || e.target.id !== 'cm-zip') return;
  const z = e.target.value.trim().slice(0, 5);
  if (!/^\d{5}$/.test(z)) return;
  try {
    const r = await fetch('/api/consultants/zip/' + z, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) return;
    const d = await r.json();
    const p = d;
    if (!p || e.target.value.trim().slice(0, 5) !== z) return;
    const c = document.querySelector('#cm-city'), st = document.querySelector('#cm-state');
    if (c) c.value = p.city;
    if (st) st.value = p.state;
  } catch (_) {}
});
