/**
 * Cloudflare Pages Function: GET /api/events
 *
 * Returns human-verified, website-published Independence, MO events from D1.
 * Query params:
 *   ?category=arts-culture   Filter by one of the 8 reader categories
 *   ?featured=1              Only events starred for Thursday's newsletter
 *   ?q=vaile                 Substring search across title, venue, description
 */

import { getChicagoTodayIso, isUpcomingOrOngoing, resolveEventEndDate } from '../lib/upcoming-events.js'

const VALID_CATEGORIES = new Set([
  'arts-culture',
  'food-markets',
  'family',
  'outdoors',
  'community',
  'music',
  'history',
  'schools',
])

export async function onRequestGet({ request, env }) {
  if (!env.DB) {
    return json({ events: [], count: 0, note: 'Database not bound' }, 200)
  }

  const url = new URL(request.url)
  const category = (url.searchParams.get('category') || '').trim().toLowerCase()
  const featured = url.searchParams.get('featured') === '1'
  const includePast = url.searchParams.get('include_past') === '1'
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80)

  const where = ["status = 'approved'", 'publish_to_site = 1']
  const params = []

  if (category && VALID_CATEGORIES.has(category)) {
    where.push('category_slug = ?')
    params.push(category)
  }

  if (featured) {
    where.push('featured_in_newsletter = 1')
  }

  if (q) {
    where.push('(title LIKE ? OR venue LIKE ? OR description LIKE ?)')
    const like = `%${q}%`
    params.push(like, like, like)
  }

  try {
    const queryFull = `SELECT id, slug, title, start_date, date_display, venue, price,
              category_slug, verify_url, image_url, description, sentinel_take,
              source_name, featured_in_newsletter, age_restricted, verified_at,
              verification_status, auto_published, last_freshness_check_at,
              freshness_status, freshness_notes
         FROM events
        WHERE ${where.join(' AND ')}
        ORDER BY start_date ASC, featured_in_newsletter DESC, title ASC
        LIMIT 200`
    const queryFallback = `SELECT id, slug, title, start_date, date_display, venue, price,
              category_slug, verify_url, image_url, description, sentinel_take,
              source_name, featured_in_newsletter, age_restricted, verified_at
         FROM events
        WHERE ${where.join(' AND ')}
        ORDER BY start_date ASC, featured_in_newsletter DESC, title ASC
        LIMIT 200`
    const runQ = async (sql) => {
      const stmt = env.DB.prepare(sql)
      return params.length ? stmt.bind(...params).all() : stmt.all()
    }
    const result = await runQ(queryFull).catch(() => runQ(queryFallback))
    const rawEvents = result.results || []
    const todayIso = getChicagoTodayIso()

    const events = includePast
      ? rawEvents
      : rawEvents
          .filter((ev) => isUpcomingOrOngoing(ev, todayIso))
          .map((ev) => {
            const dates = resolveEventEndDate(ev)
            return {
              ...ev,
              end_date: dates.endIso || ev.start_date,
              is_ongoing: Boolean(dates.startIso && dates.startIso < todayIso && dates.endIso >= todayIso),
            }
          })

    return new Response(JSON.stringify({ count: events.length, events }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      },
    })
  } catch (err) {
    console.error('GET /api/events error:', err)
    return json({ error: 'Could not load events right now.' }, 500)
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
