import { config } from '../config.js';
import { emailLayout } from './email-layout.js';
import { sendMail } from './mailer.js';

export const INVITE_TTL_SEC = 72 * 60 * 60;

// Never throws: the member is already added, and the owner can press "Send again".
export async function sendInviteMail(email, company, token) {
  const link = config.baseUrl + '/#invite=' + token;
  if (config.mailDriver === 'log') console.log('[invite] link for ' + email + ': ' + link);
  try {
    await sendMail({
      from: config.systemFrom,
      to: email,
      subject: 'You are invited to HiringArrow',
      text: 'You have been added to ' + company + ' on HiringArrow. Set your password:\n' + link + '\n\nThis link works once, for 3 days.',
      html: emailLayout({ baseUrl: config.baseUrl, link, title: 'You are invited to HiringArrow', button: 'Set your password',
        intro: 'You have been added to ' + company + ' on HiringArrow.', note: 'This link works once, for 3 days.' }),
    });
  } catch (e) {
    console.error('[invite] mail failed:', e.message);
  }
}
