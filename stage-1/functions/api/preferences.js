/**
 * Cloudflare Pages Function: GET & POST /api/preferences
 *
 * Lets readers load and update their event-category preferences (or unsubscribe).
 * Persists directly to D1 (`env.DB`) when attached, and also records updates via
 * Postmark transactional notification to APPROVAL_EMAIL so no reader update is lost.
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

  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid JSON request.' }, 400)
  }

  // Honeypot anti-spam trap
  if (body.website && String(body.website).trim() !== '') {
    return json({ ok: true })
  }

  const email = String(body.email || '')
    .trim()
    .toLowerCase()
    .slice(0, 160)
  const token = String(body.token || '').trim().slice(0, 120)
  const unsubscribed = Boolean(body.unsubscribed)
  const rawCategories = Array.isArray(body.categories) ? body.categories : []
  const categories = unsubscribed
    ? []
    : Array.from(new Set(rawCategories.filter((c) => VALID_CATEGORIES.includes(c))))

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: 'Please provide a valid email address.' }, 400)
  }

  if (!unsubscribed && categories.length === 0) {
    return json(
      { error: 'Choose at least one event category, or toggle Unsubscribe.' },
      400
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

  // Send transactional sync log via Postmark so updates are never lost before D1 is attached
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
      return json({ error: 'Could not save preferences right now. Please try again.' }, 502)
    }
  }

  return json({
    ok: true,
    email,
    categories,
    unsubscribed,
    savedToDb,
    updatedAt,
  })
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
