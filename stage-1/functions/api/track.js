/**
 * Cloudflare Pages Function: POST /api/track
 *
 * First-party, privacy-respecting reader interest telemetry for
 * The Independence Sentinel. Records aggregate category, city, 21+,
 * bookmark, and sponsor engagement into D1 without third-party trackers.
 *
 * Honors Do Not Track (DNT: 1), Global Privacy Control (Sec-GPC: 1),
 * and subscriber `tracking_opt_out = 1`.
 */

import { getClientIpHash, checkRateLimit } from '../lib/security.js'

const ALLOWED_TYPES = new Set([
  'event_view',
  'event_save',
  'filter_change',
  'outbound_click',
  'sponsor_click',
  'page_view',
])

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

const TYPE_WEIGHTS = {
  page_view: 1,
  event_view: 1,
  filter_change: 1,
  event_save: 3,
  outbound_click: 4,
  sponsor_click: 3,
}

function cleanSlug(val, max = 120) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:/ -]/g, '')
    .slice(0, max)
}

export async function onRequestPost(context) {
  const { request, env } = context

  // Respect browser privacy signals unconditionally
  if (
    request.headers.get('DNT') === '1' ||
    request.headers.get('Sec-GPC') === '1'
  ) {
    return new Response(null, { status: 204 })
  }

  // Same-origin guard so third-party sites cannot pollute first-party analytics
  const origin = request.headers.get('Origin') || ''
  if (
    origin &&
    !/^https:\/\/([a-z0-9-]+\.)?independencesentinel\.com$/i.test(origin) &&
    !/^https:\/\/[a-z0-9-]+\.independence-sentinel\.pages\.dev$/i.test(origin) &&
    !/^http:\/\/localhost(:\d+)?$/i.test(origin)
  ) {
    return new Response(null, { status: 403 })
  }

  if (!env.DB) {
    return new Response(null, { status: 204 })
  }

  // Per-IP rate limit (120 telemetry hits / 15 min) to prevent D1 write-flooding
  const ipHash = await getClientIpHash(request)
  const rl = await checkRateLimit(env, 'fp_track', ipHash, { maxHits: 120, windowSeconds: 900 })
  if (!rl.allowed) {
    return new Response(null, { status: 429 })
  }

  let body
  try {
    body = await request.json()
  } catch {
    return new Response(null, { status: 400 })
  }

  const eventType = String(body.eventType || '').trim()
  if (!ALLOWED_TYPES.has(eventType)) {
    return new Response(null, { status: 400 })
  }

  const visitorId = String(body.visitorId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64)
  if (!visitorId || visitorId.length < 8) {
    return new Response(null, { status: 400 })
  }

  const entitySlug = cleanSlug(body.entitySlug, 140) || null
  const rawCat = cleanSlug(body.category, 40)
  const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : null
  const rawCity = cleanSlug(body.city, 40)
  const city = ALLOWED_CITIES.has(rawCity) ? rawCity : null
  const ageRestricted = body.ageRestricted ? 1 : 0
  const freeOnly = Boolean(body.freeOnly)
  const label = cleanSlug(body.label, 80)
  const subToken = String(body.subToken || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 120)

  let subscriberId = null
  if (subToken) {
    try {
      const sub = await env.DB.prepare(
        `SELECT id, tracking_opt_out FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`
      )
        .bind(subToken)
        .first()
      if (sub) {
        if (Number(sub.tracking_opt_out) === 1) {
          return new Response(null, { status: 204 })
        }
        subscriberId = sub.id
      }
    } catch {
      // Ignore if column not yet migrated
    }
  }

  const meta = {}
  if (label) meta.label = label
  if (freeOnly) meta.freeOnly = true
  const metaJson = Object.keys(meta).length > 0 ? JSON.stringify(meta) : null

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
        entitySlug,
        category,
        city,
        ageRestricted,
        metaJson
      )
      .run()

    if (subscriberId) {
      const w = TYPE_WEIGHTS[eventType] || 1
      const upserts = []
      if (category && category !== 'sponsor') {
        upserts.push(['category', category, w])
      }
      if (city) {
        upserts.push(['city', city, w])
      }
      if (ageRestricted) {
        upserts.push(['segment', '21_plus', w + 1])
      }
      if (freeOnly) {
        upserts.push(['segment', 'free_events', 1])
      }
      if (eventType === 'sponsor_click') {
        upserts.push(['segment', 'sponsor_engaged', 3])
      }

      for (const [dim, val, scoreDelta] of upserts) {
        await env.DB.prepare(
          `INSERT INTO subscriber_interests (subscriber_id, dimension, value, score, clicks, last_seen_at)
           VALUES (?, ?, ?, ?, 1, datetime('now'))
           ON CONFLICT(subscriber_id, dimension, value) DO UPDATE SET
             score = subscriber_interests.score + excluded.score,
             clicks = subscriber_interests.clicks + 1,
             last_seen_at = datetime('now')`
        )
          .bind(subscriberId, dim, val, scoreDelta)
          .run()
      }
    }
  } catch (err) {
    console.error('First-party track error:', err)
  }

  return new Response(null, { status: 204 })
}
