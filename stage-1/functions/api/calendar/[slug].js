/**
 * Cloudflare Pages Function: GET /api/calendar/[slug]
 *
 * Serves an RFC 5545 .ics calendar file for any approved public event
 * (supports both /api/calendar/<slug> and /api/calendar/<slug>.ics).
 */

import { buildIcsContent } from '../../lib/calendar-links.js'

export async function onRequestGet({ params, env }) {
  if (!env.DB) {
    return new Response('Calendar service unavailable.', { status: 503 })
  }

  const rawSlug = String((params && params.slug) || '').trim()
  const slug = rawSlug.replace(/\.ics$/i, '')
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) {
    return new Response('Event not found.', { status: 404 })
  }

  try {
    const ev = await env.DB.prepare(
      `SELECT slug, title, start_date, date_display, venue, price, description, sentinel_take, age_restricted
         FROM events
        WHERE slug = ? AND status = 'approved' AND publish_to_site = 1
        LIMIT 1`
    )
      .bind(slug)
      .first()

    if (!ev) {
      return new Response('Event not found.', { status: 404 })
    }

    const ics = buildIcsContent(ev)
    return new Response(ics, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${ev.slug}.ics"`,
        'Cache-Control': 'public, max-age=3600',
      },
    })
  } catch (err) {
    console.error('GET /api/calendar/[slug] error:', err)
    return new Response('Could not generate calendar file.', { status: 500 })
  }
}
