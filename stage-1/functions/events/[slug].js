/**
 * Cloudflare Pages Function: GET /events/:slug
 *
 * Server-renders individual shareable Independence, MO event pages directly from D1:
 * - Full Open Graph / Twitter Card tags with the imported source event photo
 * - Google 2026 single-event Event JSON-LD + BreadcrumbList (only on leaf pages)
 * - One-tap Share, .ics calendar download, Google Maps directions, official source link
 * - Related upcoming events for hub-and-spoke internal linking (Trekka Summit Steps 2 & 4)
 */

import { buildGoogleCalendarUrl, buildIcsDownloadUrl } from '../lib/calendar-links.js'

const SITE_ORIGIN = 'https://independencesentinel.com'

const CATEGORY_LABELS = {
  'arts-culture': 'Arts & Performances',
  'food-markets': 'Dining, Coffee & Markets',
  family: 'Family & Kids',
  outdoors: 'Parks & Outdoors',
  community: 'Civic & Community',
  music: 'Live Music & Evenings',
  history: 'Historic Sites & Tours',
  schools: 'High School Events',
}

export async function onRequestGet({ request, params, env }) {
  const slug = String(params.slug || '').trim().toLowerCase()
  if (!slug || !/^[a-z0-9-]+$/.test(slug) || !env.DB) {
    return renderNotFound()
  }

  try {
    const ev = await env.DB.prepare(
      `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
              verify_url, image_url, description, sentinel_take, source_name,
              featured_in_newsletter, age_restricted, created_at, verified_at, updated_at,
              last_freshness_check_at, freshness_status, freshness_notes
         FROM events
        WHERE slug = ? AND status = 'approved' AND publish_to_site = 1
        LIMIT 1`
    )
      .bind(slug)
      .first()
      .catch(() =>
        env.DB.prepare(
          `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                  verify_url, image_url, description, sentinel_take, source_name,
                  featured_in_newsletter, age_restricted, created_at, verified_at, updated_at
             FROM events
            WHERE slug = ? AND status = 'approved' AND publish_to_site = 1
            LIMIT 1`
        )
          .bind(slug)
          .first()
      )

    if (!ev) {
      return renderNotFound()
    }

    const isAgeRestricted = Number(ev.age_restricted) === 1
    const cookieHeader = request.headers.get('Cookie') || ''
    const isAge21Verified = /(?:^|;\s*)sentinel_age_21=1(?:;|$)/.test(cookieHeader)

    // Best practice (DISCUS / FTC / Step 126): on 21+ events, show the blocking
    // popup verification modal BEFORE the details page content is ever loaded.
    if (isAgeRestricted && !isAge21Verified) {
      return new Response(renderAgeGatePage(ev), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          Vary: 'Cookie',
        },
      })
    }

    const relatedSql = isAgeRestricted
      ? `SELECT slug, title, start_date, date_display, venue, price, category_slug, image_url
           FROM events
          WHERE status = 'approved' AND publish_to_site = 1 AND slug != ?
          ORDER BY CASE WHEN category_slug = ? THEN 0 ELSE 1 END, start_date ASC
          LIMIT 3`
      : `SELECT slug, title, start_date, date_display, venue, price, category_slug, image_url
           FROM events
          WHERE status = 'approved' AND publish_to_site = 1 AND slug != ?
            AND COALESCE(age_restricted, 0) = 0
          ORDER BY CASE WHEN category_slug = ? THEN 0 ELSE 1 END, start_date ASC
          LIMIT 3`

    const relatedRes = await env.DB.prepare(relatedSql)
      .bind(slug, ev.category_slug)
      .all()

    const related = relatedRes.results || []
    const headers = isAgeRestricted
      ? {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          Vary: 'Cookie',
        }
      : {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
        }

    return new Response(renderEventHtml(ev, related), {
      status: 200,
      headers,
    })
  } catch (err) {
    console.error('GET /events/:slug error:', err)
    return renderNotFound()
  }
}

function renderEventHtml(ev, related) {
  const canonicalUrl = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`
  const absImageUrl = ev.image_url
    ? ev.image_url.startsWith('/')
      ? `${SITE_ORIGIN}${ev.image_url}`
      : ev.image_url
    : null
  const categoryLabel = CATEGORY_LABELS[ev.category_slug] || ev.category_slug
  const isFree =
    /^(?:free\b|no charge\b)/i.test(String(ev.price || '').trim()) ||
    (/\bfree admission\b/i.test(String(ev.price || '')) && !/\$\s*\d/.test(String(ev.price || '')))
  const isAgeRestricted = Number(ev.age_restricted) === 1
  const metaDesc = (
    ev.sentinel_take ||
    ev.description ||
    `${ev.title} at ${ev.venue} in Independence & Eastern Jackson County, Missouri (${ev.date_display}).`
  ).slice(0, 158)
  const icsHref = buildIcsDataUrl(ev, canonicalUrl)
  const mapsUrl = `https://maps.google.com/?q=${encodeURIComponent(`${ev.venue}, Independence, MO`)}`
  const formattedDay = formatDayHeading(ev.start_date)
  const shareText = `${ev.title} — ${ev.date_display} at ${ev.venue} (Independence, MO)`

  // Google 2026 Single-Event JSON-LD (leaf page only)
  const schemaDates = buildSchemaDates(ev.start_date, ev.date_display)
  const schemaStatus =
    ev.freshness_status === 'canceled'
      ? 'https://schema.org/EventCancelled'
      : 'https://schema.org/EventScheduled'
  const offerAvailability =
    ev.freshness_status === 'canceled'
      ? 'https://schema.org/Discontinued'
      : ev.freshness_status === 'sold_out'
        ? 'https://schema.org/SoldOut'
        : 'https://schema.org/InStock'
  const offerValidFrom = toSchemaValidFrom(ev.created_at || ev.verified_at || ev.updated_at, ev.start_date)

  const eventSchema = {
    '@type': 'Event',
    '@id': `${canonicalUrl}#event`,
    name: ev.title,
    startDate: schemaDates.startDate,
    endDate: schemaDates.endDate,
    eventStatus: schemaStatus,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: ev.venue,
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Independence',
        addressRegion: 'MO',
        addressCountry: 'US',
      },
    },
    description: ev.description || ev.sentinel_take || metaDesc,
    url: canonicalUrl,
    isAccessibleForFree: isFree,
    performer: {
      '@type': 'PerformingGroup',
      name: ev.source_name || ev.venue || 'Independence Community Organizer',
    },
    organizer: {
      '@type': 'Organization',
      name: ev.source_name || 'Independence Community Organizer',
      url: ev.verify_url,
    },
  }
  if (absImageUrl) {
    eventSchema.image = [absImageUrl]
  }
  const numPriceMatch = String(ev.price || '').match(/\$\s*(\d+(?:\.\d{1,2})?)/)
  if (isFree) {
    eventSchema.offers = {
      '@type': 'Offer',
      price: 0,
      priceCurrency: 'USD',
      availability: offerAvailability,
      validFrom: offerValidFrom,
      url: ev.verify_url,
    }
  } else if (numPriceMatch) {
    eventSchema.offers = {
      '@type': 'Offer',
      price: Number(numPriceMatch[1]),
      priceCurrency: 'USD',
      availability: offerAvailability,
      validFrom: offerValidFrom,
      url: ev.verify_url,
    }
  }

  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      eventSchema,
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_ORIGIN}/` },
          { '@type': 'ListItem', position: 2, name: 'Events Calendar', item: `${SITE_ORIGIN}/events` },
          { '@type': 'ListItem', position: 3, name: ev.title, item: canonicalUrl },
        ],
      },
    ],
  }).replace(/</g, '\\u003c')

  const fallbackImgPath = `/images/fallbacks/${CATEGORY_LABELS[ev.category_slug] ? ev.category_slug : 'default'}.svg`
  const heroImgSrc = ev.image_url || fallbackImgPath
  const relatedHtml = related.length
    ? `
      <section class="related-section" aria-labelledby="related-heading">
        <div class="kicker-rule" id="related-heading">More Coming Up in Independence &amp; Eastern Jackson County</div>
        <div class="related-grid">
          ${related
            .map(
              (r) => {
                const relFallback = `/images/fallbacks/${CATEGORY_LABELS[r.category_slug] ? r.category_slug : 'default'}.svg`
                const relSrc = r.image_url || relFallback
                return `
            <article class="rel-card">
              <a class="rel-media" href="/events/${escAttr(r.slug)}"><img src="${escAttr(relSrc)}" data-fallback-cat="${escAttr(r.category_slug || 'default')}"${r.image_url ? '' : ' data-fallback-applied="1"'} alt="${escAttr(r.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" /></a>
              <div class="rel-body">
                <div class="rel-meta">${escHtml(r.date_display || r.start_date)}</div>
                <h3 class="rel-title"><a href="/events/${escAttr(r.slug)}">${escHtml(r.title)}</a></h3>
                <div class="rel-venue">${escHtml(r.venue)}</div>
              </div>
            </article>`
              }
            )
            .join('')}
        </div>
      </section>`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(ev.title)} — Independence &amp; Eastern Jackson County | The Independence Sentinel</title>
  <meta name="description" content="${escAttr(metaDesc)}" />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <link rel="canonical" href="${escAttr(canonicalUrl)}" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <meta name="theme-color" content="#181512" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Sentinel" />
  <meta property="og:title" content="${escAttr(ev.title)} — The Independence Sentinel" />
  <meta property="og:description" content="${escAttr(metaDesc)}" />
  <meta property="og:type" content="article" />
  <meta property="og:url" content="${escAttr(canonicalUrl)}" />
  ${absImageUrl ? `<meta property="og:image" content="${escAttr(absImageUrl)}" />` : ''}
  <meta name="twitter:card" content="${absImageUrl ? 'summary_large_image' : 'summary'}" />
  <meta name="twitter:title" content="${escAttr(ev.title)}" />
  <meta name="twitter:description" content="${escAttr(metaDesc)}" />
  ${absImageUrl ? `<meta name="twitter:image" content="${escAttr(absImageUrl)}" />` : ''}
  <link rel="preload" href="/fonts/newsreader-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/fonts/newsreader-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/fonts/inter-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <link rel="stylesheet" href="/forms.css?v=20261215c" />
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
  <script src="/clarity.js" defer></script>
  <script type="application/ld+json">${ldJson}</script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background-color: var(--sentinel-paper-canvas);
      background-image: radial-gradient(rgba(28, 26, 23, 0.035) 1px, transparent 0);
      background-size: 20px 20px;
      color: var(--sentinel-ink-primary);
      font-family: var(--sentinel-font-serif);
      line-height: 1.65;
      -webkit-font-smoothing: antialiased;
    }
    a { color: var(--sentinel-brass-deep); text-decoration: underline; text-underline-offset: 3px; }
    a:hover { color: var(--sentinel-ink-black); }
    a:focus-visible, button:focus-visible { outline: 3px solid var(--sentinel-brass); outline-offset: 2px; }
    .skip-link { position: absolute; left: -9999px; background: var(--sentinel-ink-black); color: var(--sentinel-paper-warm); padding: 10px 16px; font-family: var(--sentinel-font-sans); font-size: 13px; font-weight: 700; z-index: 100; }
    .skip-link:focus { left: 12px; top: 12px; }
    .shell { width: 100%; margin: 0 auto; padding: 14px 10px 44px; }
    .sheet { width: 100%; background: var(--sentinel-paper-email); border: 1px solid var(--sentinel-rule-soft); box-shadow: 0 18px 48px rgba(24, 21, 18, 0.09); padding: 22px 16px; }
    .top-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 16px; padding-bottom: 14px; border-bottom: 1px solid var(--sentinel-rule-soft); font-family: var(--sentinel-font-sans); font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--sentinel-ink-muted); }
    .top-bar a { text-decoration: none; color: var(--sentinel-brass-deep); }
    .top-bar a:hover { color: var(--sentinel-ink-black); }
    .hero-grid { display: grid; grid-template-columns: 1fr; gap: 22px; margin-top: 22px; padding-bottom: 24px; border-bottom: 1px solid var(--sentinel-rule-hairline); }
    .hero-media { width: 100%; aspect-ratio: 16 / 9; background: var(--sentinel-paper-warm); border: 1px solid var(--sentinel-rule-soft); overflow: hidden; }
    .hero-media img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .badge-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; font-family: var(--sentinel-font-sans); }
    .pick-pill { background: var(--sentinel-ink-black); color: var(--sentinel-paper-warm); padding: 3px 9px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
    .cat-pill { background: var(--sentinel-paper-sponsor); color: var(--sentinel-brass-deep); padding: 3px 9px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; text-decoration: none; }
    h1 { margin: 0; font-size: clamp(1.8rem, 4.4vw, 2.9rem); font-weight: 800; line-height: 1.08; letter-spacing: -0.02em; color: var(--sentinel-ink-black); }
    .sub-meta { margin-top: 10px; font-family: var(--sentinel-font-sans); font-size: 15px; font-weight: 600; color: var(--sentinel-ink-muted); }
    .take-box { margin: 18px 0 0; padding: 14px 18px; background: var(--sentinel-paper-warm); border: 1px solid var(--sentinel-rule-soft); border-left: 4px solid var(--sentinel-brass); font-size: 1.05rem; line-height: 1.65; color: var(--sentinel-ink-primary); }
    .take-label { display: block; margin-bottom: 4px; font-family: var(--sentinel-font-sans); font-size: 11px; font-weight: 800; letter-spacing: 0.16em; text-transform: uppercase; color: var(--sentinel-brass-deep); }
    .inline-signup-status.is-ok { background: #e7f3eb; border: 1px solid #2e6f40; color: #184a28; }
    .inline-signup-status.is-err { background: #fdf2f2; border: 1px solid #b91c1c; color: #7f1d1d; font-weight: 700; }
    .inline-signup-links { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 12px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; }
    .inline-signup-links a { color: #184a28; }
    #ev-inline-submit:hover { background: var(--sentinel-brass-deep) !important; border-color: var(--sentinel-brass-deep) !important; }
    .desc-copy { margin: 16px 0 0; font-size: 1.04rem; line-height: 1.72; color: var(--sentinel-ink-body); }
    .action-bar { margin-top: 20px; display: flex; flex-wrap: wrap; gap: 10px; }
    .act-btn { display: inline-flex; align-items: center; gap: 6px; padding: 11px 16px; border: 1.5px solid var(--sentinel-ink-black); background: var(--sentinel-ink-black); color: var(--sentinel-paper-warm); text-decoration: none; font-family: var(--sentinel-font-sans); font-size: 11.5px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; cursor: pointer; }
    .act-btn:hover { background: var(--sentinel-brass-deep); border-color: var(--sentinel-brass-deep); color: var(--sentinel-paper-warm); }
    .act-btn.secondary { background: var(--sentinel-paper-warm); color: var(--sentinel-ink-black); border-color: var(--sentinel-rule-medium); }
    .act-btn.secondary:hover { background: var(--sentinel-ink-black); color: var(--sentinel-paper-warm); border-color: var(--sentinel-ink-black); }
    .facts-table { width: 100%; border-collapse: collapse; margin-top: 24px; background: var(--sentinel-paper-bright); border: 1px solid var(--sentinel-rule-soft); font-family: var(--sentinel-font-sans); font-size: 14px; }
    .facts-table th { width: 160px; text-align: left; padding: 11px 14px; background: var(--sentinel-paper-warm); border-bottom: 1px solid var(--sentinel-rule-hairline); font-size: 11.5px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: var(--sentinel-ink-black); vertical-align: top; }
    .facts-table td { padding: 11px 14px; border-bottom: 1px solid var(--sentinel-rule-hairline); color: var(--sentinel-ink-body); }
    .facts-table tr:last-child th, .facts-table tr:last-child td { border-bottom: none; }
    .kicker-rule { display: flex; align-items: center; gap: 14px; margin: 28px 0 16px; font-family: var(--sentinel-font-sans); font-size: 12px; font-weight: 800; letter-spacing: 0.2em; text-transform: uppercase; color: var(--sentinel-brass-deep); }
    .kicker-rule::after { content: ""; flex: 1; height: 1px; background: var(--sentinel-rule-soft); }
    .related-grid { display: grid; grid-template-columns: 1fr; gap: 16px; }
    .rel-card { background: #fffdf8; border: 1px solid var(--sentinel-rule-soft); border-top: 2px solid var(--sentinel-ink-black); display: flex; flex-direction: column; }
    .rel-media { display: block; aspect-ratio: 16 / 9; overflow: hidden; background: var(--sentinel-paper-warm); border-bottom: 1px solid var(--sentinel-rule-hairline); }
    .rel-media img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .rel-body { padding: 14px 16px; }
    .rel-meta { font-family: var(--sentinel-font-sans); font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--sentinel-brass-deep); }
    .rel-title { margin: 6px 0 4px; font-size: 1.08rem; font-weight: 800; line-height: 1.25; }
    .rel-title a { color: var(--sentinel-ink-black); text-decoration: none; }
    .rel-title a:hover { color: var(--sentinel-brass-deep); text-decoration: underline; }
    .rel-venue { font-family: var(--sentinel-font-sans); font-size: 12.5px; color: var(--sentinel-ink-muted); }
    .colophon { margin-top: 32px; padding-top: 18px; border-top: 1px solid var(--sentinel-rule-hairline); text-align: center; font-family: var(--sentinel-font-sans); font-size: 12px; line-height: 1.7; color: var(--sentinel-ink-muted); }
    @media (min-width: 768px) {
      .shell { width: 90%; padding: 26px 0 56px; }
      .sheet { padding: 34px 40px; }
      .related-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    }
    @media (min-width: 1024px) {
      .shell { width: 80%; padding: 34px 0 68px; }
      .sheet { padding: 44px 54px; }
      .hero-grid.has-media { grid-template-columns: minmax(0, 1.05fr) minmax(0, 1.15fr); gap: 34px; align-items: start; }
    }
  </style>
</head>
<body data-page-type="event_detail">
  <a class="skip-link" href="#main-content">Skip to event details</a>

  <nav class="site-nav" aria-label="Site navigation">
    <div class="site-nav-inner">
      <a class="site-nav-brand" href="/"><img class="site-nav-logo" src="/favicon.svg" alt="" width="28" height="28" decoding="async" /><span>The Independence Sentinel</span></a>
      <a class="site-nav-account" href="/preferences" aria-label="Reader Preferences" title="Reader Preferences"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></a>
      <div class="site-nav-links">
        <a href="/events" aria-current="page">Events</a>
        <a href="/submit">Submit Event</a>
        <a class="site-nav-cta" href="/join">Subscribe Free</a>
      </div>
    </div>
  </nav>

  <div class="shell">
    <main id="main-content" class="sheet" data-fp-event="${escAttr(ev.slug)}" data-fp-category="${escAttr(ev.category_slug || 'community')}" data-fp-city="${escAttr(/blue springs/i.test(ev.venue) ? 'blue-springs' : /lee'?s summit/i.test(ev.venue) ? 'lees-summit' : /sugar creek/i.test(ev.venue) ? 'sugar-creek' : /grain valley/i.test(ev.venue) ? 'grain-valley' : /raytown/i.test(ev.venue) ? 'raytown' : /oak grove/i.test(ev.venue) ? 'oak-grove' : 'independence')}" data-fp-age21="${isAgeRestricted ? '1' : '0'}">
      <div class="top-bar">
        <nav aria-label="Breadcrumb">
          <a href="/">Home</a> / <a href="/events">Events</a> / <span aria-current="page">${escHtml(ev.title)}</span>
        </nav>
        <a href="/events">&larr; All Events</a>
      </div>

      <div>
        <article class="hero-grid has-media">
          <div class="hero-media">
            <img src="${escAttr(heroImgSrc)}" data-fallback-cat="${escAttr(ev.category_slug || 'default')}"${ev.image_url ? '' : ' data-fallback-applied="1"'} alt="${escAttr(`${ev.title} at ${ev.venue}`)}" width="1200" height="675" fetchpriority="high" decoding="async" referrerpolicy="no-referrer" />
          </div>
          <div>
            <div class="badge-row">
              ${
                ev.freshness_status === 'canceled'
                  ? '<span style="background:#8f1d1d;color:#fffdf8;padding:3px 9px;font-size:11px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;">Canceled / Postponed</span>'
                  : ev.freshness_status === 'sold_out'
                    ? '<span style="background:#332e28;color:#fffdf8;padding:3px 9px;font-size:11px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;">Sold Out</span>'
                    : ev.freshness_status === 'broken_link' || ev.freshness_status === 'changed'
                      ? '<span style="background:#fef3c7;color:#78350f;border:1px solid #b45309;padding:3px 9px;font-size:11px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;">Details Updated &mdash; Confirm w/ Venue</span>'
                      : ''
              }
              ${isAgeRestricted ? '<span class="badge-21">21+ Only</span>' : ''}
              ${isFree ? '<span class="badge-free">Free</span>' : ''}
              ${ev.featured_in_newsletter ? '<span class="pick-pill">Thursday&rsquo;s Pick</span>' : ''}
              <a class="cat-pill" href="/events?cat=${encodeURIComponent(ev.category_slug)}">${escHtml(categoryLabel)}</a>
            </div>
            ${
              ev.freshness_status && ev.freshness_status !== 'ok'
                ? `<div role="alert" style="margin:0 0 12px;padding:10px 14px;background:${ev.freshness_status === 'canceled' ? '#fdf2f2' : '#fffbeb'};border:1px solid ${ev.freshness_status === 'canceled' ? '#8f1d1d' : '#b45309'};border-left:4px solid ${ev.freshness_status === 'canceled' ? '#8f1d1d' : '#b45309'};font-family:var(--sentinel-font-sans);font-size:13px;line-height:1.5;color:#181512;"><strong>Live Status Notice:</strong> ${escHtml(ev.freshness_notes || 'Recent change detected on the official event page. Please confirm directly with the venue before heading out.')}</div>`
                : ''
            }
            <h1>${escHtml(ev.title)}</h1>
            <div class="sub-meta">${escHtml(ev.date_display || formattedDay)} &middot; ${escHtml(ev.venue)}</div>

            ${
              ev.sentinel_take
                ? `<p class="take-box"><span class="take-label">The Sentinel&rsquo;s Take</span>${escHtml(ev.sentinel_take)}</p>`
                : ''
            }
            ${ev.description ? `<p class="desc-copy">${escHtml(ev.description)}</p>` : ''}

            <div class="action-bar">
              <a class="act-btn" href="${escAttr(ev.verify_url)}" target="_blank" rel="noopener noreferrer" data-track-event="event_source_click" data-fp-outbound="${escAttr(ev.slug)}" data-fp-category="${escAttr(ev.category_slug || 'community')}" data-fp-city="${escAttr(/blue springs/i.test(ev.venue) ? 'blue-springs' : /lee'?s summit/i.test(ev.venue) ? 'lees-summit' : /sugar creek/i.test(ev.venue) ? 'sugar-creek' : /grain valley/i.test(ev.venue) ? 'grain-valley' : /raytown/i.test(ev.venue) ? 'raytown' : /oak grove/i.test(ev.venue) ? 'oak-grove' : 'independence')}" data-fp-age21="${isAgeRestricted ? '1' : '0'}">Official Details &rarr;</a>
              <button type="button" class="act-btn secondary" data-share-btn data-share-url="${escAttr(canonicalUrl)}" data-share-title="${escAttr(ev.title)}" data-share-text="${escAttr(shareText)}">Share Event</button>
              <a class="act-btn secondary" href="${escAttr(buildGoogleCalendarUrl(ev))}" target="_blank" rel="noopener noreferrer" data-track-event="event_calendar_google">+ Google Calendar</a>
              <a class="act-btn secondary" href="${escAttr(buildIcsDownloadUrl(ev))}" download="${escAttr(ev.slug)}.ics" data-track-event="event_calendar_add">+ Apple / Outlook (.ics)</a>
              <a class="act-btn secondary" href="${escAttr(mapsUrl)}" target="_blank" rel="noopener noreferrer" data-track-event="event_directions_click">Directions</a>
            </div>
          </div>
        </article>

        <table class="facts-table" aria-label="Event summary">
          <tbody>
            <tr><th scope="row">Date &amp; Time</th><td>${escHtml(formattedDay)} &middot; ${escHtml(ev.date_display)}</td></tr>
            <tr><th scope="row">Location</th><td>${escHtml(ev.venue)} (<a href="${escAttr(mapsUrl)}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a>)</td></tr>
            <tr><th scope="row">Admission</th><td>${escHtml(ev.price || 'Confirm with venue')}${isAgeRestricted ? ' &middot; <strong>21+ only</strong>' : ''}</td></tr>
            <tr><th scope="row">Category</th><td><a href="/events?cat=${encodeURIComponent(ev.category_slug)}">${escHtml(categoryLabel)}</a></td></tr>
            <tr><th scope="row">Source</th><td><a href="${escAttr(ev.verify_url)}" target="_blank" rel="noopener noreferrer">${escHtml(ev.source_name || ev.verify_url)}</a> &mdash; times change, so confirm with the venue before you drive.</td></tr>
            ${renderLastVerifiedRow(ev)}
          </tbody>
        </table>

        <section id="event-subscribe" class="inline-signup" aria-labelledby="inline-signup-heading" style="margin-top:24px;padding:20px 18px;background:var(--sentinel-paper-warm);border:1px solid var(--sentinel-rule-medium);border-top:3px solid var(--sentinel-ink-black);">
          <div style="font-family:var(--sentinel-font-sans);font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:var(--sentinel-brass-deep);margin-bottom:6px;">
            Free Thursday Short List &middot; Independence &amp; Eastern Jackson County
          </div>
          <h2 id="inline-signup-heading" style="margin:0 0 6px;font-family:var(--sentinel-font-serif);font-size:clamp(1.25rem,2.6vw,1.55rem);font-weight:800;line-height:1.2;color:var(--sentinel-ink-black);">
            Want more ${isFree ? 'free ' : ''}${escHtml(categoryLabel.toLowerCase())} picks like this?
          </h2>
          <p style="margin:0 0 14px;font-family:var(--sentinel-font-sans);font-size:13.5px;line-height:1.55;color:var(--sentinel-ink-muted);">
            One free email every Thursday morning with verified local happenings across Independence &amp; Eastern Jackson County. Zero spam, unsubscribe in one click.
          </p>
          <form id="event-inline-subscribe-form" method="POST" action="/api/subscribe" novalidate>
            <input type="hidden" name="source" value="event_page" />
            <div style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;" aria-hidden="true">
              <label for="ev-inline-hp">Website</label>
              <input id="ev-inline-hp" name="website" type="text" tabindex="-1" autocomplete="off" />
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:stretch;">
              <div class="fl-field" style="flex:1 1 240px;min-width:0;margin:0;">
                <input id="ev-inline-email" name="email" type="email" autocomplete="email" placeholder=" " required style="width:100%;background:#fffdf8;" />
                <label for="ev-inline-email">Your Email Address *</label>
              </div>
              <button id="ev-inline-submit" type="submit" style="flex:0 1 auto;background:var(--sentinel-ink-black);color:var(--sentinel-paper-warm);border:1.5px solid var(--sentinel-ink-black);padding:13px 20px;font-family:var(--sentinel-font-sans);font-size:12px;font-weight:800;letter-spacing:0.13em;text-transform:uppercase;cursor:pointer;white-space:nowrap;">
                Send Me Thursday&rsquo;s List &rarr;
              </button>
            </div>
            <div style="margin-top:10px;">
              <div class="cf-turnstile" data-sitekey="0x4AAAAAAGwFuTvAfT4973fV" data-theme="light" data-size="flexible"></div>
            </div>
          </form>
          <div id="ev-inline-status" class="inline-signup-status" role="status" aria-live="polite" hidden style="margin-top:12px;padding:12px 14px;font-family:var(--sentinel-font-sans);font-size:13.5px;line-height:1.55;"></div>
        </section>
      </div>

      ${relatedHtml}

      <aside class="subscribe-callout" aria-label="Subscribe to Thursday's edition">
        <div>
          <div class="subscribe-callout-kicker">To : Every : New : Subscriber</div>
          <h3>$1.20 a year in 1891. Free every Thursday today.</h3>
          <p>One free email every Thursday morning covering Independence &amp; Eastern Jackson County. Unsubscribe with one click.</p>
        </div>
        <a class="subscribe-callout-btn" href="#event-subscribe" data-track-event="subscribe_cta_click">Subscribe Free &rarr;</a>
      </aside>

      <footer class="colophon">
        <nav aria-label="Footer navigation" style="display:flex;flex-wrap:wrap;justify-content:center;gap:6px 16px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;">
          <a href="/">Home</a>
          <a href="/events">Events Calendar</a>
          <a href="/join">Subscribe Free</a>
          <a href="/submit">Submit an Event</a>
          <a href="/preferences">Event Preferences</a>
          <a href="/advertise">Sponsor</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
          <a href="/sms-terms">SMS Terms</a>
        </nav>
      </footer>
    </main>
  </div>

  <script src="/img-fallback.js" defer></script>
  <script src="/share.js" defer></script>
  <script src="/event-subscribe.js?v=20261220a" defer></script>
  <script src="/subscribe-prompt.js?v=20261220a" defer></script>
  <script src="/sentinel-track.js?v=20261215a" defer></script>
  <script src="/pwa.js" defer></script>
</body>
</html>`
}

function renderAgeGatePage(ev) {
  const canonicalUrl = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>21+ Age Verification — ${escHtml(ev.title)} | The Independence Sentinel</title>
  <meta name="description" content="Age verification required (21+) before viewing this alcohol-related event listing on The Independence Sentinel." />
  <link rel="canonical" href="${escAttr(canonicalUrl)}" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { margin: 0; padding: 0; min-height: 100%; background: #181512; color: #1f1c18; font-family: var(--sentinel-font-sans, sans-serif); }
    .age-gate-backdrop { position: fixed; inset: 0; z-index: 9999; background: #181512; display: flex; align-items: center; justify-content: center; padding: 20px; overflow-y: auto; }
    .age-gate-dialog { width: 100%; max-width: 440px; background: #fbf7ef; border: 2px solid #181512; border-top: 6px solid #4a151b; box-shadow: 0 28px 70px rgba(0, 0, 0, 0.45); padding: 30px 26px 24px; text-align: center; }
    .age-gate-brand { font-family: var(--sentinel-font-serif, Georgia, serif); font-size: 0.92rem; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #5c554b; margin-bottom: 10px; }
    .age-gate-kicker { font-size: 11px; font-weight: 800; letter-spacing: 0.2em; text-transform: uppercase; color: #6b1d26; }
    .age-gate-dialog h1 { margin: 10px 0 10px; font-family: var(--sentinel-font-serif, Georgia, serif); font-size: 1.7rem; font-weight: 800; color: #181512; line-height: 1.18; }
    .age-gate-dialog p { margin: 0 0 22px; font-size: 14px; line-height: 1.6; color: #38332c; }
    .age-gate-actions { display: grid; grid-template-columns: 1fr; gap: 10px; }
    .age-gate-primary { width: 100%; border: 1.5px solid #181512; background: #181512; color: #f4ede0; padding: 13px 18px; font-size: 12px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; cursor: pointer; }
    .age-gate-primary:hover { background: #785a24; border-color: #785a24; }
    .age-gate-secondary { display: block; width: 100%; border: 1px solid #b9ad99; background: #f4ede0; color: #1f1c18; padding: 12px 16px; font-size: 12px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; text-decoration: none; cursor: pointer; text-align: center; }
    .age-gate-secondary:hover { background: #ece3d1; color: #181512; }
    .age-gate-legal { margin: 16px 0 0; font-size: 11.5px; color: #5c554b; }
    @media (min-width: 440px) { .age-gate-actions { grid-template-columns: 1fr 1fr; } }
  </style>
</head>
<body class="age-gate-open" data-page-type="event_age_gate">
  <main id="age-gate-modal" class="age-gate-backdrop" data-gate-mode="page" role="dialog" aria-modal="true" aria-labelledby="age-gate-heading" aria-describedby="age-gate-desc">
    <div class="age-gate-dialog">
      <div class="age-gate-brand">The Independence Sentinel</div>
      <div class="age-gate-kicker">Age Verification &middot; 21+</div>
      <h1 id="age-gate-heading">Are you 21 or older?</h1>
      <p id="age-gate-desc">
        This event involves alcohol or a 21+ venue. Please confirm you are of legal drinking age in Missouri before viewing the details.
      </p>
      <div class="age-gate-actions">
        <button id="age-gate-confirm" type="button" class="age-gate-primary">Yes, I am 21+</button>
        <a id="age-gate-cancel" class="age-gate-secondary" href="/events">No, I am under 21</a>
      </div>
      <p class="age-gate-legal">Please enjoy responsibly. Valid government ID required at the venue.</p>
    </div>
  </main>
  <script src="/age-gate.js?v=20261215c" defer></script>
</body>
</html>`
}

function renderNotFound() {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex" />
  <title>Event Not Found — The Independence Sentinel</title>
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <script src="/clarity.js" defer></script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; background: var(--sentinel-paper-canvas); color: var(--sentinel-ink-primary); font-family: var(--sentinel-font-serif); line-height: 1.65; }
    .sheet { max-width: 600px; margin: 48px auto; background: var(--sentinel-paper-email); border: 1px solid var(--sentinel-rule-soft); border-top: 3px solid var(--sentinel-ink-black); padding: 36px 28px; text-align: center; }
    h1 { margin: 8px 0 12px; color: var(--sentinel-ink-black); }
    a { color: var(--sentinel-brass-deep); font-family: var(--sentinel-font-sans); font-weight: 700; }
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
  <main class="sheet">
    <h1>That event is not on this edition&rsquo;s calendar.</h1>
    <p>It may have passed or been updated. Browse all upcoming Independence, Missouri events below.</p>
    <p><a href="/events">Browse Events Calendar &rarr;</a> &nbsp;&middot;&nbsp; <a href="/">Front Page</a></p>
  </main>
</body>
</html>`
  return new Response(html, {
    status: 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

function formatDayHeading(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate || '')) return 'Upcoming'
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)))
}

function buildIcsDataUrl(ev, canonicalUrl) {
  const cleanDate = String(ev.start_date || '').replace(/-/g, '')
  if (!/^\d{8}$/.test(cleanDate)) return null
  const nextDayDate = new Date(Date.parse(`${ev.start_date}T12:00:00Z`) + 86400000)
  const dtEnd = nextDayDate.toISOString().slice(0, 10).replace(/-/g, '')
  const escIcs = (s) =>
    String(s || '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Independence Sentinel//Weekend Guide//EN',
    'BEGIN:VEVENT',
    `UID:${escIcs(ev.id || ev.slug)}@independencesentinel.com`,
    `DTSTART;VALUE=DATE:${cleanDate}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${escIcs(ev.title)}`,
    `LOCATION:${escIcs(`${ev.venue}, Independence, MO`)}`,
    `DESCRIPTION:${escIcs(
      [
        ev.date_display ? `Time: ${ev.date_display}` : '',
        ev.price ? `Admission: ${ev.price}` : '',
        ev.sentinel_take || ev.description || '',
        `Event page: ${canonicalUrl}`,
      ]
        .filter(Boolean)
        .join('\n')
    )}`,
    `URL:${canonicalUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(lines.join('\r\n'))
}

function getChicagoOffsetForIsoDate(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return '-06:00'
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10))
  try {
    const sampleUtc = new Date(Date.UTC(y, m - 1, d, 18, 0, 0))
    const chicagoHour = parseInt(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        hour: 'numeric',
        hour12: false,
      }).format(sampleUtc),
      10
    )
    const diff = 18 - (chicagoHour === 24 ? 0 : chicagoHour) // 6 in CST, 5 in CDT
    return diff === 5 ? '-05:00' : '-06:00'
  } catch {
    return '-06:00'
  }
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function buildSchemaDates(startDate, dateDisplay) {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ''))
    ? String(startDate)
    : new Date().toISOString().slice(0, 10)
  const tzOffset = getChicagoOffsetForIsoDate(cleanDate)
  const raw = String(dateDisplay || '')

  // Extract up to two clock times (e.g. "10:00am - 10:30am" or "6 p.m.")
  const timeMatches = []
  const re = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/gi
  let m
  while ((m = re.exec(raw)) !== null && timeMatches.length < 2) {
    let hour = parseInt(m[1], 10)
    const minute = m[2] ? parseInt(m[2], 10) : 0
    const isPm = m[3].toLowerCase().startsWith('p')
    if (isPm && hour < 12) hour += 12
    if (!isPm && hour === 12) hour = 0
    timeMatches.push({ hour, minute })
  }

  // Google best practice: all-day or unknown clock time -> date-only YYYY-MM-DD for both startDate & endDate
  if (timeMatches.length === 0) {
    return { startDate: cleanDate, endDate: cleanDate }
  }

  const start = timeMatches[0]
  const startIso = `${cleanDate}T${pad2(start.hour)}:${pad2(start.minute)}:00${tzOffset}`

  let endDateStr = cleanDate
  let endHour = start.hour + 2
  let endMinute = start.minute
  if (timeMatches.length >= 2) {
    const end = timeMatches[1]
    const startMins = start.hour * 60 + start.minute
    const endMins = end.hour * 60 + end.minute
    if (endMins > startMins) {
      endHour = end.hour
      endMinute = end.minute
    } else if (endMins < startMins) {
      // Event crosses midnight into the next day
      const [y, mo, da] = cleanDate.split('-').map((n) => parseInt(n, 10))
      const next = new Date(Date.UTC(y, mo - 1, da + 1))
      endDateStr = `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`
      endHour = end.hour
      endMinute = end.minute
    }
  } else if (endHour >= 24) {
    const [y, mo, da] = cleanDate.split('-').map((n) => parseInt(n, 10))
    const next = new Date(Date.UTC(y, mo - 1, da + 1))
    endDateStr = `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`
    endHour -= 24
  }

  return {
    startDate: startIso,
    endDate: `${endDateStr}T${pad2(endHour)}:${pad2(endMinute)}:00${tzOffset}`,
  }
}

function toSchemaValidFrom(rawTs, fallbackStartDate) {
  const parsed = parseUtcTimestamp(rawTs)
  if (parsed) return parsed.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(fallbackStartDate || ''))
    ? String(fallbackStartDate)
    : new Date().toISOString().slice(0, 10)
  return `${cleanDate}T00:00:00${getChicagoOffsetForIsoDate(cleanDate)}`
}

function parseUtcTimestamp(raw) {
  if (!raw) return null
  const s = String(raw).trim()
  if (!s) return null
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') + 'Z' : s
  const d = new Date(normalized)
  return Number.isNaN(d.getTime()) ? null : d
}

function renderLastVerifiedRow(ev) {
  const dFresh = parseUtcTimestamp(ev && ev.last_freshness_check_at)
  const dInit = parseUtcTimestamp(ev && ev.verified_at)
  const latest =
    dFresh && dInit ? (dFresh.getTime() >= dInit.getTime() ? dFresh : dInit) : dFresh || dInit
  if (!latest) return ''
  let formatted = latest.toISOString()
  try {
    formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(latest)
  } catch {}
  return `<tr><th scope="row">Last Verified</th><td><time datetime="${escAttr(latest.toISOString())}">${escHtml(formatted)}</time> &middot; Checked against official source</td></tr>`
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escAttr(s) {
  return escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
