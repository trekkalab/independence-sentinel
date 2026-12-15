/**
 * Cloudflare Pages Function: GET /directory
 *
 * Server-rendered Local Business Directory for Independence & Eastern Jackson County.
 * Controlled by D1 `site_settings.publish_business_directory` switch in /editor:
 *   - Default OFF ('0'): public visitors see clean Coming Soon (noindex) until flipped live!
 *   - Signed-in editors see a live Preview Banner + full rendered directory so listings
 *     can be curated and reviewed before flipping the publish switch ON.
 *   - Explicitly NO jobs board per roadmap.
 */

import { getSiteSettings, isSettingEnabled } from './lib/site-settings.js'
import { isAdminRequestAuthorized } from './lib/admin-auth.js'

const BIZ_CATEGORIES = [
  ['dining', 'Dining & Coffee'],
  ['retail', 'Local Retail'],
  ['professional', 'Professional Services'],
  ['healthcare', 'Healthcare & Wellness'],
  ['home', 'Home & Trades'],
  ['automotive', 'Automotive'],
  ['arts', 'Arts & Entertainment'],
  ['nonprofit', 'Nonprofits'],
  ['religious', 'Faith Communities'],
  ['government', 'Civic & Government'],
  ['education', 'Education'],
  ['other', 'Lodging & Local'],
]

const CAT_LABEL_MAP = Object.fromEntries(BIZ_CATEGORIES)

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
  <title>Local Business Directory (Coming Soon) — The Independence Sentinel</title>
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
      <h1>Independence Local Business Directory</h1>
      <p>Our verified directory of locally owned shops, restaurants, trades, and services across Independence and Eastern Jackson County is currently being curated by our editors.</p>
      <a class="btn" href="/advertise">Sponsor an Upcoming Issue &rarr;</a>
    </main>
  </div>
</body>
</html>`
}

export async function onRequestGet({ request, env }) {
  const settings = await getSiteSettings(env)
  const isPublished = isSettingEnabled(settings, 'publish_business_directory')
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

  let listings = []
  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT id, name, slug, category, city, tier, address, phone, website,
                description, hours, image_url, tagline, featured_sponsor, is_alcohol_business
           FROM directory_listings
          WHERE active = 1
          ORDER BY featured_sponsor DESC,
                   CASE tier WHEN 'sponsor' THEN 0 WHEN 'enhanced' THEN 1 ELSE 2 END,
                   CASE WHEN LOWER(city) = 'independence' THEN 0 ELSE 1 END,
                   name ASC
          LIMIT 300`
      ).all()
      listings = res.results || []
    } catch (err) {
      console.error('GET /directory D1 error:', err)
    }
  }

  const cities = Array.from(new Set(listings.map((b) => b.city || 'Independence'))).sort((a, b) =>
    a === 'Independence' ? -1 : b === 'Independence' ? 1 : a.localeCompare(b)
  )

  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': 'https://independencesentinel.com/directory#webpage',
        url: 'https://independencesentinel.com/directory',
        name: 'Independence & Eastern Jackson County Local Business Directory — The Independence Sentinel',
        description:
          'Verified local businesses, restaurants, shops, and services across Independence and Eastern Jackson County, Missouri.',
        inLanguage: 'en-US',
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://independencesentinel.com/' },
          { '@type': 'ListItem', position: 2, name: 'Business Directory', item: 'https://independencesentinel.com/directory' },
        ],
      },
      {
        '@type': 'ItemList',
        numberOfItems: listings.length,
        itemListElement: listings.slice(0, 50).map((b, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          item: {
            '@type': 'LocalBusiness',
            name: b.name,
            description: b.description || undefined,
            telephone: b.phone || undefined,
            url: b.website || 'https://independencesentinel.com/directory',
            address: b.address || `${b.city || 'Independence'}, MO`,
          },
        })),
      },
    ],
  }).replace(/</g, '\\u003c')

  const cardsHtml = listings
    .map((b) => {
      const catLabel = CAT_LABEL_MAP[b.category] || 'Local Business'
      const isSponsor = b.tier === 'sponsor' || b.featured_sponsor === 1
      const isEnhanced = b.tier === 'enhanced' || isSponsor
      const searchBlob = [b.name, b.city, catLabel, b.address, b.tagline, b.description].join(' ')
      const mapsUrl = b.address ? `https://maps.google.com/?q=${encodeURIComponent(b.address)}` : ''
      return `
      <article class="dir-card${isSponsor ? ' is-sponsor' : ''}" data-dir-card data-city="${esc(
        (b.city || 'Independence').toLowerCase()
      )}" data-cat="${esc((b.category || 'other').toLowerCase())}" data-search="${esc(searchBlob)}">
        ${
          b.image_url && isEnhanced
            ? `<div class="dir-media"><img src="${esc(b.image_url)}" alt="${esc(b.name)}" width="640" height="400" loading="lazy" decoding="async" /></div>`
            : ''
        }
        <div class="dir-strip">
          <span class="dir-cat">${esc(catLabel)}</span>
          <span class="dir-badges">
            ${isSponsor ? '<span class="tier-sponsor">Sponsor</span>' : b.tier === 'enhanced' ? '<span class="tier-enhanced">Enhanced</span>' : '<span class="tier-verified">Verified</span>'}
            <span class="dir-city">${esc(b.city || 'Independence')}, MO</span>
          </span>
        </div>
        <div class="dir-body">
          <h2>${esc(b.name)}</h2>
          ${b.tagline && isSponsor ? `<p class="dir-tagline">${esc(b.tagline)}</p>` : ''}
          ${b.address ? `<div class="dir-meta"><strong>Address:</strong> ${esc(b.address)}</div>` : ''}
          ${b.phone ? `<div class="dir-meta"><strong>Phone:</strong> <a href="tel:${esc(b.phone.replace(/[^+\d]/g, ''))}">${esc(b.phone)}</a></div>` : ''}
          ${b.hours && isEnhanced ? `<div class="dir-meta"><strong>Hours:</strong> ${esc(b.hours)}</div>` : ''}
          ${b.description && isEnhanced ? `<p class="dir-desc">${esc(b.description)}</p>` : ''}
        </div>
        <div class="dir-foot">
          ${
            b.website && isEnhanced
              ? `<a href="${esc(b.website)}" target="_blank" rel="noopener${isSponsor ? ' sponsored' : ''}">Visit Website &rarr;</a>`
              : `<span class="dir-muted">Verified Local Listing</span>`
          }
          ${mapsUrl ? `<a href="${esc(mapsUrl)}" target="_blank" rel="noopener">Directions</a>` : ''}
        </div>
      </article>`
    })
    .join('\n')

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Local Business Directory — Independence &amp; Eastern Jackson County | The Independence Sentinel</title>
  <meta name="description" content="Explore locally verified businesses, restaurants, shops, and services in Independence and Eastern Jackson County, Missouri." />
  <link rel="canonical" href="https://independencesentinel.com/directory" />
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
    .header { padding-bottom:18px; border-bottom:3px double var(--sentinel-ink-black); display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:14px; }
    .kicker { font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:800; letter-spacing:0.2em; text-transform:uppercase; color:var(--sentinel-brass-deep); }
    h1 { margin:8px 0 10px; font-size:clamp(1.75rem,4.2vw,2.75rem); font-weight:800; line-height:1.1; color:var(--sentinel-ink-black); }
    .lead { margin:0; max-width:64ch; color:var(--sentinel-ink-body); font-size:1.02rem; }
    .header-cta { display:inline-block; background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); text-decoration:none; padding:10px 16px; font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:700; letter-spacing:0.14em; text-transform:uppercase; white-space:nowrap; }
    .header-cta:hover { background:var(--sentinel-brass-deep); color:var(--sentinel-paper-warm); }
    .filter-bar { margin:20px 0; padding:14px 16px; background:var(--sentinel-paper-warm); border:1px solid var(--sentinel-rule-soft); display:grid; gap:12px; }
    .search-input { width:100%; padding:10px 12px; border:1.5px solid var(--sentinel-rule-medium); background:#fff; font-family:var(--sentinel-font-sans); font-size:14px; color:var(--sentinel-ink-primary); }
    .pill-row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    .pill-label { font-family:var(--sentinel-font-sans); font-size:11px; font-weight:800; letter-spacing:0.14em; text-transform:uppercase; color:var(--sentinel-ink-muted); margin-right:4px; }
    .pill { background:#fff; border:1px solid var(--sentinel-rule-medium); padding:5px 11px; font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:700; color:var(--sentinel-ink-primary); cursor:pointer; }
    .pill.is-active { background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); border-color:var(--sentinel-ink-black); }
    .count-line { font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; color:var(--sentinel-ink-muted); margin:0 0 14px; text-transform:uppercase; letter-spacing:0.12em; }
    .dir-grid { display:grid; grid-template-columns:1fr; gap:18px; }
    .dir-card { display:flex; flex-direction:column; background:var(--sentinel-paper-bright); border:1px solid var(--sentinel-rule-soft); border-top:2px solid var(--sentinel-ink-primary); }
    .dir-card.is-sponsor { background:var(--sentinel-paper-sponsor); border-color:var(--sentinel-rule-medium); border-top:3px solid var(--sentinel-brass); }
    .dir-media { position:relative; width:100%; aspect-ratio:16 / 10; overflow:hidden; background:var(--sentinel-paper-warm); border-bottom:1px solid var(--sentinel-rule-hairline); }
    .dir-media img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; }
    .dir-strip { display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px 10px; padding:8px 14px; background:var(--sentinel-paper-warm); border-bottom:1px solid var(--sentinel-rule-hairline); font-family:var(--sentinel-font-sans); font-size:11px; font-weight:800; letter-spacing:0.1em; text-transform:uppercase; }
    .dir-cat { color:var(--sentinel-brass-deep); }
    .dir-badges { display:inline-flex; gap:6px; align-items:center; }
    .tier-sponsor { background:var(--sentinel-brass); color:#fff; padding:1px 6px; }
    .tier-enhanced { background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); padding:1px 6px; }
    .tier-verified { background:#e7f3eb; color:#1f5c35; border:1px solid #b9dec5; padding:1px 6px; }
    .dir-city { color:var(--sentinel-ink-muted); }
    .dir-body { padding:16px; flex:1; }
    .dir-body h2 { margin:0 0 8px; font-size:1.2rem; font-weight:800; line-height:1.25; color:var(--sentinel-ink-black); }
    .dir-tagline { margin:0 0 10px; font-style:italic; font-weight:700; color:var(--sentinel-brass-deep); font-size:0.95rem; }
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
<body data-page-type="directory">
  ${
    !isPublished
      ? `<div class="preview-banner">EDITOR PREVIEW ONLY — Local Business Directory is currently OFF for the public. Flip it live in <a href="/editor">/editor &rarr; Business Directory</a>.</div>`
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
        <div>
          <div class="kicker">Local Business Directory</div>
          <h1>Independence &amp; Eastern Jackson County Businesses</h1>
          <p class="lead"><strong>The Independence Sentinel Business Directory</strong> highlights locally verified restaurants, shops, trades, and community organizations across Independence and Eastern Jackson County.</p>
        </div>
        <a class="header-cta" href="/advertise">Sponsor an Issue &rarr;</a>
      </header>

      <section class="filter-bar" aria-label="Filter local businesses">
        <input id="dir-search" class="search-input" type="search" placeholder="Search local businesses by name, neighborhood, or service..." aria-label="Search local businesses" />
        <div class="pill-row">
          <span class="pill-label">City:</span>
          <button type="button" class="pill is-active" data-filter-city="all">All Cities</button>
          ${cities.map((c) => `<button type="button" class="pill" data-filter-city="${esc(c.toLowerCase())}">${esc(c)}</button>`).join('')}
        </div>
        <div class="pill-row">
          <span class="pill-label">Category:</span>
          <button type="button" class="pill is-active" data-filter-cat="all">All Categories</button>
          ${BIZ_CATEGORIES.map(([slug, label]) => `<button type="button" class="pill" data-filter-cat="${esc(slug)}">${esc(label)}</button>`).join('')}
        </div>
      </section>

      <p id="dir-count" class="count-line">${listings.length} listing${listings.length === 1 ? '' : 's'} shown</p>
      <div class="dir-grid">${cardsHtml}</div>
      <p id="dir-empty" class="footer-note" hidden>No matching businesses found. Try clearing your filters.</p>

      <footer class="footer-note">
        Own a local business? <a href="/advertise">Sponsor a Thursday edition or feature an event</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a>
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
