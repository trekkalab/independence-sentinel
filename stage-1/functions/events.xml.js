/**
 * Cloudflare Pages Function: GET /events.xml
 *
 * Dynamic RSS 2.0 + Media RSS feed of all live approved upcoming events
 * across Independence & Eastern Jackson County.
 *
 * Designed for FREE passive auto-sync on Flipboard, Feedly, Apple News,
 * local aggregators, and reader RSS apps — driving continuous traffic
 * directly to https://independencesentinel.com/events/<slug>.
 */

const SITE_ORIGIN = 'https://independencesentinel.com'

function escXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function toRfc2822(raw) {
  if (!raw) return new Date().toUTCString()
  const s = String(raw).trim()
  const norm = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') + 'Z' : s
  const d = new Date(norm)
  return Number.isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString()
}

function toAbsImage(raw) {
  const s = String(raw || '').trim()
  if (!s) return `${SITE_ORIGIN}/images/social/instagram-welcome-post-1080x1350.png`
  if (s.startsWith('/')) return `${SITE_ORIGIN}${s}`
  if (/^https:\/\//i.test(s)) return s
  return `${SITE_ORIGIN}/images/social/instagram-welcome-post-1080x1350.png`
}

export async function onRequestGet({ env }) {
  const todayIso = new Date().toISOString().slice(0, 10)
  let events = []

  if (env && env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT slug, title, start_date, date_display, venue, price, category_slug,
                image_url, sentinel_take, description, age_restricted, featured_in_newsletter,
                verified_at, updated_at, created_at
           FROM events
          WHERE status = 'approved'
            AND publish_to_site = 1
            AND start_date >= ?
          ORDER BY featured_in_newsletter DESC, start_date ASC, title ASC
          LIMIT 60`
      )
        .bind(todayIso)
        .all()
      events = res.results || []
    } catch (err) {
      console.error('GET /events.xml D1 error:', err)
    }
  }

  const nowRfc = new Date().toUTCString()
  const itemsXml = events
    .map((ev) => {
      const link = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}?utm_source=rss&utm_medium=feed&utm_campaign=events_rss`
      const guid = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`
      const img = toAbsImage(ev.image_url)
      const pubDate = toRfc2822(ev.verified_at || ev.updated_at || ev.created_at)
      const badge = Number(ev.featured_in_newsletter) === 1 ? '★ Thursday Pick: ' : ''
      const title = `${badge}${ev.title} (${ev.date_display || ev.start_date})`
      const summary = [
        ev.sentinel_take ? `The Sentinel's Take: ${ev.sentinel_take}` : '',
        ev.description || '',
        `When: ${ev.date_display || ev.start_date}`,
        `Where: ${ev.venue}`,
        ev.price ? `Admission: ${ev.price}` : '',
        Number(ev.age_restricted) === 1 ? 'Note: 21+ event.' : '',
      ]
        .filter(Boolean)
        .join(' — ')

      return `    <item>
      <title>${escXml(title)}</title>
      <link>${escXml(link)}</link>
      <guid isPermaLink="true">${escXml(guid)}</guid>
      <pubDate>${escXml(pubDate)}</pubDate>
      <category>${escXml(ev.category_slug || 'community')}</category>
      <description>${escXml(summary)}</description>
      <media:content url="${escXml(img)}" medium="image" />
    </item>`
    })
    .join('\n')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>The Independence Sentinel — Upcoming Local Events</title>
    <link>${SITE_ORIGIN}/events</link>
    <atom:link href="${SITE_ORIGIN}/events.xml" rel="self" type="application/rss+xml" />
    <description>Verified upcoming events in Independence and Eastern Jackson County, Missouri — bringing neighbors back together for in-person experiences.</description>
    <language>en-us</language>
    <lastBuildDate>${escXml(nowRfc)}</lastBuildDate>
    <image>
      <url>${SITE_ORIGIN}/images/social/facebook-profile-1080x1080.png</url>
      <title>The Independence Sentinel</title>
      <link>${SITE_ORIGIN}/events</link>
    </image>
${itemsXml}
  </channel>
</rss>`

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
    },
  })
}
