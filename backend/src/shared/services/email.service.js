const env = require('../../config/env');

async function sendEmail({ to, subject, text }) {
  if (!to || !env.resendApiKey) return { skipped: true };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: env.emailFrom, to: [to], subject, text }),
    });
    if (!res.ok) {
      console.warn('[email] Resend failed:', res.status);
      return { sent: false, status: res.status };
    }
    return { sent: true };
  } catch (err) {
    console.warn('[email] Send failed:', err.message);
    return { sent: false };
  }
}

module.exports = { sendEmail };
