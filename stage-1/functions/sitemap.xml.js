/**
 * Cloudflare Pages Function: GET /sitemap.xml
 *
 * Dynamically serves core canonical pages plus every approved, website-published
 * Independence, MO event leaf page (/events/<slug>) with accurate lastmod dates.
 */

import { getSiteSettings, isSettingEnabled } from './lib/site-settings.js'

const SITE_ORIGIN = 'https://independencesentinel.com'

const STATIC_URLS = [
  { loc: '/', changefreq: 'weekly', priority: '1.0' },
  { loc: '/events', changefreq: 'daily', priority: '0.9' },
  { loc: '/issues', changefreq: 'weekly', priority: '0.8' },
  { loc: '/join', changefreq: 'monthly', priority: '0.8' },
  { loc: '/submit', changefreq: 'monthly', priority: '0.7' },
  { loc: '/preferences', changefreq: 'monthly', priority: '0.6' },
  { loc: '/privacy', changefreq: 'yearly', priority: '0.4' },
  { loc: '/terms', changefreq: 'yearly', priority: '0.4' },
  { loc: '/sms-terms', changefreq: 'yearly', priority: '0.4' },
]

export async function onRequestGet({ env }) {
  const today = new Date().toISOString().slice(0, 10)
  let eventRows = []
  let issueRows = []
  const settings = await getSiteSettings(env)

  if (env.DB) {
    try {
      const [evRes, issRes] = await Promise.all([
        env.DB.prepare(
          `SELECT slug, COALESCE(substr(updated_at, 1, 10), substr(verified_at, 1, 10), ?) AS lastmod
             FROM events
            WHERE status = 'approved' AND publish_to_site = 1
            ORDER BY start_date ASC
            LIMIT 500`
        )
          .bind(today)
          .all(),
        env.DB.prepare(
          `SELECT slug, COALESCE(substr(sent_at, 1, 10), issue_date, ?) AS lastmod
             FROM published_issues
            ORDER BY issue_number DESC
            LIMIT 200`
        )
          .bind(today)
          .all()
          .catch(() => ({ results: [] })),
      ])
      eventRows = evRes.results || []
      issueRows = issRes.results || []
    } catch (err) {
      console.error('Dynamic sitemap D1 error:', err)
    }
  }

  const dynamicStatic = [...STATIC_URLS]
  if (isSettingEnabled(settings, 'publish_groups_directory')) {
    dynamicStatic.splice(2, 0, { loc: '/groups', changefreq: 'weekly', priority: '0.8' })
  }
  if (isSettingEnabled(settings, 'publish_business_directory')) {
    dynamicStatic.splice(2, 0, { loc: '/directory', changefreq: 'weekly', priority: '0.8' })
  }
  if (isSettingEnabled(settings, 'publish_advertise')) {
    dynamicStatic.push({ loc: '/advertise', changefreq: 'monthly', priority: '0.6' })
  }

  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']

  for (const item of dynamicStatic) {
    lines.push(
      `  <url>\n    <loc>${SITE_ORIGIN}${item.loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${item.changefreq}</changefreq>\n    <priority>${item.priority}</priority>\n  </url>`
    )
  }

  for (const row of issueRows) {
    if (!row.slug) continue
    const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(row.lastmod || '') ? row.lastmod : today
    lines.push(
      `  <url>\n    <loc>${SITE_ORIGIN}/issues/${encodeURIComponent(row.slug)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.7</priority>\n  </url>`
    )
  }

  for (const row of eventRows) {
    if (!row.slug) continue
    const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(row.lastmod || '') ? row.lastmod : today
    lines.push(
      `  <url>\n    <loc>${SITE_ORIGIN}/events/${encodeURIComponent(row.slug)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n  </url>`
    )
  }

  lines.push('</urlset>\n')

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
