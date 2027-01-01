import { config } from "../config.js";
import { sendMail } from "./mailer.js";
import { emailLayout } from "./email-layout.js";
import { signTimed } from "./tokens.js";

export const VERIFY_TTL_SEC = 24 * 60 * 60;

// Never throws: a mail problem must not break signup/login. The user can log in again to get a fresh link.
export async function sendVerifyMail({ id, email }) {
  const link = config.baseUrl + "/verify/" + signTimed("v", id, VERIFY_TTL_SEC);
  if (config.mailDriver === "log") console.log("[verify] link for " + email + ": " + link);
  try {
    const { providerMsgId } = await sendMail({
      from: config.systemFrom,
      to: email,
      subject: "Confirm your email for HiringArrow",
      text: "Confirm your email to activate your account:\n" + link + "\n\nThis link works for 24 hours. If you did not sign up, ignore this email.",
      html: emailLayout({
        baseUrl: config.baseUrl, link, title: "Confirm your email address", button: "Confirm email",
        intro: "Confirm " + email + " to activate your account.", note: "This link works for 24 hours.",
        steps: [
          ["Import your contacts", "Upload a CSV or Excel file of people who agreed to hear from you."],
          ["Write and check", "Start from a template, see a spam score and send yourself a test."],
          ["Send and follow up", "Replies go to your inbox. Opens, clicks and bounces show on the campaign page."],
        ],
      }),
    });
    console.log("[verify] mail accepted for " + email + " id " + providerMsgId);
    return true;
  } catch (e) {
    console.error("[verify] mail failed:", e.message);
    return false;
  }
}
