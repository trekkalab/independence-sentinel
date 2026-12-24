/**
 * Cloudflare Pages Function: POST /api/subscribe
 *
 * Dedicated Stage 1 subscriber signup handler for /join (and QR cards):
 * - Works with BOTH JSON (JS-enhanced) and HTML form POST (no-JS progressive enhancement)
 * - Verifies Cloudflare Turnstile when TURNSTILE_SECRET_KEY is configured
 * - Sanitizes all inputs via ../lib/sanitize.js
 * - Captures optional independent Newsletter SMS Notification opt-in (Twilio Low Volume Mixed)
 * - Persists to D1 when bound + sends welcome email & owner alert via Postmark (outbound stream)
 */

import { sanitizeText, escapeHtml as esc } from '../lib/sanitize.js'
import { getClientIpHash, checkRateLimit, verifyTurnstileStrict } from '../lib/security.js'

const DEFAULT_CATEGORIES = [
  'arts-culture',
  'food-markets',
  'family',
  'outdoors',
  'community',
  'music',
  'history',
  'schools',
]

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
    return respond(
      wantsJson,
      { error: 'Invalid signup request.' },
      400,
      'Could not read signup',
      'Please go back and enter your email address again.'
    )
  }

  // Honeypot anti-spam trap
  if (body.website && String(body.website).trim() !== '') {
    return respond(
      wantsJson,
      { ok: true, subscribed: true },
      200,
      'You are on the list',
      'Watch your inbox Thursday morning for The Independence Sentinel.'
    )
  }

  // Per-IP rate limiting (10 signups / 15 min)
  const ipHash = await getClientIpHash(request)
  const rl = await checkRateLimit(env, 'subscribe', ipHash, { maxHits: 10, windowSeconds: 900 })
  if (!rl.allowed) {
    return respond(
      wantsJson,
      { error: 'Too many signup attempts. Please wait a few minutes and try again.' },
      429,
      'Too many attempts',
      'Please wait a few minutes and try subscribing again.'
    )
  }

  // Verify Cloudflare Turnstile (fail-closed in production)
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

  const email = sanitizeText(body.email, 160).toLowerCase()
  const firstName = sanitizeText(body.firstName || body.first_name || '', 60).replace(/[^\p{L}\p{M}' -]/gu, '').trim()
  const rawSource = sanitizeText(body.source || 'join_page', 40).replace(/[^a-zA-Z0-9_-]/g, '')
  const source = rawSource || 'join_page'
  const smsNewsletterConsent =
    body.smsNewsletterConsent === true ||
    body.smsNewsletterConsent === 'true' ||
    body.smsNewsletterConsent === 'on'
  const smsPhone = smsNewsletterConsent ? sanitizeText(body.smsPhone, 24) : ''

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return respond(
      wantsJson,
      { error: 'Please provide a valid email address.' },
      400,
      'Invalid email address',
      'Please go back and enter a valid email address.'
    )
  }

  if (smsNewsletterConsent && smsPhone.replace(/\D/g, '').length < 10) {
    return respond(
      wantsJson,
      { error: 'Please provide a valid 10-digit US mobile phone number to enable weekly SMS notifications.' },
      400,
      'Invalid mobile number',
      'Please go back and enter a valid 10-digit mobile phone number, or uncheck the optional SMS box.'
    )
  }

  const subscribedAt = new Date().toISOString()
  const unsubscribeToken = crypto.randomUUID()
  let savedToDb = false

  if (env.DB) {
    try {
      const existing = await env.DB.prepare(
        `SELECT id, unsubscribe_token FROM subscribers WHERE email = ? LIMIT 1`
      )
        .bind(email)
        .first()

      if (existing) {
        await env.DB.prepare(
          `UPDATE subscribers
             SET status = 'active',
                 unsubscribed_at = NULL,
                 first_name = CASE WHEN ? != '' THEN ? ELSE first_name END,
                 sms_phone = CASE WHEN ? = 1 THEN ? ELSE sms_phone END,
                 sms_newsletter_opt_in = CASE WHEN ? = 1 THEN 1 ELSE sms_newsletter_opt_in END,
                 sms_opted_in_at = CASE WHEN ? = 1 THEN datetime('now') ELSE sms_opted_in_at END,
                 updated_at = datetime('now')
           WHERE id = ?`
        )
          .bind(
            firstName,
            firstName || null,
            smsNewsletterConsent ? 1 : 0,
            smsPhone || null,
            smsNewsletterConsent ? 1 : 0,
            smsNewsletterConsent ? 1 : 0,
            existing.id
          )
          .run()
      } else {
        await env.DB.prepare(
          `INSERT INTO subscribers
             (email, first_name, status, source, unsubscribe_token, preferences_json, sms_phone, sms_newsletter_opt_in, sms_opted_in_at)
           VALUES (?, ?, 'active', ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END)`
        )
          .bind(
            email,
            firstName || null,
            source,
            unsubscribeToken,
            JSON.stringify(DEFAULT_CATEGORIES),
            smsNewsletterConsent ? smsPhone : null,
            smsNewsletterConsent ? 1 : 0,
            smsNewsletterConsent ? 1 : 0
          )
          .run()
      }
      savedToDb = true
    } catch (err) {
      console.error('Subscribe D1 error:', err)
    }
  }

  const postmarkToken = env.POSTMARK_SERVER_TOKEN
  const approvalEmail = env.APPROVAL_EMAIL
  const fromEmail = env.FROM_EMAIL || 'The Independence Sentinel News <noreply@independencesentinel.com>'

  if (!postmarkToken) {
    if (!savedToDb) {
      return respond(
        wantsJson,
        { error: 'Signup service is not configured yet.' },
        503,
        'Service unavailable',
        'Please try again shortly.'
      )
    }
  } else {
    const prefsUrl = `https://independencesentinel.com/preferences?email=${encodeURIComponent(email)}`

    // 1. Send warm welcome email to the subscriber
    const welcomeRes = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': postmarkToken,
      },
      body: JSON.stringify({
        From: fromEmail,
        To: email,
        Subject: firstName ? `Welcome to The Independence Sentinel, ${firstName}` : 'Welcome to The Independence Sentinel',
        HtmlBody: buildWelcomeEmailHtml({ email, firstName, prefsUrl, smsNewsletterConsent }),
        TextBody: [
          firstName ? `Welcome to The Independence Sentinel, ${firstName}.` : `Welcome to The Independence Sentinel.`,
          ``,
          `You are on the list for Thursday's weekend guide — eight to twelve verified local picks across Independence and Eastern Jackson County, built to bring neighbors back together for in-person experiences.`,
          ``,
          `Browse this weekend's verified events: https://independencesentinel.com/events`,
          `Read past editions: https://independencesentinel.com/issues`,
          `Choose your event categories & city: ${prefsUrl}`,
          `Hosting an event? Submit it for approval: https://independencesentinel.com/submit`,
          ``,
          `One email a week. Unsubscribe with one click anytime.`,
          `The Independence Sentinel · Independence, Missouri`,
        ].join('\n'),
        Tag: 'welcome-signup',
        MessageStream: 'outbound',
        Headers: [
          { Name: 'X-Auto-Response-Suppress', Value: 'OOF, AutoReply' },
          { Name: 'Precedence', Value: 'bulk' },
        ],
      }),
    })

    if (!welcomeRes.ok && !savedToDb) {
      const detail = await welcomeRes.text()
      console.error('Postmark welcome email failed:', welcomeRes.status, detail)
      return respond(
        wantsJson,
        { error: 'Could not complete signup right now. Please try again.' },
        502,
        'Signup error',
        'Please go back and try again in a moment.'
      )
    }

    // 2. Log signup to owner inbox (ensures zero lost signups even before D1 is bound)
    if (approvalEmail) {
      await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Postmark-Server-Token': postmarkToken,
        },
        body: JSON.stringify({
          From: fromEmail,
          To: approvalEmail,
          Subject: `[New Subscriber] ${email} (${source})`,
          TextBody: [
            `New Independence Sentinel Subscriber`,
            `Email: ${email}`,
            `Source: ${source}`,
            `Weekly SMS Notifications Opt-In: ${smsNewsletterConsent ? `YES (${smsPhone})` : 'NO'}`,
            `Saved to D1: ${savedToDb ? 'yes' : 'no (D1 not bound yet)'}`,
            `Subscribed At: ${subscribedAt}`,
          ].join('\n'),
          Tag: 'new-subscriber',
          MessageStream: 'outbound',
        }),
      }).catch((err) => console.error('Owner subscriber alert failed:', err))
    }
  }

  return respond(
    wantsJson,
    { ok: true, email, source, smsNewsletterConsent, savedToDb, subscribedAt },
    200,
    'You are on the list',
    `We added ${email} for Thursday's edition of The Independence Sentinel. Watch your inbox for a quick welcome note.`
  )
}

function buildWelcomeEmailHtml({ firstName, prefsUrl, smsNewsletterConsent }) {
  const headline = firstName
    ? `Welcome, ${esc(firstName)} &mdash; you&rsquo;re on the Thursday list.`
    : `Welcome, Fellow Citizen &mdash; you&rsquo;re on the Thursday list.`
  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 12px;background:#e9dfcd;color:#181512;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;">
    <tr><td style="padding:32px 28px;">
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:11px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:#8b6b2e;">
        The Independence Sentinel &middot; Independence, Missouri
      </div>
      <h1 style="font-family:Georgia,serif;font-size:26px;margin:10px 0 14px;color:#181512;">
        ${headline}
      </h1>
      <p style="font-family:Georgia,serif;font-size:16px;line-height:1.68;color:#2a241d;margin:0 0 14px;">
        Every Thursday morning, we send the short list: eight to twelve verified local picks across Independence and Eastern Jackson County &mdash; built to bring neighbors back together for in-person experiences in the real world.
      </p>
      <p style="font-family:Georgia,serif;font-size:15px;line-height:1.62;color:#575046;font-style:italic;margin:0 0 16px;">
        Around here we greet our readers as &ldquo;Fellow Citizens&rdquo; &mdash; a quiet hometown nod to Independence&rsquo;s own Mr. Citizen, Harry S. Truman.
      </p>
      ${
        smsNewsletterConsent
          ? `<p style="font-family:-apple-system,sans-serif;font-size:13px;line-height:1.6;color:#5f4718;background:#f7f1e6;border-left:3px solid #b58d3d;padding:10px 12px;margin:0 0 18px;">
              <strong>Weekly SMS Notifications:</strong> You opted in to receive a brief text when Thursday&rsquo;s edition publishes (~1 msg/week). Reply STOP anytime to opt out or HELP for support.
            </p>`
          : ''
      }
      <div style="margin:20px 0;">
        <a href="https://independencesentinel.com/events" style="display:inline-block;background:#1c1a17;color:#f7f1e6;border:1px solid #8b6b2e;text-decoration:none;font-family:-apple-system,sans-serif;font-size:11.5px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;padding:12px 16px;white-space:nowrap;">
          Browse Weekend Events &rarr;
        </a>
      </div>
      <p style="font-family:-apple-system,sans-serif;font-size:13px;line-height:1.65;color:#6d6253;margin:18px 0 0;padding-top:14px;border-top:1px solid #dfd4c0;">
        Want only certain types of events or a specific city? <a href="${esc(prefsUrl)}" style="color:#8b6b2e;font-weight:700;">Choose your event preferences</a>.<br/>
        Catch up anytime in <a href="https://independencesentinel.com/issues" style="color:#8b6b2e;font-weight:700;">Past Editions</a> &middot; Hosting something local? <a href="https://independencesentinel.com/submit" style="color:#8b6b2e;font-weight:700;">Submit an event</a> (always free).
      </p>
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
      <a href="/preferences" style="color:#5f4718;">Event Preferences</a> &middot; <a href="/" style="color:#5f4718;">Home</a>
    </p>
  </main>
</body>
</html>`
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}
