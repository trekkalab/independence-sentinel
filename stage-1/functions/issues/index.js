/**
 * Cloudflare Pages Function: GET /issues
 *
 * Server-rendered Past Editions Archive of The Independence Sentinel.
 * Lists every published Thursday edition stored in D1 `published_issues`
 * (and always includes Sample Issue No. 1 if no live broadcast has been sent yet).
 */

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function onRequestGet({ env }) {
  let issues = []
  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT slug, issue_number, vol_label, issue_date, subject, preview_text,
                weather_line, sponsor_name, recipient_count, sent_at
           FROM published_issues
          ORDER BY issue_number DESC, sent_at DESC
          LIMIT 100`
      ).all()
      issues = res.results || []
    } catch (err) {
      console.error('GET /issues D1 error:', err)
    }
  }

  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': 'https://independencesentinel.com/issues#webpage',
        url: 'https://independencesentinel.com/issues',
        name: 'Past Editions Archive | The Independence Sentinel',
        description:
          'Browse past Thursday weekend editions of The Independence Sentinel covering Independence and Eastern Jackson County, Missouri.',
        inLanguage: 'en-US',
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://independencesentinel.com/' },
          { '@type': 'ListItem', position: 2, name: 'Past Editions', item: 'https://independencesentinel.com/issues' },
        ],
      },
    ],
  }).replace(/</g, '\\u003c')

  const cardsHtml =
    issues.length > 0
      ? issues
          .map(
            (iss) => `
          <article class="issue-card">
            <div class="issue-strip">
              <span>${esc(iss.vol_label)}</span>
              <span>${esc(iss.issue_date)}</span>
            </div>
            <div class="issue-body">
              <h2><a href="/issues/${encodeURIComponent(iss.slug)}">${esc(iss.subject)}</a></h2>
              ${iss.preview_text ? `<p class="issue-desc">${esc(iss.preview_text)}</p>` : ''}
              ${iss.weather_line ? `<div class="issue-meta"><strong>Forecast:</strong> ${esc(iss.weather_line)}</div>` : ''}
              ${iss.sponsor_name ? `<div class="issue-meta"><strong>Sponsored by:</strong> ${esc(iss.sponsor_name)}</div>` : ''}
            </div>
            <div class="issue-foot">
              <a href="/issues/${encodeURIComponent(iss.slug)}">Read Full Edition &rarr;</a>
            </div>
          </article>`
          )
          .join('\n')
      : `<article class="issue-card">
          <div class="issue-strip">
            <span>VOL. I. &middot; NO. 1.</span>
            <span>Thursday, December 17, 2026</span>
          </div>
          <div class="issue-body">
            <h2><a href="/#issue-1">Eight reasons to put on real pants this weekend</a></h2>
            <p class="issue-desc">Issue 1: Santa, marionettes, a mansion that does not know when to stop, and donuts with dice across Independence, Missouri.</p>
          </div>
          <div class="issue-foot">
            <a href="/#issue-1">Read Issue 1 &rarr;</a>
          </div>
        </article>`

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Past Editions Archive | The Independence Sentinel</title>
  <meta name="description" content="Read past Thursday weekend editions of The Independence Sentinel covering Independence and Eastern Jackson County, Missouri." />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <link rel="canonical" href="https://independencesentinel.com/issues" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="preload" href="/fonts/newsreader-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/fonts/newsreader-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/fonts/inter-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <script src="/clarity.js" defer></script>
  <script type="application/ld+json">${ldJson}</script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin:0; background:var(--sentinel-paper-canvas); background-image:radial-gradient(rgba(28,26,23,0.035) 1px,transparent 0); background-size:20px 20px; color:var(--sentinel-ink-primary); font-family:var(--sentinel-font-serif); line-height:1.65; }
    a { color:var(--sentinel-brass-deep); text-decoration:underline; text-underline-offset:3px; }
    a:hover { color:var(--sentinel-ink-black); }
    .shell { width:100%; margin:0 auto; padding:14px 10px 56px; }
    .sheet { background:var(--sentinel-paper-email); border:1px solid var(--sentinel-rule-soft); box-shadow:0 18px 48px rgba(24,21,18,0.09); padding:24px 18px; }
    .header { padding-bottom:18px; border-bottom:3px double var(--sentinel-ink-black); display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:14px; }
    .kicker { font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:800; letter-spacing:0.2em; text-transform:uppercase; color:var(--sentinel-brass-deep); }
    h1 { margin:8px 0 10px; font-size:clamp(1.75rem,4.2vw,2.65rem); font-weight:800; line-height:1.1; color:var(--sentinel-ink-black); }
    .lead { margin:0; max-width:64ch; color:var(--sentinel-ink-body); font-size:1.02rem; }
    .issues-grid { display:grid; grid-template-columns:1fr; gap:18px; margin-top:24px; }
    .issue-card { display:flex; flex-direction:column; background:var(--sentinel-paper-bright); border:1px solid var(--sentinel-rule-soft); border-top:3px solid var(--sentinel-ink-black); }
    .issue-strip { display:flex; justify-content:space-between; gap:10px; padding:9px 16px; background:var(--sentinel-paper-warm); border-bottom:1px solid var(--sentinel-rule-hairline); font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:800; letter-spacing:0.12em; text-transform:uppercase; color:var(--sentinel-brass-deep); }
    .issue-body { padding:18px; flex:1; }
    .issue-body h2 { margin:0 0 8px; font-size:1.3rem; font-weight:800; line-height:1.25; }
    .issue-body h2 a { color:var(--sentinel-ink-black); text-decoration:none; }
    .issue-body h2 a:hover { color:var(--sentinel-brass-deep); text-decoration:underline; }
    .issue-desc { margin:0 0 10px; font-size:0.98rem; color:var(--sentinel-ink-body); }
    .issue-meta { font-family:var(--sentinel-font-sans); font-size:12.5px; color:var(--sentinel-ink-muted); margin-top:4px; }
    .issue-foot { padding:10px 18px; border-top:1px solid var(--sentinel-rule-hairline); font-family:var(--sentinel-font-sans); font-size:12px; font-weight:800; letter-spacing:0.1em; text-transform:uppercase; }
    @media (min-width: 768px) {
      .shell { width:90%; padding:24px 0 56px; }
      .sheet { padding:34px 36px; }
      .issues-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); }
    }
    @media (min-width: 1024px) {
      .shell { width:80%; }
      .sheet { padding:42px 48px; }
    }
  </style>
</head>
<body data-page-type="issues">
  <nav class="site-nav" aria-label="Site navigation">
    <div class="site-nav-inner">
      <a class="site-nav-brand" href="/"><img class="site-nav-logo" src="/favicon.svg" alt="" width="28" height="28" decoding="async" /><span>The Independence Sentinel</span></a>
      <a class="site-nav-account" href="/preferences" aria-label="Reader Preferences" title="Reader Preferences"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></a>
      <div class="site-nav-links">
        <a href="/events">Events</a>
        <a href="/submit">Submit Event</a>
        <a class="site-nav-cta" href="/join">Subscribe Free</a>
      </div>
    </div>
  </nav>

  <div class="shell">
    <main class="sheet">
      <header class="header">
        <div>
          <div class="kicker">The Independence Sentinel Archive</div>
          <h1>Past Thursday Editions</h1>
          <p class="lead"><strong>Past editions</strong> of The Independence Sentinel are archived online so you can browse recent weekend guides or share an edition with a neighbor.</p>
        </div>
        <a class="site-nav-cta" href="/join">Get Thursday&rsquo;s Edition Free &rarr;</a>
      </header>

      <div class="issues-grid">${cardsHtml}</div>
    </main>
  </div>
  <script src="/subscribe-prompt.js?v=20261220a" defer></script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  })
}
