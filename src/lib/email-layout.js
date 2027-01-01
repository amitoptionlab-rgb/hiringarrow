// One layout for every system mail. Table + inline styles: Gmail and Outlook ignore most modern CSS.
// No images, so nothing gets blocked. Every value is escaped here; callers pass plain text.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FONT = "font-family:Segoe UI,Helvetica,Arial,sans-serif;";

export function emailLayout({ baseUrl, title, intro, button, link, note, steps = [] }) {
  const url = esc(link), base = esc(baseUrl);
  const step = ([head, body], i) => `<tr>
<td width="44" valign="top" style="padding:0 0 18px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="30" height="30" align="center" bgcolor="#fff1e0" style="${FONT}border-radius:15px;font-size:14px;font-weight:700;color:#a85a08;">${i + 1}</td></tr></table></td>
<td valign="top" style="${FONT}padding:0 0 18px;font-size:14px;line-height:1.55;color:#47637f;"><strong style="display:block;font-size:15px;color:#16324f;">${esc(head)}</strong>${esc(body)}</td></tr>`;
  const stepsBlock = !steps.length ? "" : `<tr><td style="padding:32px 32px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #d3e3f6;">
<tr><td colspan="2" style="${FONT}padding:24px 0 18px;font-size:17px;font-weight:700;color:#16324f;">What you can do next</td></tr>${steps.map(step).join("")}</table></td></tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f9;">
<div style="display:none;max-height:0;overflow:hidden;">${esc(intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eef3f9"><tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td align="center" bgcolor="#16324f" style="${FONT}padding:26px 32px;font-size:22px;font-weight:700;color:#ffffff;border-bottom:4px solid #ff9933;">HiringArrow</td></tr>
<tr><td align="center" style="${FONT}padding:36px 32px 0;font-size:26px;line-height:1.3;font-weight:700;color:#16324f;">${esc(title)}</td></tr>
<tr><td align="center" style="${FONT}padding:12px 32px 0;font-size:15px;line-height:1.6;color:#47637f;">${esc(intro)}</td></tr>
<tr><td align="center" style="padding:26px 32px 0;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#16324f" style="border-radius:8px;">
<a href="${url}" style="${FONT}display:inline-block;padding:15px 40px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">${esc(button)}</a>
</td></tr></table></td></tr>
<tr><td align="center" style="${FONT}padding:12px 32px 0;font-size:13px;color:#6b7f93;">${esc(note)}</td></tr>${stepsBlock}
<tr><td style="padding:28px 32px;"><div style="${FONT}background:#f5f8fc;border-radius:8px;padding:14px 16px;font-size:12px;line-height:1.6;color:#47637f;">Button not working? Paste this link into your browser:<br><a href="${url}" style="color:#1f5fa8;word-break:break-all;">${url}</a></div></td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;"><tr><td align="center" style="${FONT}padding:18px 24px 0;font-size:12px;line-height:1.7;color:#6b7f93;">
If you did not expect this email, you can ignore it.<br>
<a href="mailto:help@hiringarrow.in" style="color:#1f5fa8;">help@hiringarrow.in</a> &nbsp;&nbsp; <a href="${base}/privacy.html" style="color:#1f5fa8;">Privacy</a> &nbsp;&nbsp; <a href="${base}/terms.html" style="color:#1f5fa8;">Terms</a>
</td></tr></table>
</td></tr></table></body></html>`;
}
