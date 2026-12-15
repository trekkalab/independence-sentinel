/**
 * Cloudflare Pages Function: GET & POST /api/preferences
 *
 * Trekka Summit Steps 54, 125, 136:
 * - Works with BOTH JSON (JS-enhanced) and HTML form POST (no-JS progressive enhancement)
 * - Verifies Cloudflare Turnstile when TURNSTILE_SECRET_KEY is configured
 * - Persists to D1 when bound + sends Postmark sync record
 */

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

export async function onRequestGet(context) {
  const { request, env } = context
  const url = new URL(request.url)
  const token = (url.searchParams.get('token') || '').trim()

  if (!token || !env.DB) {
    return json({
      categories: VALID_CATEGORIES,
      unsubscribed: false,
      availableCategories: VALID_CATEGORIES,
    })
  }

  try {
    const row = await env.DB.prepare(
      `SELECT email, status, preferences_json FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`
    )
      .bind(token)
      .first()

    if (!row) {
      return json({
        categories: VALID_CATEGORIES,
        unsubscribed: false,
        availableCategories: VALID_CATEGORIES,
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

    return json({
      email: row.email,
      categories,
      unsubscribed: row.status === 'unsubscribed',
      availableCategories: VALID_CATEGORIES,
    })
  } catch (err) {
    console.error('Preferences GET D1 error:', err)
    return json({
      categories: VALID_CATEGORIES,
      unsubscribed: false,
      availableCategories: VALID_CATEGORIES,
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
        token: fd.get('token'),
        website: fd.get('website'),
        unsubscribed: fd.get('unsubscribed') === 'true' || fd.get('unsubscribed') === 'on',
        categories: fd.getAll('categories'),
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

  // Verify Cloudflare Turnstile (Steps 54, 125, 136)
  const tsToken = String(body['cf-turnstile-response'] || '').trim()
  const tsOk = await verifyTurnstile(tsToken, request, env)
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
  const token = String(body.token || '').trim().slice(0, 120)
  const unsubscribed = Boolean(body.unsubscribed)
  const rawCategories = Array.isArray(body.categories) ? body.categories : []
  const categories = unsubscribed
    ? []
    : Array.from(new Set(rawCategories.filter((c) => VALID_CATEGORIES.includes(c))))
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

  const updatedAt = new Date().toISOString()
  const prefsJson = JSON.stringify(categories)
  let savedToDb = false

  if (env.DB) {
    try {
      const nextStatus = unsubscribed ? 'unsubscribed' : 'active'
      const existing = token
        ? await env.DB.prepare(`SELECT id FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`)
            .bind(token)
            .first()
        : await env.DB.prepare(`SELECT id FROM subscribers WHERE email = ? LIMIT 1`)
            .bind(email)
            .first()

      if (existing) {
        await env.DB.prepare(
          `UPDATE subscribers
             SET preferences_json = ?,
                 status = ?,
                 unsubscribed_at = CASE WHEN ? = 'unsubscribed' THEN datetime('now') ELSE NULL END,
                 updated_at = datetime('now')
           WHERE id = ?`
        )
          .bind(prefsJson, nextStatus, nextStatus, existing.id)
          .run()
      } else {
        await env.DB.prepare(
          `INSERT INTO subscribers (email, status, source, unsubscribe_token, preferences_json)
           VALUES (?, ?, 'preferences', ?, ?)`
        )
          .bind(email, nextStatus, crypto.randomUUID(), prefsJson)
          .run()
      }
      savedToDb = true
    } catch (err) {
      console.error('Preferences POST D1 error:', err)
    }
  }

  if (env.POSTMARK_SERVER_TOKEN && env.APPROVAL_EMAIL) {
    const fromEmail = env.FROM_EMAIL || 'The Sentinel <noreply@independencesentinel.com>'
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
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(htmlTitle)} — The Independence Sentinel</title><link rel="stylesheet" href="/tokens.css"></head>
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
