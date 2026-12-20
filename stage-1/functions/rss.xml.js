/**
 * Cloudflare Pages Function: GET /rss.xml
 *
 * Dynamic live RSS 2.0 + Media RSS feed for Google News, Google Discover,
 * Apple News, and feed readers:
 *   - Lists all published Thursday editions (/issues/<slug>)
 *   - Followed by upcoming verified featured picks (/events/<slug>)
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

function toRfc822(raw) {
  if (!raw) return new Date().toUTCString()
  const s = String(raw).trim()
  const norm = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)
    ? s.replace(' ', 'T') + 'Z'
    : /^\d{4}-\d{2}-\d{2}$/.test(s)
      ? s + 'T14:00:00Z'
      : s
  const d = new Date(norm)
  return Number.isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString()
}

function absImage(url) {
  const s = String(url || '').trim()
  if (!s) return `${SITE_ORIGIN}/images/social/facebook-cover-1640x624.png`
  if (s.startsWith('/')) return `${SITE_ORIGIN}${s}`
  if (/^https:\/\//i.test(s)) return s
  return `${SITE_ORIGIN}/images/social/facebook-cover-1640x624.png`
}

export async function onRequestGet({ env }) {
  let issues = []
  let events = []

  if (env.DB) {
    try {
      const todayIso = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date())

      const [issRes, evRes] = await Promise.all([
        env.DB.prepare(
          `SELECT slug, vol_label, issue_date, subject, preview_text, sent_at
             FROM published_issues
            ORDER BY issue_number DESC, sent_at DESC
            LIMIT 20`
        )
          .all()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT slug, title, start_date, date_display, venue, price, category_slug,
                  image_url, sentinel_take, description, created_at, verified_at
             FROM events
            WHERE status = 'approved'
              AND publish_to_site = 1
              AND COALESCE(age_restricted, 0) = 0
              AND COALESCE(freshness_status, 'ok') NOT IN ('canceled', 'broken_link')
              AND start_date >= ?
            ORDER BY featured_in_newsletter DESC, start_date ASC
            LIMIT 25`
        )
          .bind(todayIso)
          .all()
          .catch(() => ({ results: [] })),
      ])

      issues = issRes.results || []
      events = evRes.results || []
    } catch (err) {
      console.error('GET /rss.xml D1 error:', err)
    }
  }

  const items = []

  for (const iss of issues) {
    const link = `${SITE_ORIGIN}/issues/${encodeURIComponent(iss.slug)}`
    const img = `${SITE_ORIGIN}/images/social/facebook-cover-1640x624.png`
    items.push(`    <item>
      <title>${escXml(`${iss.vol_label}: ${iss.subject}`)}</title>
      <link>${escXml(link)}</link>
      <guid isPermaLink="true">${escXml(link)}</guid>
      <pubDate>${escXml(toRfc822(iss.sent_at || iss.issue_date))}</pubDate>
      <category>Thursday Edition</category>
      <description>${escXml(iss.preview_text || iss.subject)}</description>
      <media:content url="${escXml(img)}" medium="image" />
    </item>`)
  }

  for (const ev of events) {
    const link = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`
    const img = absImage(ev.image_url)
    const desc = [
      ev.sentinel_take || ev.description || '',
      `${ev.date_display || ev.start_date} at ${ev.venue}${ev.price ? ` (${ev.price})` : ''}.`,
    ]
      .filter(Boolean)
      .join(' ')
    items.push(`    <item>
      <title>${escXml(`${ev.title} — ${ev.date_display || ev.start_date}`)}</title>
      <link>${escXml(link)}</link>
      <guid isPermaLink="true">${escXml(link)}</guid>
      <pubDate>${escXml(toRfc822(ev.verified_at || ev.created_at || ev.start_date))}</pubDate>
      <category>${escXml(ev.category_slug || 'community')}</category>
      <description>${escXml(desc)}</description>
      <media:content url="${escXml(img)}" medium="image" />
    </item>`)
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>The Independence Sentinel News</title>
    <link>${SITE_ORIGIN}/</link>
    <description>Local weekend editions and verified community events across Independence and Eastern Jackson County, Missouri.</description>
    <language>en-us</language>
    <lastBuildDate>${escXml(new Date().toUTCString())}</lastBuildDate>
    <atom:link href="${SITE_ORIGIN}/rss.xml" rel="self" type="application/rss+xml" />
    <image>
      <url>${SITE_ORIGIN}/images/social/facebook-profile-1080x1080.png</url>
      <title>The Independence Sentinel News</title>
      <link>${SITE_ORIGIN}/</link>
    </image>
${items.join('\n')}
  </channel>
</rss>`

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=900',
    },
  })
}
