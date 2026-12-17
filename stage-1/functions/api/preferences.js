/**
 * Cloudflare Pages Function: GET & POST /api/preferences
 *
 * Trekka Summit Steps 54, 125, 136:
 * - Works with BOTH JSON (JS-enhanced) and HTML form POST (no-JS progressive enhancement)
 * - Verifies Cloudflare Turnstile when TURNSTILE_SECRET_KEY is configured
 * - Persists to D1 when bound + sends Postmark sync record
 */

import {
  getClientIpHash,
  checkRateLimit,
  verifyTurnstileStrict,
} from '../lib/security.js'

const VALID_CATEGORIES = [
  'arts-culture',
  'food-markets',
  'family',
  'outdoors',
  'community',
  'music',
  'history',
  'schools',
]

const VALID_CITIES = [
  'independence',
  'blue-springs',
  'lees-summit',
  'sugar-creek',
  'grain-valley',
  'raytown',
  'oak-grove',
]

export async function onRequestGet(context) {
  const { request, env } = context
  const url = new URL(request.url)
  const token = (url.searchParams.get('token') || '').trim()

  if (!token || !env.DB) {
    return json({
      categories: VALID_CATEGORIES,
      cities: VALID_CITIES,
      unsubscribed: false,
      smsNewsletterConsent: false,
      smsPhone: '',
      availableCategories: VALID_CATEGORIES,
      availableCities: VALID_CITIES,
    })
  }

  try {
    const row = await env.DB.prepare(
      `SELECT email, first_name, status, preferences_json, cities_json, sms_newsletter_opt_in, sms_phone, tracking_opt_out
         FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`
    )
      .bind(token)
      .first()
      .catch(() =>
        env.DB.prepare(
          `SELECT email, status, preferences_json, cities_json, sms_newsletter_opt_in, sms_phone
             FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`
        )
          .bind(token)
          .first()
      )

    if (!row) {
      return json({
        firstName: '',
        categories: VALID_CATEGORIES,
        cities: VALID_CITIES,
        unsubscribed: false,
        trackingOptOut: false,
        smsNewsletterConsent: false,
        smsPhone: '',
        availableCategories: VALID_CATEGORIES,
        availableCities: VALID_CITIES,
      })
    }

    let categories = VALID_CATEGORIES
    if (row.preferences_json) {
      try {
        const parsed = JSON.parse(row.preferences_json)
        if (Array.isArray(parsed)) {
          categories = parsed.filter((c) => VALID_CATEGORIES.includes(c))
        }
      } catch {}
    }

    let cities = VALID_CITIES
    if (row.cities_json) {
      try {
        const parsed = JSON.parse(row.cities_json)
        if (Array.isArray(parsed) && parsed.length > 0) {
          cities = parsed.filter((c) => VALID_CITIES.includes(c))
        }
      } catch {}
    }

    return json({
      email: row.email,
      firstName: row.first_name || '',
      categories,
      cities,
      unsubscribed: row.status === 'unsubscribed',
      trackingOptOut: Boolean(row.tracking_opt_out),
      smsNewsletterConsent: Boolean(row.sms_newsletter_opt_in),
      smsPhone: row.sms_phone || '',
      availableCategories: VALID_CATEGORIES,
      availableCities: VALID_CITIES,
    })
  } catch (err) {
    console.error('Preferences GET D1 error:', err)
    return json({
      firstName: '',
      categories: VALID_CATEGORIES,
      cities: VALID_CITIES,
      unsubscribed: false,
      trackingOptOut: false,
      smsNewsletterConsent: false,
      smsPhone: '',
      availableCategories: VALID_CATEGORIES,
      availableCities: VALID_CITIES,
    })
  }
}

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
      body = {
        email: fd.get('email'),
        firstName: fd.get('firstName'),
        token: fd.get('token'),
        website: fd.get('website'),
        unsubscribed: fd.get('unsubscribed') === 'true' || fd.get('unsubscribed') === 'on',
        trackingOptOut: fd.get('trackingOptOut') === 'true' || fd.get('trackingOptOut') === 'on',
        categories: fd.getAll('categories'),
        cities: fd.getAll('cities'),
        smsPhone: fd.get('smsPhone'),
        smsNewsletterConsent: fd.get('smsNewsletterConsent') === 'true' || fd.get('smsNewsletterConsent') === 'on',
        'cf-turnstile-response': fd.get('cf-turnstile-response'),
      }
    }
  } catch {
    return respond(wantsJson, { error: 'Invalid request.' }, 400, 'Could not read request', 'Please go back and try saving your preferences again.')
  }

  // Honeypot anti-spam trap
  if (body.website && String(body.website).trim() !== '') {
    return respond(wantsJson, { ok: true }, 200, 'Preferences saved', 'Your preferences have been updated.')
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
      'Please go back, complete the verification check, and save again.'
    )
  }

  const email = String(body.email || '').trim().toLowerCase().slice(0, 160)
  const firstName = String(body.firstName || body.first_name || '')
    .trim()
    .slice(0, 60)
    .replace(/[^\p{L}\p{M}' -]/gu, '')
    .trim()
  const token = String(body.token || '').trim().slice(0, 120)
  const unsubscribed = Boolean(body.unsubscribed)
  const trackingOptOut = Boolean(body.trackingOptOut)
  const rawCategories = Array.isArray(body.categories) ? body.categories : []
  const categories = unsubscribed
    ? []
    : Array.from(new Set(rawCategories.filter((c) => VALID_CATEGORIES.includes(c))))
  const rawCities = Array.isArray(body.cities) ? body.cities : VALID_CITIES
  const cities = unsubscribed
    ? []
    : Array.from(new Set(rawCities.filter((c) => VALID_CITIES.includes(c))))
  const smsNewsletterConsent = !unsubscribed && Boolean(body.smsNewsletterConsent)
  const smsPhone = smsNewsletterConsent ? String(body.smsPhone || '').trim().slice(0, 24) : ''

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return respond(
      wantsJson,
      { error: 'Please provide a valid email address.' },
      400,
      'Invalid email address',
      'Please go back and enter a valid subscriber email address.'
    )
  }

  if (smsNewsletterConsent && smsPhone.replace(/\D/g, '').length < 10) {
    return respond(
      wantsJson,
      { error: 'Please provide a valid 10-digit US mobile phone number for weekly SMS notifications.' },
      400,
      'Invalid mobile number',
      'Please go back and enter a valid 10-digit mobile phone number to enroll in weekly SMS notifications.'
    )
  }

  if (!unsubscribed && categories.length === 0) {
    return respond(
      wantsJson,
      { error: 'Choose at least one event category, or toggle Unsubscribe.' },
      400,
      'Select a category',
      'Please go back and select at least one event category, or turn on Unsubscribe.'
    )
  }

  if (!unsubscribed && cities.length === 0) {
    return respond(
      wantsJson,
      { error: 'Choose at least one city to follow (for example, Independence).' },
      400,
      'Select a city',
      'Please go back and select at least one city to follow.'
    )
  }

  const updatedAt = new Date().toISOString()
  const prefsJson = JSON.stringify(categories)
  const citiesJson = JSON.stringify(cities)
  let savedToDb = false

  if (env.DB) {
    try {
      const nextStatus = unsubscribed ? 'unsubscribed' : 'active'
      const byToken = token
        ? await env.DB.prepare(
            `SELECT id, email, unsubscribe_token FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`
          )
            .bind(token)
            .first()
        : null
      const byEmail = await env.DB.prepare(
        `SELECT id, email, unsubscribe_token FROM subscribers WHERE email = ? LIMIT 1`
      )
        .bind(email)
        .first()

      // Security fix: never allow unauthenticated email-only takeover/unsubscribe of an existing subscriber.
      // If the subscriber exists and the caller did not supply their valid unsubscribe_token,
      // send a private 1-click Manage Preferences magic link to their inbox instead of mutating D1.
      const tokenMatchesExisting = Boolean(
        byToken && (!byEmail || byToken.id === byEmail.id)
      )

      if (byEmail && !tokenMatchesExisting) {
        const ipHash = await getClientIpHash(request)
        const rl = await checkRateLimit(env, 'prefs_magic', ipHash, { maxHits: 4, windowSeconds: 900 })
        if (!rl.allowed) {
          return respond(
            wantsJson,
            { error: 'Too many preference link requests. Please check your inbox or wait a few minutes.' },
            429,
            'Too many requests',
            'Please wait a few minutes before requesting another preferences link.'
          )
        }

        if (env.POSTMARK_SERVER_TOKEN && byEmail.unsubscribe_token) {
          const fromEmail = env.FROM_EMAIL || 'The Independence Sentinel News <noreply@independencesentinel.com>'
          const magicUrl = `https://independencesentinel.com/preferences?email=${encodeURIComponent(
            byEmail.email
          )}&token=${encodeURIComponent(byEmail.unsubscribe_token)}`
          await fetch('https://api.postmarkapp.com/email', {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN,
            },
            body: JSON.stringify({
              From: fromEmail,
              To: byEmail.email,
              Subject: 'Your private Independence Sentinel preferences link',
              TextBody: [
                `Someone requested to update preferences for ${byEmail.email} on The Independence Sentinel.`,
                ``,
                `Open your private 1-click preferences link to update your first name, cities, categories, SMS, or unsubscribe:`,
                magicUrl,
                ``,
                `If you did not request this, you can safely ignore this email — no changes were made.`,
              ].join('\n'),
              Tag: 'preferences-magic-link',
              MessageStream: 'outbound',
              Headers: [{ Name: 'X-Auto-Response-Suppress', Value: 'OOF, AutoReply' }],
            }),
          }).catch((err) => console.error('Preferences magic link email error:', err))
        }

        return respond(
          wantsJson,
          {
            ok: true,
            magicLinkSent: true,
            message:
              'For your security, we emailed a private 1-click preferences link to ' +
              email +
              '. Open that link from your inbox to save your changes.',
          },
          200,
          'Check your inbox',
          `For your security, we emailed a private 1-click preferences link to ${email}. Open that link to update your preferences.`
        )
      }

      const existing = tokenMatchesExisting ? byToken : null

      if (existing) {
        await env.DB.prepare(
          `UPDATE subscribers
             SET first_name = ?,
                 preferences_json = ?,
                 cities_json = ?,
                 tracking_opt_out = ?,
                 sms_newsletter_opt_in = ?,
                 sms_phone = CASE WHEN ? = 1 THEN ? ELSE sms_phone END,
                 sms_consent_at = CASE WHEN ? = 1 THEN COALESCE(sms_consent_at, datetime('now')) ELSE sms_consent_at END,
                 status = ?,
                 unsubscribed_at = CASE WHEN ? = 'unsubscribed' THEN datetime('now') ELSE NULL END,
                 updated_at = datetime('now')
           WHERE id = ?`
        )
          .bind(
            firstName || null,
            prefsJson,
            citiesJson,
            trackingOptOut ? 1 : 0,
            smsNewsletterConsent ? 1 : 0,
            smsNewsletterConsent ? 1 : 0,
            smsPhone || null,
            smsNewsletterConsent ? 1 : 0,
            nextStatus,
            nextStatus,
            existing.id
          )
          .run()
      } else {
        await env.DB.prepare(
          `INSERT INTO subscribers
             (email, first_name, status, source, unsubscribe_token, preferences_json, cities_json,
              tracking_opt_out, sms_newsletter_opt_in, sms_phone, sms_consent_at)
           VALUES (?, ?, ?, 'preferences', ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END)`
        )
          .bind(
            email,
            firstName || null,
            nextStatus,
            crypto.randomUUID(),
            prefsJson,
            citiesJson,
            trackingOptOut ? 1 : 0,
            smsNewsletterConsent ? 1 : 0,
            smsPhone || null,
            smsNewsletterConsent ? 1 : 0
          )
          .run()
      }
      savedToDb = true
    } catch (err) {
      console.error('Preferences POST D1 error:', err)
    }
  }

  if (env.POSTMARK_SERVER_TOKEN && env.APPROVAL_EMAIL) {
    const fromEmail = env.FROM_EMAIL || 'The Independence Sentinel News <noreply@independencesentinel.com>'
    const statusLabel = unsubscribed
      ? 'UNSUBSCRIBED'
      : `${categories.length} of ${VALID_CATEGORIES.length} categories enabled`

    const pmRes = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN,
      },
      body: JSON.stringify({
        From: fromEmail,
        To: env.APPROVAL_EMAIL,
        Subject: `[Reader Preferences] ${email} — ${statusLabel}`,
        TextBody: [
          `Reader Preference Update`,
          `Email: ${email}`,
          `Status: ${statusLabel}`,
          `Enabled Categories: ${categories.length ? categories.join(', ') : '(none)'}`,
          `Weekly SMS Notifications Opt-In: ${smsNewsletterConsent ? `YES (${smsPhone})` : 'NO'}`,
          `Saved to D1: ${savedToDb ? 'yes' : 'no (D1 not bound yet)'}`,
          `Updated At: ${updatedAt}`,
        ].join('\n'),
        Tag: 'reader-preferences',
        MessageStream: 'outbound',
      }),
    })

    if (!pmRes.ok && !savedToDb) {
      const detail = await pmRes.text()
      console.error('Postmark preference sync failed:', pmRes.status, detail)
      return respond(wantsJson, { error: 'Could not save preferences right now. Please try again.' }, 502, 'Save error', 'Please go back and try again in a moment.')
    }
  }

  const msg = unsubscribed
    ? `${email} is unsubscribed from The Independence Sentinel Thursday edition.`
    : `Preferences saved for ${email} (${categories.length} of ${VALID_CATEGORIES.length} event types enabled).`

  return respond(
    wantsJson,
    { ok: true, email, categories, unsubscribed, savedToDb, updatedAt },
    200,
    'Preferences saved',
    msg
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

function esc(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function respond(wantsJson, jsonBody, status, htmlTitle, htmlMessage) {
  if (wantsJson) return json(jsonBody, status)
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(htmlTitle)} — The Independence Sentinel</title><link rel="stylesheet" href="/tokens.css?v=20261215h"></head>
<body style="margin:0;padding:48px 16px;background:#e9dfcd;color:#181512;font-family:Georgia,serif;">
  <main style="max-width:560px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;border-top:3px solid #181512;padding:34px 28px;text-align:center;">
    <div style="font-family:-apple-system,sans-serif;font-size:12px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;color:#5f4718;">The Independence Sentinel</div>
    <h1 style="margin:10px 0 12px;font-size:26px;">${esc(htmlTitle)}</h1>
    <p style="margin:0 0 22px;font-size:16px;line-height:1.65;color:#2a241d;">${esc(htmlMessage)}</p>
    <p style="margin:0;font-family:-apple-system,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;">
      <a href="/preferences" style="color:#5f4718;">Back to preferences</a> &middot; <a href="/" style="color:#5f4718;">Home</a>
    </p>
  </main>
</body>
</html>`
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}
