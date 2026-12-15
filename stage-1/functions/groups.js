/**
 * Cloudflare Pages Function: GET /groups
 *
 * Server-rendered Community Groups & Clubs Directory for Independence & Eastern Jackson County.
 * Controlled by D1 `site_settings.publish_groups_directory` switch in /editor:
 *   - When OFF ('0'): returns clean branded Coming Soon (noindex) to public visitors;
 *     signed-in editors see a live Preview Banner + full rendered directory.
 *   - When ON ('1'): serves canonical public directory with CollectionPage + ItemList JSON-LD.
 */

import { getSiteSettings, isSettingEnabled } from './lib/site-settings.js'
import { isAdminRequestAuthorized } from './lib/admin-auth.js'

const GROUP_CATEGORIES = [
  ['civic', 'Civic & History'],
  ['arts', 'Arts & Culture'],
  ['outdoors', 'Parks & Outdoors'],
  ['hobby', 'Hobbies & Games'],
  ['youth', 'Youth & Family'],
  ['service', 'Service & Volunteer'],
  ['sports', 'Sports & Rec'],
  ['faith', 'Faith & Fellowship'],
  ['business', 'Business & Trade'],
]

const CAT_LABEL_MAP = Object.fromEntries(GROUP_CATEGORIES)

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderComingSoonHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Community Groups &amp; Clubs (Coming Soon) — The Independence Sentinel</title>
  <meta name="robots" content="noindex, nofollow" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin:0; background:var(--sentinel-paper-canvas); color:var(--sentinel-ink-primary); font-family:var(--sentinel-font-serif); line-height:1.65; }
    .shell { width:100%; max-width:740px; margin:0 auto; padding:28px 14px 60px; }
    .sheet { background:var(--sentinel-paper-email); border:1px solid var(--sentinel-rule-soft); border-top:3px solid var(--sentinel-ink-black); padding:32px 24px; text-align:center; }
    .kicker { font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:800; letter-spacing:0.2em; text-transform:uppercase; color:var(--sentinel-brass-deep); }
    h1 { margin:10px 0 12px; font-size:clamp(1.6rem,4vw,2.25rem); font-weight:800; color:var(--sentinel-ink-black); }
    p { margin:0 auto 18px; max-width:52ch; color:var(--sentinel-ink-body); }
    .btn { display:inline-block; background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); text-decoration:none; padding:11px 18px; font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; letter-spacing:0.14em; text-transform:uppercase; }
  </style>
</head>
<body>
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
      <div class="kicker">Launching Soon</div>
      <h1>Community Groups &amp; Clubs Directory</h1>
      <p>We are verifying local clubs, neighborhood associations, volunteer groups, and civic organizations across Independence and Eastern Jackson County. Check back soon — or subscribe to Thursday&rsquo;s edition so you hear when it opens.</p>
      <a class="btn" href="/events">Browse Upcoming Events &rarr;</a>
    </main>
  </div>
</body>
</html>`
}

export async function onRequestGet({ request, env }) {
  const settings = await getSiteSettings(env)
  const isPublished = isSettingEnabled(settings, 'publish_groups_directory')
  const isEditor = !isPublished && (await isAdminRequestAuthorized(request, env))

  if (!isPublished && !isEditor) {
    return new Response(renderComingSoonHtml(), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store',
      },
    })
  }

  let groups = []
  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT id, name, slug, category, city, meeting_schedule, location, contact_email,
                website, description, image_url
           FROM groups_and_clubs
          WHERE active = 1
          ORDER BY CASE WHEN LOWER(city) = 'independence' THEN 0 ELSE 1 END, name ASC
          LIMIT 250`
      ).all()
      groups = res.results || []
    } catch (err) {
      console.error('GET /groups D1 error:', err)
    }
  }

  const cities = Array.from(new Set(groups.map((g) => g.city || 'Independence'))).sort((a, b) =>
    a === 'Independence' ? -1 : b === 'Independence' ? 1 : a.localeCompare(b)
  )

  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': 'https://independencesentinel.com/groups#webpage',
        url: 'https://independencesentinel.com/groups',
        name: 'Independence & Eastern Jackson County Community Groups & Clubs — The Independence Sentinel',
        description:
          'Local civic clubs, arts groups, outdoor organizations, youth leagues, and volunteer groups across Independence and Eastern Jackson County, Missouri.',
        inLanguage: 'en-US',
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://independencesentinel.com/' },
          { '@type': 'ListItem', position: 2, name: 'Groups & Clubs', item: 'https://independencesentinel.com/groups' },
        ],
      },
      {
        '@type': 'ItemList',
        numberOfItems: groups.length,
        itemListElement: groups.slice(0, 50).map((g, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          item: {
            '@type': 'Organization',
            name: g.name,
            description: g.description || undefined,
            url: g.website || 'https://independencesentinel.com/groups',
            areaServed: `${g.city || 'Independence'}, MO`,
          },
        })),
      },
    ],
  }).replace(/</g, '\\u003c')

  const cardsHtml = groups
    .map((g) => {
      const catLabel = CAT_LABEL_MAP[g.category] || 'Community'
      const searchBlob = [g.name, g.city, catLabel, g.meeting_schedule, g.location, g.description].join(' ')
      return `
      <article class="dir-card" data-dir-card data-city="${esc((g.city || 'Independence').toLowerCase())}" data-cat="${esc(
        (g.category || 'civic').toLowerCase()
      )}" data-search="${esc(searchBlob)}">
        <div class="dir-strip">
          <span class="dir-cat">${esc(catLabel)}</span>
          <span class="dir-city">${esc(g.city || 'Independence')}, MO</span>
        </div>
        <div class="dir-body">
          <h2>${esc(g.name)}</h2>
          ${g.meeting_schedule ? `<div class="dir-meta"><strong>Meets:</strong> ${esc(g.meeting_schedule)}</div>` : ''}
          ${g.location ? `<div class="dir-meta"><strong>Where:</strong> ${esc(g.location)}</div>` : ''}
          ${g.description ? `<p class="dir-desc">${esc(g.description)}</p>` : ''}
        </div>
        <div class="dir-foot">
          ${
            g.website
              ? `<a href="${esc(g.website)}" target="_blank" rel="noopener">Visit Website &rarr;</a>`
              : `<span class="dir-muted">Local Community Group</span>`
          }
          ${g.contact_email ? `<a href="mailto:${esc(g.contact_email)}">Contact</a>` : ''}
        </div>
      </article>`
    })
    .join('\n')

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Community Groups &amp; Clubs in Independence &amp; Eastern Jackson County — The Independence Sentinel</title>
  <meta name="description" content="Find local civic organizations, hobby clubs, arts groups, outdoor volunteers, and community associations in Independence and Eastern Jackson County, Missouri." />
  <link rel="canonical" href="https://independencesentinel.com/groups" />
  ${!isPublished ? '<meta name="robots" content="noindex, nofollow" />' : ''}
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
    [hidden] { display: none !important; }
    body { margin:0; background:var(--sentinel-paper-canvas); background-image:radial-gradient(rgba(28,26,23,0.035) 1px,transparent 0); background-size:20px 20px; color:var(--sentinel-ink-primary); font-family:var(--sentinel-font-serif); line-height:1.65; }
    a { color:var(--sentinel-brass-deep); text-decoration:underline; text-underline-offset:3px; }
    a:hover { color:var(--sentinel-ink-black); }
    .preview-banner { background:#7c2d12; color:#fffdf8; text-align:center; padding:10px 16px; font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; letter-spacing:0.06em; }
    .preview-banner a { color:#fde68a; }
    .shell { width:100%; margin:0 auto; padding:14px 10px 56px; }
    .sheet { background:var(--sentinel-paper-email); border:1px solid var(--sentinel-rule-soft); box-shadow:0 18px 48px rgba(24,21,18,0.09); padding:24px 18px; }
    .header { padding-bottom:18px; border-bottom:3px double var(--sentinel-ink-black); }
    .kicker { font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:800; letter-spacing:0.2em; text-transform:uppercase; color:var(--sentinel-brass-deep); }
    h1 { margin:8px 0 10px; font-size:clamp(1.75rem,4.2vw,2.75rem); font-weight:800; line-height:1.1; color:var(--sentinel-ink-black); }
    .lead { margin:0; max-width:68ch; color:var(--sentinel-ink-body); font-size:1.02rem; }
    .filter-bar { margin:20px 0; padding:14px 16px; background:var(--sentinel-paper-warm); border:1px solid var(--sentinel-rule-soft); display:grid; gap:12px; }
    .search-input { width:100%; padding:10px 12px; border:1.5px solid var(--sentinel-rule-medium); background:#fff; font-family:var(--sentinel-font-sans); font-size:14px; color:var(--sentinel-ink-primary); }
    .pill-row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    .pill-label { font-family:var(--sentinel-font-sans); font-size:11px; font-weight:800; letter-spacing:0.14em; text-transform:uppercase; color:var(--sentinel-ink-muted); margin-right:4px; }
    .pill { background:#fff; border:1px solid var(--sentinel-rule-medium); padding:5px 11px; font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:700; color:var(--sentinel-ink-primary); cursor:pointer; }
    .pill.is-active { background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); border-color:var(--sentinel-ink-black); }
    .count-line { font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; color:var(--sentinel-ink-muted); margin:0 0 14px; text-transform:uppercase; letter-spacing:0.12em; }
    .dir-grid { display:grid; grid-template-columns:1fr; gap:16px; }
    .dir-card { display:flex; flex-direction:column; background:var(--sentinel-paper-bright); border:1px solid var(--sentinel-rule-soft); border-top:2px solid var(--sentinel-ink-primary); }
    .dir-strip { display:flex; justify-content:space-between; gap:8px; padding:8px 14px; background:var(--sentinel-paper-warm); border-bottom:1px solid var(--sentinel-rule-hairline); font-family:var(--sentinel-font-sans); font-size:11px; font-weight:800; letter-spacing:0.12em; text-transform:uppercase; }
    .dir-cat { color:var(--sentinel-brass-deep); }
    .dir-city { color:var(--sentinel-ink-muted); }
    .dir-body { padding:16px; flex:1; }
    .dir-body h2 { margin:0 0 8px; font-size:1.2rem; font-weight:800; line-height:1.25; color:var(--sentinel-ink-black); }
    .dir-meta { font-family:var(--sentinel-font-sans); font-size:13px; color:var(--sentinel-ink-muted); margin-bottom:4px; }
    .dir-desc { margin:10px 0 0; font-size:0.96rem; color:var(--sentinel-ink-body); }
    .dir-foot { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 16px; border-top:1px solid var(--sentinel-rule-hairline); font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; letter-spacing:0.08em; text-transform:uppercase; }
    .dir-muted { color:var(--sentinel-ink-muted); }
    .footer-note { margin-top:28px; padding-top:18px; border-top:1px solid var(--sentinel-rule-soft); text-align:center; font-family:var(--sentinel-font-sans); font-size:12.5px; color:var(--sentinel-ink-muted); }
    @media (min-width: 768px) {
      .shell { width:90%; padding:24px 0 56px; }
      .sheet { padding:34px 36px; }
      .dir-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); }
    }
    @media (min-width: 1024px) {
      .shell { width:80%; }
      .sheet { padding:42px 48px; }
      .dir-grid { grid-template-columns:repeat(3, minmax(0, 1fr)); }
    }
  </style>
</head>
<body data-page-type="groups">
  ${
    !isPublished
      ? `<div class="preview-banner">EDITOR PREVIEW ONLY — Community Groups Directory is currently OFF for the public. Flip it live in <a href="/editor">/editor &rarr; Groups &amp; Clubs</a>.</div>`
      : ''
  }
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
        <div class="kicker">Community Directory</div>
        <h1>Groups &amp; Clubs in Independence &amp; Eastern Jackson County</h1>
        <p class="lead"><strong>Community groups and clubs</strong> in Independence, Missouri and neighboring Eastern Jackson County cities — civic societies, arts collectives, park volunteers, hobby groups, and local leagues.</p>
      </header>

      <section class="filter-bar" aria-label="Filter community groups">
        <input id="dir-search" class="search-input" type="search" placeholder="Search groups by name, neighborhood, or activity..." aria-label="Search community groups" />
        <div class="pill-row">
          <span class="pill-label">City:</span>
          <button type="button" class="pill is-active" data-filter-city="all">All Cities</button>
          ${cities.map((c) => `<button type="button" class="pill" data-filter-city="${esc(c.toLowerCase())}">${esc(c)}</button>`).join('')}
        </div>
        <div class="pill-row">
          <span class="pill-label">Category:</span>
          <button type="button" class="pill is-active" data-filter-cat="all">All Categories</button>
          ${GROUP_CATEGORIES.map(([slug, label]) => `<button type="button" class="pill" data-filter-cat="${esc(slug)}">${esc(label)}</button>`).join('')}
        </div>
      </section>

      <p id="dir-count" class="count-line">${groups.length} listing${groups.length === 1 ? '' : 's'} shown</p>
      <div class="dir-grid">${cardsHtml}</div>
      <p id="dir-empty" class="footer-note" hidden>No matching groups found. Try clearing your filters.</p>

      <footer class="footer-note">
        Want to add or update your local club? <a href="/submit">Send us your next event or group link</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a>
      </footer>
    </main>
  </div>
  <script src="/directory-filter.js" defer></script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': isPublished ? 'public, max-age=300' : 'no-store',
      ...(isPublished ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
    },
  })
}
