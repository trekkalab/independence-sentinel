/**
 * Cloudflare Pages Function: POST /api/submit-event
 *
 * Trekka Summit Steps 54, 125, 136:
 * - Works with BOTH JSON (JS-enhanced) and HTML form POST (no-JS progressive enhancement)
 * - Verifies Cloudflare Turnstile when TURNSTILE_SECRET_KEY is configured
 * - Sanitizes all untrusted inputs (HTML, zero-width, bidi, Unicode tags) & blocks SSRF URLs
 * - Flags prompt-injection attempts as QUARANTINE / MANUAL ONLY (skipped by future Stage 2 AI)
 * - Emails structured approval request via Postmark (outbound stream) + optional D1 insert
 */

import {
  sanitizeText,
  validatePublicUrl,
  detectPromptInjection,
  escapeHtml as esc,
} from '../lib/sanitize.js'
import {
  normalizeUsPhone,
  isTwilioConfigured,
  verifyVerificationToken,
} from '../lib/verify.js'
import { verifyTurnstileStrict } from '../lib/security.js'

export async function onRequestPost(context) {
  const { request, env } = context
  const contentType = (request.headers.get('Content-Type') || '').toLowerCase()
  const wantsJson =
    contentType.includes('application/json') ||
    (request.headers.get('Accept') || '').includes('application/json')

  let body
  try {
    if (contentType.includes('application/json')) {
      body = await request.json()
    } else {
      const fd = await request.formData()
      body = Object.fromEntries(fd.entries())
    }
  } catch {
    return respond(wantsJson, { error: 'Invalid form submission.' }, 400, 'Could not read submission', 'Please go back and try submitting the form again.')
  }

  // Honeypot anti-spam trap
  if (body.website && String(body.website).trim() !== '') {
    return respond(wantsJson, { ok: true, submissionId: 'accepted' }, 200, 'Received for approval', 'Thank you. Your submission has been received.')
  }

  // Verify either the HMAC-signed 2-step verificationToken (which already passed Turnstile in /api/verify/send)
  // or Turnstile directly when no verificationToken was sent yet.
  const verificationToken = String(body.verificationToken || '').trim()
  const verifiedPayload = verificationToken ? await verifyVerificationToken(verificationToken, env) : null

  if (!verifiedPayload) {
    const tsToken = String(body['cf-turnstile-response'] || '').trim()
    const tsOk = await verifyTurnstileStrict(tsToken, request, env)
    if (!tsOk) {
      return respond(
        wantsJson,
        { error: 'Please complete the human verification check and try again.' },
        400,
        'Verification required',
        'Please go back, complete the verification check, and submit again.'
      )
    }
    if (env.DB) {
      return respond(
        wantsJson,
        { error: 'Please verify your email and mobile number with a 6-digit code before submitting.' },
        400,
        'Verification code required',
        'Please enable JavaScript on /submit to complete the 6-digit email and phone verification step before your event enters our approval queue.'
      )
    }
  }

  // Run prompt-injection scan on RAW user fields before HTML/tag stripping
  // so hidden <system> tags, bidi overrides, and Unicode tag smuggling are caught.
  const aiSafety = detectPromptInjection({
    eventName: body.eventName,
    dateTime: body.dateTime,
    price: body.price,
    venue: body.venue,
    verifyUrl: body.verifyUrl,
    description: body.description,
    submitterName: body.submitterName,
  })

  const eventName = sanitizeText(body.eventName, 140)
  const dateTime = sanitizeText(body.dateTime, 120)
  const price = sanitizeText(body.price, 80)
  const venue = sanitizeText(body.venue, 160)
  const verifyUrlRaw = sanitizeText(body.verifyUrl, 500)
  const description = sanitizeText(body.description, 500, { allowNewlines: true })
  const submitterName = sanitizeText(body.submitterName, 100)
  const submitterEmail = sanitizeText(body.submitterEmail, 160).toLowerCase()
  const submitterPhone = sanitizeText(body.submitterPhone, 24)
  const phoneE164 = normalizeUsPhone(submitterPhone)
  const smsVerifyConsent =
    body.smsVerifyConsent === true ||
    body.smsVerifyConsent === 'true' ||
    body.smsVerifyConsent === 'on'

  if (!eventName || !dateTime || !price || !venue || !verifyUrlRaw || !submitterName || !submitterEmail || !submitterPhone) {
    return respond(
      wantsJson,
      { error: 'All required fields (including verification link and mobile number) must be provided.' },
      400,
      'Missing required fields',
      'Please go back and fill in every required field, including a public verification link and mobile phone number.'
    )
  }

  if (!phoneE164) {
    return respond(
      wantsJson,
      { error: 'Please provide a valid 10-digit US mobile phone number.' },
      400,
      'Invalid mobile number',
      'Please go back and enter a valid 10-digit mobile phone number.'
    )
  }

  if (!smsVerifyConsent) {
    return respond(
      wantsJson,
      { error: 'Please check the SMS verification consent box before submitting.' },
      400,
      'SMS consent required',
      'Please go back and check the Event Submission Verification SMS consent box.'
    )
  }

  if (verifiedPayload) {
    if (verifiedPayload.email !== submitterEmail || verifiedPayload.phone !== phoneE164) {
      return respond(
        wantsJson,
        { error: 'Verification code does not match the email or phone number entered. Please verify again.' },
        400,
        'Verification mismatch',
        'Please go back and re-verify your email and mobile phone number.'
      )
    }
    if (isTwilioConfigured(env) && !verifiedPayload.smsVerified) {
      return respond(
        wantsJson,
        { error: 'Please verify both your email and SMS 6-digit codes before submitting.' },
        400,
        'SMS verification required',
        'Please complete both email and SMS code verification.'
      )
    }
  }

  const verifyUrl = validatePublicUrl(verifyUrlRaw, 500)
  if (!verifyUrl) {
    return respond(
      wantsJson,
      { error: 'Verification link must be a valid public http:// or https:// URL.' },
      400,
      'Invalid verification link',
      'Please go back and enter a full public URL starting with https://.'
    )
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submitterEmail)) {
    return respond(
      wantsJson,
      { error: 'Please provide a valid email address.' },
      400,
      'Invalid email address',
      'Please go back and enter a valid email address.'
    )
  }

  const submissionId = crypto.randomUUID()
  const submittedAt = new Date().toISOString()
  const status = aiSafety.flagged ? 'quarantined' : 'pending'
  const aiFlagsJson = aiSafety.flagged ? JSON.stringify(aiSafety.reasons) : null

  if (env.DB) {
    try {
      await env.DB.prepare(
        `INSERT INTO event_submissions
           (id, event_name, date_time, venue, price, verify_url, description, submitter_name, submitter_email, status, ai_flags, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          status,
          aiFlagsJson,
          submittedAt
        )
        .run()
    } catch (err) {
      console.error('D1 event_submissions insert skipped/failed:', err)
    }
  }

  const postmarkToken = env.POSTMARK_SERVER_TOKEN
  const approvalEmail = env.APPROVAL_EMAIL
  const fromEmail = env.FROM_EMAIL || 'The Independence Sentinel News <noreply@independencesentinel.com>'

  if (!postmarkToken || !approvalEmail) {
    console.error('Missing POSTMARK_SERVER_TOKEN or APPROVAL_EMAIL in Pages env.')
    return respond(wantsJson, { error: 'Submission service is not configured yet.' }, 503, 'Service unavailable', 'Please try again shortly.')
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
    submitterPhone,
    submittedAt,
    aiSafety,
  })

  const textBody = [
    aiSafety.flagged
      ? `QUARANTINE / MANUAL ONLY (SKIP AI) — Flagged rules: ${aiSafety.reasons.join(', ')}`
      : `NEW EVENT SUBMISSION FOR APPROVAL`,
    `Submission ID: ${submissionId}`,
    `Queue Status: ${status}`,
    ``,
    `Event: ${eventName}`,
    `Date & Time: ${dateTime}`,
    `Venue: ${venue}`,
    `Price: ${price}`,
    `Verification Link: ${verifyUrl}`,
    description ? `Description: ${description}` : '',
    ``,
    `Submitted By: ${submitterName} <${submitterEmail}> · Phone: ${submitterPhone}`,
    `Submitted At: ${submittedAt}`,
  ]
    .filter(Boolean)
    .join('\n')

  const subjectPrefix = aiSafety.flagged ? '[QUARANTINE · MANUAL ONLY]' : '[Event Approval]'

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
      Subject: `${subjectPrefix} ${eventName} (${dateTime})`,
      HtmlBody: htmlBody,
      TextBody: textBody,
      Tag: aiSafety.flagged ? 'event-submission-quarantined' : 'event-submission',
      MessageStream: 'outbound',
    }),
  })

  if (!pmRes.ok) {
    const detail = await pmRes.text()
    console.error('Postmark approval send failed:', pmRes.status, detail)
    return respond(wantsJson, { error: 'Could not deliver submission for approval. Please try again.' }, 502, 'Delivery error', 'Please go back and try again in a moment.')
  }

  return respond(
    wantsJson,
    { ok: true, submissionId },
    200,
    'Received for approval',
    `We received "${eventName}" and its verification link. A real person in Independence will check the details before Thursday's edition.`
  )
}

async function verifyTurnstile(token, request, env) {
  if (!env.TURNSTILE_SECRET_KEY) return true
  if (!token) return false

  const ip = request.headers.get('CF-Connecting-IP') || ''
  const formData = new URLSearchParams()
  formData.set('secret', env.TURNSTILE_SECRET_KEY)
  formData.set('response', token)
  if (ip) formData.set('remoteip', ip)

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
    })
    const outcome = await res.json()
    return Boolean(outcome.success)
  } catch (err) {
    console.error('Turnstile verify error:', err)
    return false
  }
}

function buildApprovalEmailHtml(s) {
  const quarantineBanner =
    s.aiSafety && s.aiSafety.flagged
      ? `<div style="margin:0 0 18px;padding:12px 14px;background:#fef3c7;border:1px solid #b45309;color:#78350f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;line-height:1.5;">
          <strong>QUARANTINE &middot; MANUAL REVIEW ONLY (AI SKIPPED):</strong> Suspicious prompt-injection pattern(s) detected: <code>${esc(s.aiSafety.reasons.join(', '))}</code>. Do not pass this submission to an automated AI pipeline.
        </div>`
      : ''

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 12px;background:#e9dfcd;color:#181512;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;">
    <tr><td style="padding:32px 28px;">
      ${quarantineBanner}
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:11px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:#8b6b2e;">
        Event Submission &middot; ${s.aiSafety && s.aiSafety.flagged ? 'Quarantined (Manual Only)' : 'Pending Verification'}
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
        Submitted by <strong>${esc(s.submitterName)}</strong> (${esc(s.submitterEmail)} &middot; ${esc(s.submitterPhone)}) &middot; Hit Reply to follow up.<br/>
        ID: ${esc(s.submissionId)} &middot; ${esc(s.submittedAt)}
      </div>
    </td></tr>
  </table>
</body>
</html>`
}

function respond(wantsJson, jsonBody, status, htmlTitle, htmlMessage) {
  if (wantsJson) {
    return new Response(JSON.stringify(jsonBody), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  }
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(htmlTitle)} — The Independence Sentinel</title><link rel="stylesheet" href="/tokens.css?v=20261215h"></head>
<body style="margin:0;padding:48px 16px;background:#e9dfcd;color:#181512;font-family:Georgia,serif;">
  <main style="max-width:560px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;border-top:3px solid #181512;padding:34px 28px;text-align:center;">
    <div style="font-family:-apple-system,sans-serif;font-size:12px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;color:#5f4718;">The Independence Sentinel</div>
    <h1 style="margin:10px 0 12px;font-size:26px;">${esc(htmlTitle)}</h1>
    <p style="margin:0 0 22px;font-size:16px;line-height:1.65;color:#2a241d;">${esc(htmlMessage)}</p>
    <p style="margin:0;font-family:-apple-system,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;">
      <a href="/submit" style="color:#5f4718;">Back to form</a> &middot; <a href="/" style="color:#5f4718;">Home</a>
    </p>
  </main>
</body>
</html>`
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}
