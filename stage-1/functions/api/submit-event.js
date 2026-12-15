/**
 * Cloudflare Pages Function: POST /api/submit-event
 *
 * Validates public event submissions (including a mandatory http/https verification URL),
 * sends a structured editorial approval email via Postmark (outbound transactional stream),
 * and optionally writes to D1 (`env.DB`) when attached.
 */

export async function onRequestPost(context) {
  const { request, env } = context

  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid JSON request.' }, 400)
  }

  // Honeypot anti-spam trap: silently accept bot submissions without sending mail
  if (body.website && String(body.website).trim() !== '') {
    return json({ ok: true, submissionId: 'accepted' }, 200)
  }

  const eventName = clean(body.eventName, 140)
  const dateTime = clean(body.dateTime, 120)
  const price = clean(body.price, 80)
  const venue = clean(body.venue, 160)
  const verifyUrlRaw = clean(body.verifyUrl, 500)
  const description = clean(body.description, 500)
  const submitterName = clean(body.submitterName, 100)
  const submitterEmail = clean(body.submitterEmail, 160).toLowerCase()

  if (!eventName || !dateTime || !price || !venue || !verifyUrlRaw || !submitterName || !submitterEmail) {
    return json({ error: 'All required fields (including verification link) must be provided.' }, 400)
  }

  const verifyUrl = validatePublicUrl(verifyUrlRaw)
  if (!verifyUrl) {
    return json(
      { error: 'Verification link must be a valid public http:// or https:// URL.' },
      400
    )
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submitterEmail)) {
    return json({ error: 'Please provide a valid email address.' }, 400)
  }

  const submissionId = crypto.randomUUID()
  const submittedAt = new Date().toISOString()

  // Optional D1 persistence once D1 binding is attached
  if (env.DB) {
    try {
      await env.DB.prepare(
        `INSERT INTO event_submissions
           (id, event_name, date_time, venue, price, verify_url, description, submitter_name, submitter_email, status, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      )
        .bind(
          submissionId,
          eventName,
          dateTime,
          venue,
          price,
          verifyUrl,
          description,
          submitterName,
          submitterEmail,
          submittedAt
        )
        .run()
    } catch (err) {
      console.error('D1 event_submissions insert skipped/failed:', err)
    }
  }

  const postmarkToken = env.POSTMARK_SERVER_TOKEN
  const approvalEmail = env.APPROVAL_EMAIL
  const fromEmail = env.FROM_EMAIL || 'The Sentinel <noreply@independencesentinel.com>'

  if (!postmarkToken || !approvalEmail) {
    console.error('Missing POSTMARK_SERVER_TOKEN or APPROVAL_EMAIL in Pages env.')
    return json({ error: 'Submission service is not configured yet.' }, 503)
  }

  const htmlBody = buildApprovalEmailHtml({
    submissionId,
    eventName,
    dateTime,
    venue,
    price,
    verifyUrl,
    description,
    submitterName,
    submitterEmail,
    submittedAt,
  })

  const textBody = [
    `NEW EVENT SUBMISSION FOR APPROVAL`,
    `Submission ID: ${submissionId}`,
    ``,
    `Event: ${eventName}`,
    `Date & Time: ${dateTime}`,
    `Venue: ${venue}`,
    `Price: ${price}`,
    `Verification Link: ${verifyUrl}`,
    description ? `Description: ${description}` : '',
    ``,
    `Submitted By: ${submitterName} <${submitterEmail}>`,
    `Submitted At: ${submittedAt}`,
  ]
    .filter(Boolean)
    .join('\n')

  const pmRes = await fetch('https://api.postmarkapp.com/email', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Postmark-Server-Token': postmarkToken,
    },
    body: JSON.stringify({
      From: fromEmail,
      To: approvalEmail,
      ReplyTo: submitterEmail,
      Subject: `[Event Approval] ${eventName} (${dateTime})`,
      HtmlBody: htmlBody,
      TextBody: textBody,
      Tag: 'event-submission',
      MessageStream: 'outbound',
    }),
  })

  if (!pmRes.ok) {
    const detail = await pmRes.text()
    console.error('Postmark approval send failed:', pmRes.status, detail)
    return json({ error: 'Could not deliver submission for approval. Please try again.' }, 502)
  }

  return json({ ok: true, submissionId }, 200)
}

function clean(value, maxLen) {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen)
}

function validatePublicUrl(raw) {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const host = u.hostname.toLowerCase()
    if (!host.includes('.') || host === 'localhost' || host.endsWith('.local')) return null
    return u.toString()
  } catch {
    return null
  }
}

function esc(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function buildApprovalEmailHtml(s) {
  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 12px;background:#e9dfcd;color:#181512;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;">
    <tr><td style="padding:32px 28px;">
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:11px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:#8b6b2e;">
        Event Submission &middot; Pending Verification
      </div>
      <h1 style="font-family:Georgia,serif;font-size:24px;margin:8px 0 18px;color:#181512;">
        ${esc(s.eventName)}
      </h1>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:2px solid #181512;border-bottom:1px solid #dfd4c0;margin-bottom:18px;">
        <tr><td style="padding:10px 0;font-family:-apple-system,sans-serif;font-size:13px;color:#6d6253;width:130px;">Date &amp; Time</td><td style="padding:10px 0;font-family:Georgia,serif;font-size:15px;color:#181512;"><strong>${esc(s.dateTime)}</strong></td></tr>
        <tr><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:-apple-system,sans-serif;font-size:13px;color:#6d6253;">Venue</td><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:Georgia,serif;font-size:15px;color:#181512;">${esc(s.venue)}</td></tr>
        <tr><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:-apple-system,sans-serif;font-size:13px;color:#6d6253;">Price</td><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:Georgia,serif;font-size:15px;color:#181512;">${esc(s.price)}</td></tr>
        <tr><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:-apple-system,sans-serif;font-size:13px;color:#6d6253;">Verify Link</td><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:-apple-system,sans-serif;font-size:14px;"><a href="${esc(s.verifyUrl)}" style="color:#8b6b2e;font-weight:700;word-break:break-all;">${esc(s.verifyUrl)}</a></td></tr>
        ${s.description ? `<tr><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:-apple-system,sans-serif;font-size:13px;color:#6d6253;vertical-align:top;">Notes</td><td style="padding:10px 0;border-top:1px solid #ece3d2;font-family:Georgia,serif;font-size:15px;line-height:1.6;color:#2a241d;">${esc(s.description)}</td></tr>` : ''}
      </table>

      <div style="margin:18px 0;">
        <a href="${esc(s.verifyUrl)}" style="display:inline-block;background:#1c1a17;color:#f7f1e6;text-decoration:none;font-family:-apple-system,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.15em;text-transform:uppercase;padding:12px 18px;">
          Open Verification Link &rarr;
        </a>
      </div>

      <div style="margin-top:20px;padding-top:14px;border-top:1px solid #dfd4c0;font-family:-apple-system,sans-serif;font-size:12px;color:#6d6253;line-height:1.6;">
        Submitted by <strong>${esc(s.submitterName)}</strong> (${esc(s.submitterEmail)}) &middot; Hit Reply to follow up directly with the submitter.<br/>
        ID: ${esc(s.submissionId)} &middot; ${esc(s.submittedAt)}
      </div>
    </td></tr>
  </table>
</body>
</html>`
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
