/**
 * Cloudflare Pages Function: GET /issues/[slug]
 *
 * Permanent shareable web mirror of any published Thursday edition of
 * The Independence Sentinel (linked from "Read Online" in every email).
 */

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function extractBodyInner(emailHtml) {
  const m = String(emailHtml || '').match(/<body[^>]*>([\s\S]*?)<\/body>/i)
  const raw = m ? m[1] : String(emailHtml || '')
  return raw
    .replaceAll('{{EDITION_CITY_LABEL}}', 'Independence &amp; Eastern Jackson County')
    .replaceAll('{{PREFERENCES_URL}}', 'https://independencesentinel.com/preferences')
    .replaceAll('{{UNSUBSCRIBE_URL}}', 'https://independencesentinel.com/preferences')
    .replaceAll('{{UNSUBSCRIBE_TOKEN}}', 'web-archive')
}

export async function onRequestGet({ params, env }) {
  const slug = String((params && params.slug) || '').trim()
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) {
    return Response.redirect('https://independencesentinel.com/issues', 302)
  }

  let issue = null
  if (env.DB) {
    try {
      issue = await env.DB.prepare(
        `SELECT slug, issue_number, vol_label, issue_date, subject, preview_text,
                weather_line, html_body, sponsor_name, sent_at
           FROM published_issues
          WHERE slug = ?
          LIMIT 1`
      )
        .bind(slug)
        .first()
    } catch (err) {
      console.error('GET /issues/[slug] D1 error:', err)
    }
  }

  if (!issue) {
    // Graceful redirect to homepage Issue 1 if issue-001 hasn't been broadcast yet
    if (slug === 'issue-001') {
      return Response.redirect('https://independencesentinel.com/#issue-1', 302)
    }
    return Response.redirect('https://independencesentinel.com/issues', 302)
  }

  const canonical = `https://independencesentinel.com/issues/${encodeURIComponent(issue.slug)}`
  const coverImg = 'https://independencesentinel.com/images/social/facebook-cover-1640x624.png'
  const pubDate = issue.sent_at
    ? String(issue.sent_at).replace(' ', 'T') + (String(issue.sent_at).includes('T') ? '' : 'Z')
    : `${issue.issue_date}T14:00:00Z`
  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'NewsArticle',
        headline: issue.subject,
        alternativeHeadline: `${issue.vol_label} — ${issue.issue_date}`,
        description: issue.preview_text || issue.subject,
        image: [coverImg],
        datePublished: pubDate,
        dateModified: pubDate,
        mainEntityOfPage: canonical,
        url: canonical,
        author: {
          '@type': 'NewsMediaOrganization',
          name: 'The Independence Sentinel News',
          url: 'https://independencesentinel.com/',
        },
        publisher: {
          '@type': 'NewsMediaOrganization',
          name: 'The Independence Sentinel News',
          url: 'https://independencesentinel.com/',
          logo: {
            '@type': 'ImageObject',
            url: 'https://independencesentinel.com/images/social/facebook-profile-1080x1080.png',
            width: 1080,
            height: 1080,
          },
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://independencesentinel.com/' },
          { '@type': 'ListItem', position: 2, name: 'Past Editions', item: 'https://independencesentinel.com/issues' },
          { '@type': 'ListItem', position: 3, name: issue.vol_label, item: canonical },
        ],
      },
    ],
  }).replace(/</g, '\\u003c')

  const innerHtml = extractBodyInner(issue.html_body)

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(issue.subject)} — ${esc(issue.vol_label)} | The Independence Sentinel</title>
  <meta name="description" content="${esc(issue.preview_text || issue.subject)}" />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <meta property="og:title" content="${esc(issue.subject)}" />
  <meta property="og:description" content="${esc(issue.preview_text || issue.subject)}" />
  <meta property="og:type" content="article" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta property="og:image" content="${coverImg}" />
  <link rel="canonical" href="${esc(canonical)}" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <script src="/clarity.js" defer></script>
  <script type="application/ld+json">${ldJson}</script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin:0; background:#e9dfcd; color:#1c1a17; font-family:var(--sentinel-font-serif); }
    .archive-bar { max-width:600px; margin:16px auto 0; padding:10px 14px; background:#f4ecdd; border:1px solid #d6cab5; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; }
    .archive-bar a { color:#5f4718; text-decoration:underline; }
  </style>
</head>
<body data-page-type="issue-detail">
  <nav class="site-nav" aria-label="Site navigation">
    <div class="site-nav-inner">
      <a class="site-nav-brand" href="/"><img class="site-nav-logo" src="/favicon.svg" alt="" width="28" height="28" decoding="async" /><span>The Independence Sentinel</span></a>
      <a class="site-nav-account" href="/preferences" aria-label="Reader Preferences" title="Reader Preferences"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></a>
      <div class="site-nav-links">
        <a href="/events">Events</a>
        <a href="/issues" aria-current="page">Past Editions</a>
        <a class="site-nav-cta" href="/join">Subscribe Free</a>
      </div>
    </div>
  </nav>
  <div class="archive-bar">
    <a href="/issues">&larr; All Past Editions</a>
    <button type="button" class="card-share-btn" data-share-btn data-share-url="${esc(canonical)}" data-share-title="${esc(issue.subject)}" data-share-text="${esc(issue.vol_label + ' — ' + issue.subject)}">Share This Edition</button>
  </div>
  ${innerHtml}
  <script src="/share.js" defer></script>
  <script src="/subscribe-prompt.js?v=20261220a" defer></script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
