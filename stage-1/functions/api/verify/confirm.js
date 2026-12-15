/**
 * Cloudflare Pages Function: POST /api/verify/confirm
 *
 * Step 2 of /submit verification:
 * - Confirms the 6-digit email code (and 6-digit SMS code when Twilio is configured)
 * - Enforces expiration and max 5 attempts per challenge
 * - Issues a short-lived HMAC-signed verificationToken required by POST /api/submit-event
 */

import { sanitizeText } from '../../lib/sanitize.js'
import {
  normalizeUsPhone,
  isTwilioConfigured,
  hashCode,
  signVerificationToken,
} from '../../lib/verify.js'

const MAX_ATTEMPTS = 5

export async function onRequestPost({ request, env }) {
  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid request.' }, 400)
  }

  if (!env.DB) {
    return json({ error: 'Verification database is not configured.' }, 503)
  }

  const email = sanitizeText(body.submitterEmail || body.email, 160).toLowerCase()
  const phoneE164 = normalizeUsPhone(body.submitterPhone || body.phone)
  const emailChallengeId = sanitizeText(body.emailChallengeId, 80)
  const emailCode = String(body.emailCode || '').replace(/\D/g, '').slice(0, 6)
  const smsChallengeId = sanitizeText(body.smsChallengeId || '', 80)
  const smsCode = String(body.smsCode || '').replace(/\D/g, '').slice(0, 6)
  const smsRequired = isTwilioConfigured(env)

  if (!email || !phoneE164 || !emailChallengeId || emailCode.length !== 6) {
    return json({ error: 'Please enter the 6-digit verification code sent to your email.' }, 400)
  }

  if (smsRequired && (!smsChallengeId || smsCode.length !== 6)) {
    return json({ error: 'Please enter both the 6-digit email code and the 6-digit SMS code.' }, 400)
  }

  const emailOk = await verifyChannel(env.DB, 'email', emailChallengeId, email, emailCode)
  if (!emailOk.ok) {
    return json({ error: emailOk.error }, 400)
  }

  let smsVerified = false
  if (smsRequired || smsChallengeId) {
    const smsOk = await verifyChannel(env.DB, 'sms', smsChallengeId, phoneE164, smsCode)
    if (!smsOk.ok) {
      return json({ error: smsOk.error }, 400)
    }
    smsVerified = true
  }

  const verificationToken = await signVerificationToken(
    {
      email,
      phone: phoneE164,
      smsVerified,
      exp: Date.now() + 30 * 60 * 1000,
    },
    env
  )

  return json({ ok: true, smsVerified, verificationToken })
}

async function verifyChannel(db, channel, id, destination, code) {
  const label = channel === 'sms' ? 'SMS' : 'email'
  const row = await db
    .prepare(
      `SELECT id, destination, code_hash, attempts, verified_at, expires_at
         FROM verification_codes
        WHERE id = ? AND channel = ? LIMIT 1`
    )
    .bind(id, channel)
    .first()

  if (!row || row.destination !== destination) {
    return { ok: false, error: `Invalid ${label} verification session. Please request new codes.` }
  }
  if (row.verified_at) {
    return { ok: false, error: `This ${label} code was already used. Please request a new code.` }
  }
  if (Date.now() > Date.parse(row.expires_at)) {
    return { ok: false, error: `Your ${label} code expired. Click "Resend codes" to get a fresh one.` }
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    return { ok: false, error: `Too many incorrect ${label} code attempts. Please request a new code.` }
  }

  const expectedHash = await hashCode(id, code)
  if (expectedHash !== row.code_hash) {
    await db
      .prepare(`UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?`)
      .bind(id)
      .run()
    return { ok: false, error: `That 6-digit ${label} code did not match. Please double-check and try again.` }
  }

  await db
    .prepare(`UPDATE verification_codes SET verified_at = datetime('now') WHERE id = ?`)
    .bind(id)
    .run()

  return { ok: true }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
