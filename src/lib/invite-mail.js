import { config } from '../config.js';
import { sendMail } from './mailer.js';

export const INVITE_TTL_SEC = 72 * 60 * 60;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Never throws: the member is already added, and the owner can press "Send again".
export async function sendInviteMail(email, company, token) {
  const link = config.baseUrl + '/#invite=' + token;
  if (config.mailDriver !== 'smtp') console.log('[invite] link for ' + email + ': ' + link);
  try {
    await sendMail({
      from: config.systemFrom,
      to: email,
      subject: 'You are invited to HiringArrow',
      text: 'You have been added to ' + company + ' on HiringArrow. Set your password:\n' + link + '\n\nThis link works once, for 3 days.',
      html: '<p>You have been added to ' + esc(company) + ' on HiringArrow.</p><p><a href="' + link + '">Set your password</a></p><p style="color:#777;font-size:12px">This link works once, for 3 days.</p>',
    });
  } catch (e) {
    console.error('[invite] mail failed:', e.message);
  }
}
