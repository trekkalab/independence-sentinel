/**
 * Cloudflare Pages Function: GET /api/r
 *
 * First-party newsletter link click tracker & verified 302 redirect.
 * Every outbound URL is cryptographically signed with HMAC-SHA256 using
 * ADMIN_API_KEY (or restricted to same-origin https://independencesentinel.com)
 * so this endpoint can never be abused as an open redirect.
 */

import { verifyTrackedRedirectSig } from '../lib/track-sign.js'

const SITE_ORIGIN = 'https://independencesentinel.com'

const ALLOWED_CATEGORIES = new Set([
  'arts-culture',
  'food-markets',
  'family',
  'outdoors',
  'community',
  'music',
  'history',
  'schools',
  'sponsor',
])

const ALLOWED_CITIES = new Set([
  'independence',
  'blue-springs',
  'lees-summit',
  'sugar-creek',
  'grain-valley',
  'raytown',
  'oak-grove',
])

export async function onRequestGet(context) {
  const { request, env, waitUntil } = context
  const url = new URL(request.url)

  const u = (url.searchParams.get('u') || '').trim()
  const t = (url.searchParams.get('t') || 'event').trim().slice(0, 24)
  const s = (url.searchParams.get('s') || '').trim().slice(0, 140)
  const rawC = (url.searchParams.get('c') || '').trim().toLowerCase()
  const c = ALLOWED_CATEGORIES.has(rawC) ? rawC : ''
  const rawCity = (url.searchParams.get('city') || '').trim().toLowerCase()
  const city = ALLOWED_CITIES.has(rawCity) ? rawCity : ''
  const i = (url.searchParams.get('i') || '').trim().slice(0, 40)
  const a21 = url.searchParams.get('a21') === '1'
  const k = (url.searchParams.get('k') || '').trim().slice(0, 120)
  const sig = (url.searchParams.get('sig') || '').trim()

  if (!/^https?:\/\//i.test(u)) {
    return Response.redirect(`${SITE_ORIGIN}/events`, 302)
  }

  const isSameOrigin = u.startsWith(`${SITE_ORIGIN}/`) || u === SITE_ORIGIN
  const sigValid = await verifyTrackedRedirectSig(
    { u, t, s, c, city, i, a21 },
    sig,
    env.ADMIN_API_KEY
  )

  if (!sigValid && !isSameOrigin) {
    return Response.redirect(`${SITE_ORIGIN}/events`, 302)
  }

  // Record click asynchronously so the reader's redirect is instant
  const recordPromise = (async () => {
    if (!env.DB) return
    const dnt = request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1'
    if (dnt) return

    let subscriberId = null
    let optedOut = false
    if (k && k !== 'anon' && k !== '{{UNSUBSCRIBE_TOKEN}}') {
      try {
        const sub = await env.DB.prepare(
          `SELECT id, tracking_opt_out FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`
        )
          .bind(k)
          .first()
        if (sub) {
          subscriberId = sub.id
          optedOut = Number(sub.tracking_opt_out) === 1
        }
      } catch {
        // Ignore if column unavailable
      }
    }

    if (optedOut) return

    const visitorId = subscriberId ? `sub_${subscriberId}` : `anon_email_${i || 'issue'}`
    const eventType = t === 'sponsor' ? 'email_sponsor_click' : 'email_click'
    const metaJson = JSON.stringify({
      issue: i || undefined,
      type: t,
      label: s || undefined,
    })

    try {
      await env.DB.prepare(
        `INSERT INTO first_party_events
           (id, visitor_id, subscriber_id, event_type, entity_slug, category_slug, city, age_restricted, meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          visitorId,
          subscriberId,
          eventType,
          s || null,
          c || (t === 'sponsor' ? 'sponsor' : null),
          city || null,
          a21 ? 1 : 0,
          metaJson
        )
        .run()

      if (subscriberId) {
        const upserts = []
        if (c && c !== 'sponsor') upserts.push(['category', c, 3])
        if (city) upserts.push(['city', city, 2])
        if (a21) upserts.push(['segment', '21_plus', 3])
        if (t === 'sponsor') upserts.push(['segment', 'sponsor_engaged', 3])

        for (const [dim, val, delta] of upserts) {
          await env.DB.prepare(
            `INSERT INTO subscriber_interests (subscriber_id, dimension, value, score, clicks, last_seen_at)
             VALUES (?, ?, ?, ?, 1, datetime('now'))
             ON CONFLICT(subscriber_id, dimension, value) DO UPDATE SET
               score = subscriber_interests.score + excluded.score,
               clicks = subscriber_interests.clicks + 1,
               last_seen_at = datetime('now')`
          )
            .bind(subscriberId, dim, val, delta)
            .run()
        }
      }
    } catch (err) {
      console.error('First-party email click log error:', err)
    }
  })()

  if (typeof waitUntil === 'function') {
    waitUntil(recordPromise)
  } else {
    await recordPromise
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: u,
      'Cache-Control': 'no-store, no-cache',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  })
}
