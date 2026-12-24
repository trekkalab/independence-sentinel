/**
 * Server-Side Homepage Live Renderer for The Independence Sentinel
 *
 * Queries D1 on the edge (via functions/_middleware.js) and builds HTML
 * fragments for the front page so Googlebot and human readers ALWAYS see
 * live upcoming/ongoing events — zero stale past events, zero JS flash, CLS = 0.
 */

import {
  formatChicagoDisplayDate,
  formatChicagoShortDate,
  getChicagoTodayIso,
  prepareHomepageEvents,
  resolveEventEndDate,
} from './upcoming-events.js'

const CATEGORY_LABELS = {
  'arts-culture': 'Arts',
  'food-markets': 'Dining & Markets',
  family: 'Family',
  outdoors: 'Outdoors',
  community: 'Civic',
  music: 'Music',
  history: 'Historic',
  schools: 'Schools',
}

const CATEGORY_LONG_LABELS = {
  'arts-culture': 'Arts & Live Performances',
  'food-markets': 'Dining, Coffee & Markets',
  family: 'Family & Kids',
  outdoors: 'Parks & Outdoors',
  community: 'Civic & Community',
  music: 'Live Music & Evenings',
  history: 'Historic Sites & Tours',
  schools: 'High School Events',
}

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatIsoReadable(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return 'Upcoming'
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(dt)
}

function formatIsoShort(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return 'Upcoming'
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(dt)
}

function getCardImage(ev) {
  const cat = ev.category_slug || 'default'
  const fallback = `/images/fallbacks/${encodeURIComponent(cat)}.svg`
  const img = String(ev.image_url || '').trim()
  return img || fallback
}

function isFreePrice(price) {
  return /^free\b/i.test(String(price || '').trim())
}

function cleanSnippet(text, maxLen = 190) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}\u2026`
}

function renderEventCard(ev, { isLead = false, idx = 1, todayIso = '' } = {}) {
  const slug = String(ev.slug || '')
  const detailPath = `/events/${encodeURIComponent(slug)}`
  const fullUrl = `https://independencesentinel.com${detailPath}`
  const title = String(ev.title || 'Local Event')
  const venue = String(ev.venue || 'Independence, MO')
  const dateDisplay = String(ev.date_display || '').trim() || formatIsoShort(ev.start_date)
  const catSlug = String(ev.category_slug || 'community')
  const catLabel = CATEGORY_LABELS[catSlug] || 'Community'
  const free = isFreePrice(ev.price)
  const soldOut = String(ev.freshness_status || '').toLowerCase() === 'sold_out'
  const priceText = String(ev.price || '').trim() || 'Confirm with venue'
  const take = cleanSnippet(ev.sentinel_take || '', isLead ? 240 : 185)
  const desc = !take ? cleanSnippet(ev.description || '', isLead ? 220 : 165) : ''
  const shareText = `${title} — ${dateDisplay} at ${venue}`
  const imgSrc = getCardImage(ev)
  const imgAlt = `${title} at ${venue}`
  const dates = resolveEventEndDate(ev)
  const isOngoing = dates.startIso && dates.startIso < todayIso && dates.endIso >= todayIso

  const tagsHtml = [
    isLead ? '<span class="lead-badge">Featured Pick</span>' : '',
    isOngoing ? '<span class="card-price">Ongoing</span>' : '',
    soldOut ? '<span class="card-price">Sold Out</span>' : '',
    free ? '<span class="badge-free">Free</span>' : '',
    `<span class="card-cat">${esc(catLabel)}</span>`,
  ]
    .filter(Boolean)
    .join('')

  const mediaHtml = `
    <a class="card-media" href="${esc(detailPath)}" data-track-event="event_card_click">
      <img
        src="${esc(imgSrc)}"
        alt="${esc(imgAlt)}"
        width="800"
        height="450"
        ${isLead ? 'fetchpriority="high"' : 'loading="lazy"'}
        decoding="async"
        referrerpolicy="no-referrer"
        data-fallback-cat="${esc(catSlug)}"
      />
    </a>`

  const takeHtml = take
    ? `<p class="card-take"><span class="card-take-label">The Sentinel&rsquo;s Take</span>${esc(take)}</p>`
    : desc
      ? `<p class="card-take">${esc(desc)}</p>`
      : ''

  const innerHtml = `
    <div class="card-strip">
      <span class="card-time">${esc(dateDisplay)}</span>
      <span class="card-tags">${tagsHtml}</span>
    </div>
    <div class="card-body">
      <h3 class="card-title"><a href="${esc(detailPath)}" data-track-event="event_card_click">${esc(title)}</a></h3>
      <div class="card-venue">${esc(venue)}</div>
      ${takeHtml}
    </div>
    <div class="card-foot">
      <span>${esc(priceText)}</span>
      <span class="card-foot-actions">
        <button type="button" class="card-share-btn" data-share-btn data-share-url="${esc(fullUrl)}" data-share-title="${esc(title)}" data-share-text="${esc(shareText)}">Share</button>
        <a href="${esc(detailPath)}" data-track-event="event_card_click">Details &rarr;</a>
      </span>
    </div>`

  if (isLead) {
    return `<article id="pick-${idx}" class="event-card lead-pick">${mediaHtml}<div class="lead-content">${innerHtml}</div></article>`
  }
  return `<article id="pick-${idx}" class="event-card">${mediaHtml}${innerHtml}</article>`
}

function renderScheduleRows(events) {
  if (!events.length) {
    return '<tr><td colspan="4">New verified events are being added hourly. <a href="/events">Browse the full calendar &rarr;</a></td></tr>'
  }
  return events
    .slice(0, 12)
    .map((ev) => {
      const detailPath = `/events/${encodeURIComponent(ev.slug || '')}`
      const when = String(ev.date_display || '').trim() || formatIsoShort(ev.start_date)
      const catLong = CATEGORY_LONG_LABELS[ev.category_slug] || 'Community'
      return `<tr><td>${esc(when)}</td><td><a href="${esc(detailPath)}" data-track-event="event_card_click">${esc(ev.title || 'Local Event')}</a></td><td>${esc(ev.venue || 'Independence, MO')}</td><td>${esc(catLong)}</td></tr>`
    })
    .join('')
}

/**
 * Queries D1 and computes all dynamic homepage slots for the current day.
 */
export async function loadHomepageLiveData(env, now = new Date()) {
  const todayIso = getChicagoTodayIso(now)
  const displayDate = formatChicagoDisplayDate(now)
  const shortDate = formatChicagoShortDate(now)

  let rawEvents = []
  let latestIssue = null

  if (env && env.DB) {
    try {
      const [evRes, issRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, slug, title, start_date, date_display, venue, price,
                  category_slug, verify_url, image_url, description, sentinel_take,
                  source_name, featured_in_newsletter, age_restricted, freshness_status
             FROM events
            WHERE status = 'approved' AND publish_to_site = 1
            ORDER BY start_date ASC, featured_in_newsletter DESC, title ASC
            LIMIT 160`
        ).all(),
        env.DB.prepare(
          `SELECT slug, issue_number, vol_label, issue_date, subject, preview_text
             FROM published_issues
            ORDER BY issue_number DESC, sent_at DESC
            LIMIT 1`
        )
          .first()
          .catch(() => null),
      ])
      rawEvents = (evRes && evRes.results) || []
      latestIssue = issRes || null
    } catch (err) {
      console.error('Homepage live D1 load error:', err)
    }
  }

  const upcoming = prepareHomepageEvents(rawEvents, todayIso)
  const leadEvent = upcoming[0] || null
  const nextUpEvents = upcoming.slice(1, 5)
  const remainingEvents = upcoming.slice(5, 17)
  const carouselEvents = remainingEvents.length >= 3 ? remainingEvents : upcoming.slice(0, 12)

  // Dynamic kickers
  let leadKicker = 'Featured Upcoming Pick'
  if (leadEvent) {
    const ld = resolveEventEndDate(leadEvent)
    if (ld.startIso && ld.startIso < todayIso && ld.endIso >= todayIso) {
      leadKicker = `Featured Pick \u00b7 Happening Now Through ${formatIsoShort(ld.endIso)}`
    } else if (ld.startIso) {
      leadKicker = `Featured Upcoming Pick \u00b7 ${formatIsoReadable(ld.startIso)}`
    }
  }

  const nextUpKicker =
    nextUpEvents.length > 0
      ? `Coming Up Next in Independence & Eastern Jackson County (${nextUpEvents.length})`
      : 'Coming Up Next'

  const carouselKicker =
    carouselEvents.length > 0
      ? `More Upcoming Events (${carouselEvents.length})`
      : 'More Upcoming Events'

  // Jump strip pills
  const jumpStripHtml = [
    leadEvent ? '<a class="jump-pill" href="#friday-picks">Featured Pick</a>' : '',
    nextUpEvents.length ? `<a class="jump-pill" href="#saturday-picks">Coming Up (${nextUpEvents.length})</a>` : '',
    carouselEvents.length ? `<a class="jump-pill" href="#weekend-picks">More Upcoming (${carouselEvents.length})</a>` : '',
    '<a class="jump-pill" href="#weekend-schedule">Schedule Table</a>',
    '<a class="jump-pill is-accent" href="/events">Full Calendar &rarr;</a>',
  ]
    .filter(Boolean)
    .join('')

  // Latest edition banner + evergreen live desk note
  const issueNum = (latestIssue && latestIssue.issue_number) || 1
  const issueSlug = (latestIssue && latestIssue.slug) || 'issue-001'
  const issueVol = (latestIssue && latestIssue.vol_label) || `Vol. I \u00b7 No. ${issueNum}`
  const issueDate = (latestIssue && latestIssue.issue_date) || 'Thursday, December 17, 2026'
  const issueSubject =
    (latestIssue && latestIssue.subject) || 'Eight reasons to put on real pants this weekend'
  const issuePreview =
    (latestIssue && latestIssue.preview_text) ||
    'Verified local picks from Independence and Eastern Jackson County, delivered every Thursday morning.'

  const issueLeadGridHtml = `
    <div class="issue-banner">
      <div class="issue-meta">Latest Thursday Edition &middot; ${esc(issueVol)} &middot; ${esc(issueDate)}</div>
      <h2 id="issue-heading" class="issue-subject">${esc(issueSubject)}</h2>
      <p class="issue-preview">${esc(issuePreview)}</p>
      <p style="margin:14px 0 0;font-family:var(--sentinel-font-sans);font-size:13px;font-weight:700;display:flex;flex-wrap:wrap;gap:14px;">
        <a href="/issues/${encodeURIComponent(issueSlug)}" style="color:var(--sentinel-paper-warm);text-decoration:underline;">Read Issue ${esc(issueNum)} Archive &rarr;</a>
        <a href="/issues" style="color:var(--sentinel-brass-light, #e6c67d);text-decoration:underline;">All Past Editions &rarr;</a>
      </p>
    </div>
    <div class="editor-note">
      <p>Fellow Citizens,</p>
      <p>
        Every listing below is <strong>upcoming or happening right now</strong> in Independence and Eastern Jackson County. Past events roll off automatically as soon as their date passes, and new verified events flow in every hour.
      </p>
      <p>
        Currently tracking <strong>${upcoming.length} upcoming verified ${upcoming.length === 1 ? 'event' : 'events'}</strong> ahead of Thursday&rsquo;s next email dispatch.
      </p>
      <p class="sig">&mdash; The Sentinel</p>
    </div>`

  const leadSectionHtml = leadEvent
    ? `<div class="kicker-rule">${esc(leadKicker)}</div><div class="cards-grid">${renderEventCard(leadEvent, { isLead: true, idx: 1, todayIso })}</div>`
    : `<div class="kicker-rule">Upcoming Events</div><p style="font-size:15px;color:var(--sentinel-ink-muted);">Fresh verified events for Independence and Eastern Jackson County are being loaded. <a href="/events">Open the full calendar &rarr;</a></p>`

  const nextUpSectionHtml = nextUpEvents.length
    ? `<div class="kicker-rule">${esc(nextUpKicker)}</div><div class="cards-grid cols-2">${nextUpEvents
        .map((ev, i) => renderEventCard(ev, { isLead: false, idx: i + 2, todayIso }))
        .join('')}</div>`
    : ''

  const carouselCardsHtml = carouselEvents
    .map((ev, i) => renderEventCard(ev, { isLead: false, idx: i + 6, todayIso }))
    .join('')

  const scheduleRowsHtml = renderScheduleRows(upcoming)

  return {
    todayIso,
    displayDate,
    shortDate,
    upcomingCount: upcoming.length,
    jumpStripHtml,
    issueKickerText: `Upcoming Events \u00b7 Live as of ${shortDate}`,
    issueLeadGridHtml,
    leadSectionHtml,
    nextUpSectionHtml,
    carouselKicker,
    carouselCardsHtml,
    carouselCount: carouselEvents.length,
    scheduleKicker: 'Upcoming Schedule at a Glance',
    scheduleRowsHtml,
  }
}
