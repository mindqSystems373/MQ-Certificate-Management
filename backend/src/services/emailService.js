const nodemailer = require('nodemailer');

let transporter = null;
function isConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      // Gmail's SMTP relay occasionally stalls or rate-limits connections
      // from shared serverless IP ranges (Vercel's), especially under a
      // burst of approvals. Without these, a stalled handshake could hang
      // most of the way to the function's own 30s budget before failing —
      // these cap it well short of that, so sendWithRetry below actually
      // gets a chance to retry within the same request instead of the
      // whole function just timing out.
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 8_000,
    });
  }
  return transporter;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Every "confirmation mail isn't sending" report so far has turned out to be
// a single transient SMTP hiccup (Gmail momentarily refusing/dropping the
// connection) on a path that had zero retries — it would fail once, get
// silently swallowed by the caller's try/catch, and that student would just
// never get their mail with no record anywhere that anything went wrong.
// Retrying a couple of times recovers from the transient case automatically;
// the caller still decides what to do (and now also logs it — see
// studentController.js) if every attempt genuinely fails.
async function sendWithRetry(mailOptions, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await getTransporter().sendMail(mailOptions);
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) await sleep(800);
    }
  }
  throw lastErr;
}

/**
 * Sends (or simulates sending) a certificate to a student's email.
 *
 * PRD explicitly allows either behavior for the demo. We branch on whether SMTP
 * env vars are present rather than a hardcoded flag, so the exact same code path
 * runs in "simulate" mode on a laptop with no mail server and in "real" mode once
 * ops drops SMTP credentials into .env for the client demo — no code change
 * needed to flip that switch.
 */
async function sendCertificateEmail({ to, studentName, certificateNumber, pdfBuffer }) {
  if (!isConfigured()) {
    return { simulated: true, to };
  }

  await sendWithRetry({
    from: process.env.SMTP_FROM || 'Mind Q Systems <no-reply@mindq.example>',
    to,
    subject: `Your Mind Q Systems Certificate (${certificateNumber})`,
    text: `Dear ${studentName},\n\nPlease find attached your certificate (${certificateNumber}).\n\nRegards,\nMind Q Systems`,
    attachments: [{ filename: `${certificateNumber}.pdf`, content: pdfBuffer }],
  });

  return { simulated: false, to };
}

// Sent the moment a student's details are submitted, before management has
// reviewed anything — sets the expectation that a second mail (the actual
// certificate) follows only after approval, matching the two-step
// submit-then-approve workflow the client asked for.
async function sendAcknowledgmentEmail({ to, studentName }) {
  if (!isConfigured()) {
    return { simulated: true, to };
  }

  const text = `Dear ${studentName},

This mail is to acknowledge that the process for generating Mind Q Course completion certificate has been initiated.

The details submitted by you are being reviewed for approval & after approval you shall receive a separate mail with complete details for downloading electronic certificate & also in independently verifying your certificate authenticity.

Please await the next mail with complete details from us.

Regards,
Mind Q admin team`;

  const html = `<div style="font-family:Georgia,serif;font-size:14px;color:#1f2937;line-height:1.6">
<p>Dear ${escapeHtml(studentName)},</p>
<p>This mail is to acknowledge that the process for generating Mind Q Course completion certificate has been initiated.</p>
<p>The details submitted by you are being reviewed for approval &amp; after approval you shall receive a separate mail with complete details for downloading electronic certificate &amp; also in independently verifying your certificate authenticity.</p>
<p>Please await the next mail with complete details from us.</p>
<p>Regards,<br/><strong>Mind Q admin team</strong></p>
</div>`;

  await sendWithRetry({
    from: process.env.SMTP_FROM || 'Mind Q Systems <no-reply@mindq.example>',
    to,
    subject: 'Generate Certificate from Mind Q Systems',
    text,
    html,
  });

  return { simulated: false, to };
}

// Sent once management approves a pending student and the certificate is
// actually generated — carries the download link and the public verification
// link, matching the client's exact reference copy/layout.
async function sendCertificateIssuedEmail({
  to,
  studentName,
  email,
  phone,
  courseName,
  facultyName,
  certificateNumber,
  downloadUrl,
  verifyUrl,
}) {
  if (!isConfigured()) {
    return { simulated: true, to };
  }

  const text = `Dear ${studentName},

Thanks for choosing Mind Q Systems for your training needs.
We truly value your association with us.

Your training completion certificate is generated as per the details provided by you.
Please review the below details & click on the indicated link to download PDF version of your course completion certificate.

Please note that you can provide an online verification reference to prospective employers or others interested in verifying your Mind Q certificate.
The link for verifying your certificate authenticity is given below as well.

If you notice any errors in the certificate please bring it to our attention for correction / modifications at the earliest.

Important: Please download your certificate from the link below and save it safely. This certificate will not be re-issued if you lose or misplace your copy.

Wishing you all the very best.

Name            : ${studentName}
Email           : ${email}
Contact Number  : ${phone}
Course Name     : ${courseName}
Faculty Name    : ${facultyName}
Certificate Number : ${certificateNumber}
Download Link   : ${downloadUrl}
Verification Link  : ${verifyUrl}`;

  const row = (label, value) =>
    `<tr><td style="padding:4px 16px 4px 0;color:#475569;white-space:nowrap">${label}</td><td style="padding:4px 0">${value}</td></tr>`;

  const html = `<div style="font-family:Georgia,serif;font-size:14px;color:#1f2937;line-height:1.6">
<p>Dear ${escapeHtml(studentName)},</p>
<p>Thanks for choosing Mind Q Systems for your training needs.<br/>We truly value your association with us.</p>
<p>Your training completion certificate is generated as per the details provided by you.<br/>
Please review the below details &amp; click on the indicated link to download PDF version of your course completion certificate.</p>
<p>Please note that you can provide an online verification reference to prospective employers or others interested in verifying your Mind Q certificate.<br/>
The link for verifying your certificate authenticity is given below as well.</p>
<p>If you notice any errors in the certificate please bring it to our attention for correction / modifications at the earliest.</p>
<p><strong>Important:</strong> Please download your certificate from the link below and save it safely. This certificate will not be re-issued if you lose or misplace your copy.</p>
<p>Wishing you all the very best.</p>
<table style="border-top:1px solid #cbd5e1;padding-top:8px;margin-top:8px">
${row('Name', escapeHtml(studentName))}
${row('Email', escapeHtml(email))}
${row('Contact Number', escapeHtml(phone))}
${row('Course Name', escapeHtml(courseName))}
${row('Faculty Name', escapeHtml(facultyName))}
${row('Certificate Number', escapeHtml(certificateNumber))}
${row('Download Link', `<a href="${downloadUrl}">Download</a>`)}
${row('Verification Link', `<a href="${verifyUrl}">${verifyUrl}</a>`)}
</table>
</div>`;

  await sendWithRetry({
    from: process.env.SMTP_FROM || 'Mind Q Systems <no-reply@mindq.example>',
    to,
    subject: 'Mind Q Systems Student Course Completion Certificate',
    text,
    html,
  });

  return { simulated: false, to };
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = { sendCertificateEmail, sendAcknowledgmentEmail, sendCertificateIssuedEmail, isConfigured };
