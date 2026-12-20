/**
 * Cloudflare Pages Function: GET /news-sitemap.xml
 *
 * Google News Sitemap (sitemap-news/0.9) for The Independence Sentinel News.
 * Lists published editions and verified local event highlights from the last 48 hours
 * (with clean fallback to the most recent published items so Search Console always sees valid entries).
 */

const SITE_ORIGIN = 'https://independencesentinel.com'
const PUBLICATION_NAME = 'The Independence Sentinel News'

function escXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function toIsoUtc(raw) {
  if (!raw) return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const s = String(raw).trim()
  const norm = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)
    ? s.replace(' ', 'T') + 'Z'
    : /^\d{4}-\d{2}-\d{2}$/.test(s)
      ? s + 'T14:00:00Z'
      : s
  const d = new Date(norm)
  return Number.isNaN(d.getTime())
    ? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
    : d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export async function onRequestGet({ env }) {
  const entries = []

  if (env.DB) {
    try {
      const cutoff48h = new Date(Date.now() - 48 * 3600 * 1000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19)

      const [recentIssues, recentEvents] = await Promise.all([
        env.DB.prepare(
          `SELECT slug, subject, sent_at, issue_date
             FROM published_issues
            WHERE COALESCE(sent_at, issue_date) >= ?
            ORDER BY sent_at DESC
            LIMIT 20`
        )
          .bind(cutoff48h)
          .all()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT slug, title, date_display, start_date, verified_at, created_at
             FROM events
            WHERE status = 'approved'
              AND publish_to_site = 1
              AND COALESCE(age_restricted, 0) = 0
              AND COALESCE(freshness_status, 'ok') NOT IN ('canceled', 'broken_link')
              AND COALESCE(verified_at, created_at) >= ?
            ORDER BY COALESCE(verified_at, created_at) DESC
            LIMIT 40`
        )
          .bind(cutoff48h)
          .all()
          .catch(() => ({ results: [] })),
      ])

      for (const iss of recentIssues.results || []) {
        entries.push({
          loc: `${SITE_ORIGIN}/issues/${encodeURIComponent(iss.slug)}`,
          pubDate: toIsoUtc(iss.sent_at || iss.issue_date),
          title: iss.subject,
        })
      }
      for (const ev of recentEvents.results || []) {
        entries.push({
          loc: `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`,
          pubDate: toIsoUtc(ev.verified_at || ev.created_at),
          title: `${ev.title} (${ev.date_display || ev.start_date})`,
        })
      }

      // If no items published in the exact 48h window, include the latest edition + top upcoming picks
      if (entries.length === 0) {
        const [latestIssues, latestEvents] = await Promise.all([
          env.DB.prepare(
            `SELECT slug, subject, sent_at, issue_date
               FROM published_issues
              ORDER BY issue_number DESC, sent_at DESC
              LIMIT 5`
          )
            .all()
            .catch(() => ({ results: [] })),
          env.DB.prepare(
            `SELECT slug, title, date_display, start_date, verified_at, created_at
               FROM events
              WHERE status = 'approved'
                AND publish_to_site = 1
                AND COALESCE(age_restricted, 0) = 0
                AND COALESCE(freshness_status, 'ok') NOT IN ('canceled', 'broken_link')
              ORDER BY COALESCE(verified_at, created_at) DESC
              LIMIT 10`
          )
            .all()
            .catch(() => ({ results: [] })),
        ])

        for (const iss of latestIssues.results || []) {
          entries.push({
            loc: `${SITE_ORIGIN}/issues/${encodeURIComponent(iss.slug)}`,
            pubDate: toIsoUtc(iss.sent_at || iss.issue_date),
            title: iss.subject,
          })
        }
        for (const ev of latestEvents.results || []) {
          entries.push({
            loc: `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`,
            pubDate: toIsoUtc(ev.verified_at || ev.created_at),
            title: `${ev.title} (${ev.date_display || ev.start_date})`,
          })
        }
      }
    } catch (err) {
      console.error('GET /news-sitemap.xml D1 error:', err)
    }
  }

  const urlsXml = entries
    .map(
      (item) => `  <url>
    <loc>${escXml(item.loc)}</loc>
    <news:news>
      <news:publication>
        <news:name>${escXml(PUBLICATION_NAME)}</news:name>
        <news:language>en</news:language>
      </news:publication>
      <news:publication_date>${escXml(item.pubDate)}</news:publication_date>
      <news:title>${escXml(item.title)}</news:title>
    </news:news>
  </url>`
    )
    .join('\n')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${urlsXml}
</urlset>`

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=900',
    },
  })
}
