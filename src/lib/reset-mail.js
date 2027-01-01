import { config } from '../config.js';
import { emailLayout } from './email-layout.js';
import { sendMail } from './mailer.js';

export const RESET_TTL_SEC = 30 * 60;

// Never throws: the caller answers the same way whether or not the mail goes out.
export async function sendResetMail(email, token) {
  // The token sits after "#", so it never reaches server or proxy logs.
  const link = config.baseUrl + '/#reset=' + token;
  if (config.mailDriver === 'log') console.log('[reset] link for ' + email + ': ' + link);
  try {
    await sendMail({
      from: config.systemFrom,
      to: email,
      subject: 'Reset your password',
      text: 'Set a new password:\n' + link + '\n\nThis link works once, for 30 minutes. If you did not ask for it, ignore this email.',
      html: emailLayout({ baseUrl: config.baseUrl, link, title: 'Reset your password', button: 'Set a new password',
        intro: 'We received a request to reset the password for ' + email + '.', note: 'This link works once, for 30 minutes.' }),
    });
  } catch (e) {
    console.error('[reset] mail failed:', e.message);
  }
}
