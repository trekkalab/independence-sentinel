/**
 * Cloudflare Pages Function: POST /api/verify/send
 *
 * Step 1 of /submit verification:
 * - Verifies Cloudflare Turnstile
 * - Rate-limits code requests per email/phone via D1
 * - Emails a 6-digit verification code via Postmark (always active)
 * - Texts a 6-digit verification code via Twilio (automatically active once Twilio secrets are set)
 */

import { sanitizeText } from '../../lib/sanitize.js'
import {
  normalizeUsPhone,
  isTwilioConfigured,
  generateSixDigitCode,
  hashCode,
  sendTwilioSms,
} from '../../lib/verify.js'

export async function onRequestPost({ request, env }) {
  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid request.' }, 400)
  }

  if (body.website && String(body.website).trim() !== '') {
    return json({ ok: true, emailChallengeId: 'accepted', smsRequired: false }, 200)
  }

  // Verify Turnstile
  const tsToken = String(body['cf-turnstile-response'] || '').trim()
  if (env.TURNSTILE_SECRET_KEY) {
    if (!tsToken) {
      return json({ error: 'Please complete the human verification check first.' }, 400)
    }
    const fd = new URLSearchParams()
    fd.set('secret', env.TURNSTILE_SECRET_KEY)
    fd.set('response', tsToken)
    const ip = request.headers.get('CF-Connecting-IP') || ''
    if (ip) fd.set('remoteip', ip)
    try {
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: fd,
      })
      const out = await r.json()
      if (!out.success) {
        return json({ error: 'Human verification check failed. Please try again.' }, 400)
      }
    } catch {
      return json({ error: 'Could not verify Turnstile right now.' }, 502)
    }
  }

  const email = sanitizeText(body.submitterEmail || body.email, 160).toLowerCase()
  const phoneE164 = normalizeUsPhone(body.submitterPhone || body.phone)
  const smsVerifyConsent =
    body.smsVerifyConsent === true ||
    body.smsVerifyConsent === 'true' ||
    body.smsVerifyConsent === 'on'

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: 'Please enter a valid email address.' }, 400)
  }
  if (!phoneE164) {
    return json({ error: 'Please enter a valid 10-digit US mobile phone number.' }, 400)
  }
  if (!smsVerifyConsent) {
    return json({ error: 'Please check the SMS verification consent box first.' }, 400)
  }
  if (!env.DB) {
    return json({ error: 'Verification database is not configured.' }, 503)
  }
  if (!env.POSTMARK_SERVER_TOKEN) {
    return json({ error: 'Email verification service is not configured.' }, 503)
  }

  // Rate limit: max 4 codes per destination in the past 15 minutes
  const recentEmail = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM verification_codes
      WHERE channel = 'email' AND destination = ?
        AND created_at >= datetime('now', '-15 minutes')`
  )
    .bind(email)
    .first()
  if ((recentEmail?.c || 0) >= 4) {
    return json({ error: 'Too many verification requests. Please wait a few minutes and try again.' }, 429)
  }

  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
  const emailChallengeId = crypto.randomUUID()
  const emailCode = generateSixDigitCode()
  const emailHash = await hashCode(emailChallengeId, emailCode)

  await env.DB.prepare(
    `INSERT INTO verification_codes (id, channel, destination, code_hash, expires_at)
     VALUES (?, 'email', ?, ?, ?)`
  )
    .bind(emailChallengeId, email, emailHash, expiresAt)
    .run()

  // Send 6-digit Email code via Postmark
  const fromEmail = env.FROM_EMAIL || 'The Sentinel <noreply@independencesentinel.com>'
  const pmRes = await fetch('https://api.postmarkapp.com/email', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN,
    },
    body: JSON.stringify({
      From: fromEmail,
      To: email,
      Subject: `Your Independence Sentinel verification code: ${emailCode}`,
      TextBody: [
        `Your Independence Sentinel event submission verification code is: ${emailCode}`,
        ``,
        `Enter this 6-digit code on independencesentinel.com/submit to confirm your email and queue your event for editorial review. This code expires in 10 minutes.`,
        ``,
        `If you did not submit an event, you can safely ignore this email.`,
      ].join('\n'),
      HtmlBody: `<!DOCTYPE html><html><body style="margin:0;padding:24px 12px;background:#e9dfcd;color:#181512;font-family:Georgia,serif;"><div style="max-width:520px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;border-top:3px solid #181512;padding:28px 24px;"><div style="font-family:-apple-system,sans-serif;font-size:11px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;color:#8b6b2e;">The Independence Sentinel</div><h1 style="margin:10px 0 12px;font-size:22px;">Verify your event submission</h1><p style="margin:0 0 16px;font-size:15px;line-height:1.6;">Enter this 6-digit code to verify your email address (expires in 10 minutes):</p><div style="font-family:monospace;font-size:32px;font-weight:800;letter-spacing:0.25em;background:#f7f1e6;border:1px solid #c9b794;padding:14px 18px;text-align:center;color:#181512;">${emailCode}</div><p style="margin:16px 0 0;font-family:-apple-system,sans-serif;font-size:12px;color:#6d6253;">If you did not request this code, you can safely ignore this email.</p></div></body></html>`,
      Tag: 'event-verify-email',
      MessageStream: 'outbound',
      Headers: [{ Name: 'X-Auto-Response-Suppress', Value: 'OOF, AutoReply' }],
    }),
  })

  if (!pmRes.ok) {
    const detail = await pmRes.text()
    console.error('Postmark verify email failed:', pmRes.status, detail)
    return json({ error: 'Could not send email verification code right now.' }, 502)
  }

  // Send 6-digit SMS code via Twilio if configured
  let smsChallengeId = null
  const smsRequired = isTwilioConfigured(env)

  if (smsRequired) {
    const recentSms = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM verification_codes
        WHERE channel = 'sms' AND destination = ?
          AND created_at >= datetime('now', '-15 minutes')`
    )
      .bind(phoneE164)
      .first()
    if ((recentSms?.c || 0) >= 4) {
      return json({ error: 'Too many SMS code requests for this number. Please wait a few minutes.' }, 429)
    }

    smsChallengeId = crypto.randomUUID()
    const smsCode = generateSixDigitCode()
    const smsHash = await hashCode(smsChallengeId, smsCode)

    await env.DB.prepare(
      `INSERT INTO verification_codes (id, channel, destination, code_hash, expires_at)
       VALUES (?, 'sms', ?, ?, ?)`
    )
      .bind(smsChallengeId, phoneE164, smsHash, expiresAt)
      .run()

    try {
      await sendTwilioSms(
        phoneE164,
        `The Independence Sentinel: Your event verification code is ${smsCode}. Expires in 10 minutes. Reply STOP to opt out, HELP for help.`,
        env
      )
    } catch (err) {
      console.error('Twilio verify SMS failed:', err)
      return json({ error: 'Could not send SMS verification code. Please check your mobile number and try again.' }, 502)
    }
  }

  return json({
    ok: true,
    emailChallengeId,
    smsChallengeId,
    smsRequired,
    expiresInSeconds: 600,
  })
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
