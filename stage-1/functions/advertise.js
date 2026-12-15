/**
 * Cloudflare Pages Function: GET /advertise
 *
 * Self-serve Stripe-powered Issue Sponsorships ("Presented By") & Featured Event bookings.
 * Controlled by D1 `site_settings.publish_advertise` switch in /editor.
 * Follows Trekka Summit Step 136 floating-label form standard + 1891 Sentinel branding.
 */

import { getSiteSettings, isSettingEnabled } from './lib/site-settings.js'
import { isAdminRequestAuthorized } from './lib/admin-auth.js'
import { getUpcomingThursdays } from './lib/newsletter-builder.js'

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function fmtUsd(cents) {
  const dollars = Number(cents || 0) / 100
  return dollars % 1 === 0 ? `$${dollars.toFixed(0)}` : `$${dollars.toFixed(2)}`
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url)
  const settings = await getSiteSettings(env)
  const isPublished = isSettingEnabled(settings, 'publish_advertise')
  const isEditor = !isPublished && (await isAdminRequestAuthorized(request, env))

  if (!isPublished && !isEditor) {
    return new Response(
      `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><title>Sponsor &amp; Advertise — The Independence Sentinel</title><meta name="robots" content="noindex, nofollow" /><link rel="stylesheet" href="/tokens.css?v=20261215h" /><link rel="stylesheet" href="/site.css?v=20261215h" /></head><body style="margin:0;background:var(--sentinel-paper-canvas);font-family:var(--sentinel-font-serif);padding:40px 16px;text-align:center;"><main style="max-width:620px;margin:0 auto;background:var(--sentinel-paper-email);border:1px solid var(--sentinel-rule-soft);border-top:3px solid #181512;padding:30px 24px;"><h1>Sponsorship Bookings Paused</h1><p>Self-serve sponsorship bookings are temporarily paused. Check back soon or browse our <a href="/events">Independence Events Calendar</a>.</p></main></body></html>`,
      {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Robots-Tag': 'noindex, nofollow',
          'Cache-Control': 'no-store',
        },
      }
    )
  }

  const issuePriceCents = Math.max(500, parseInt(settings.issue_sponsor_price_cents, 10) || 15000)
  const featuredPriceCents = Math.max(500, parseInt(settings.featured_event_price_cents, 10) || 3500)
  const stripeConfigured = Boolean(env.STRIPE_SECRET_KEY && String(env.STRIPE_SECRET_KEY).trim())
  const upcoming = getUpcomingThursdays(10)

  const bookedDates = new Set()
  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT issue_date FROM issue_sponsorships
          WHERE slot_type = 'main_presented_by' AND status IN ('paid', 'comped')`
      ).all()
      for (const r of res.results || []) {
        if (r && r.issue_date) bookedDates.add(String(r.issue_date))
      }
    } catch (err) {
      console.error('GET /advertise bookedDates error:', err)
    }
  }

  const checkoutState = url.searchParams.get('checkout') || ''
  const checkoutType = url.searchParams.get('type') || ''

  const slotOptionsHtml = upcoming
    .map((t) => {
      const taken = bookedDates.has(t.iso)
      return `<option value="${esc(t.iso)}"${taken ? ' disabled' : ''}>${esc(t.label)}${
        taken ? ' — BOOKED' : ' — Available'
      }</option>`
    })
    .join('')

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sponsor The Independence Sentinel — Issue Sponsorships &amp; Featured Events</title>
  <meta name="description" content="Reach Independence and Eastern Jackson County readers every Thursday morning. Book an exclusive issue sponsorship or self-serve featured event listing." />
  <link rel="canonical" href="https://independencesentinel.com/advertise" />
  ${!isPublished ? '<meta name="robots" content="noindex, nofollow" />' : ''}
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="preload" href="/fonts/newsreader-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/fonts/newsreader-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/fonts/inter-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <link rel="stylesheet" href="/forms.css?v=20261215c" />
  <script src="/clarity.js" defer></script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body { margin:0; background:var(--sentinel-paper-canvas); background-image:radial-gradient(rgba(28,26,23,0.035) 1px,transparent 0); background-size:20px 20px; color:var(--sentinel-ink-primary); font-family:var(--sentinel-font-serif); line-height:1.65; }
    a { color:var(--sentinel-brass-deep); text-decoration:underline; text-underline-offset:3px; }
    .preview-banner { background:#7c2d12; color:#fffdf8; text-align:center; padding:10px 16px; font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; }
    .preview-banner a { color:#fde68a; }
    .shell { width:100%; margin:0 auto; padding:14px 10px 56px; }
    .sheet { background:var(--sentinel-paper-email); border:1px solid var(--sentinel-rule-soft); box-shadow:0 18px 48px rgba(24,21,18,0.09); padding:24px 18px; }
    .header { padding-bottom:18px; border-bottom:3px double var(--sentinel-ink-black); }
    .kicker { font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:800; letter-spacing:0.2em; text-transform:uppercase; color:var(--sentinel-brass-deep); }
    h1 { margin:8px 0 10px; font-size:clamp(1.75rem,4.2vw,2.65rem); font-weight:800; line-height:1.1; color:var(--sentinel-ink-black); }
    .lead { margin:0; max-width:68ch; color:var(--sentinel-ink-body); font-size:1.02rem; }
    .rate-grid { display:grid; grid-template-columns:1fr; gap:16px; margin:22px 0; }
    .rate-card { background:var(--sentinel-paper-bright); border:1px solid var(--sentinel-rule-medium); border-top:3px solid var(--sentinel-ink-black); padding:20px; }
    .rate-card.is-brass { border-top-color:var(--sentinel-brass); background:var(--sentinel-paper-sponsor); }
    .rate-price { font-family:var(--sentinel-font-serif); font-size:2rem; font-weight:800; color:var(--sentinel-ink-black); margin:6px 0; }
    .rate-price span { font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.12em; color:var(--sentinel-ink-muted); }
    .rate-list { margin:10px 0 0; padding-left:18px; font-size:0.95rem; color:var(--sentinel-ink-body); }
    .rate-list li { margin-bottom:5px; }
    .adv-tabs { display:flex; flex-wrap:wrap; gap:10px; margin:24px 0 18px; border-bottom:2px solid var(--sentinel-rule-soft); padding-bottom:12px; }
    .adv-tab { background:var(--sentinel-paper-warm); border:1.5px solid var(--sentinel-rule-medium); padding:10px 16px; font-family:var(--sentinel-font-sans); font-size:12px; font-weight:800; letter-spacing:0.12em; text-transform:uppercase; color:var(--sentinel-ink-primary); cursor:pointer; }
    .adv-tab.is-active { background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); border-color:var(--sentinel-ink-black); }
    .adv-panel { background:var(--sentinel-paper-bright); border:1px solid var(--sentinel-rule-soft); padding:22px 20px; }
    .adv-grid { display:grid; grid-template-columns:1fr; gap:16px; }
    .adv-status { margin:16px 0; padding:12px 16px; font-family:var(--sentinel-font-sans); font-size:13.5px; font-weight:700; border:1.5px solid; }
    .adv-status.is-ok { background:#e7f3eb; border-color:#2e6f40; color:#184a28; }
    .adv-status.is-error { background:#fdf2f2; border-color:#b91c1c; color:#7f1d1d; }
    .firewall-note { margin-top:24px; padding:16px 18px; background:var(--sentinel-paper-warm); border:1px solid var(--sentinel-rule-soft); border-left:4px solid var(--sentinel-brass); font-family:var(--sentinel-font-sans); font-size:13px; color:var(--sentinel-ink-muted); line-height:1.6; }
    .check-row { display:flex; align-items:flex-start; gap:10px; padding:12px 14px; background:var(--sentinel-paper-warm); border:1px solid var(--sentinel-rule-soft); font-family:var(--sentinel-font-sans); font-size:13px; color:var(--sentinel-ink-body); cursor:pointer; }
    .check-row input { width:16px; height:16px; margin-top:2px; accent-color:#181512; }
    .hp-field { position:absolute; left:-9999px; width:1px; height:1px; opacity:0; }
    .btn-pay { width:100%; background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); border:none; padding:14px 20px; font-family:var(--sentinel-font-sans); font-size:13px; font-weight:800; letter-spacing:0.14em; text-transform:uppercase; cursor:pointer; margin-top:12px; }
    .btn-pay:hover { background:var(--sentinel-brass-deep); }
    .btn-pay:disabled { opacity:0.6; cursor:not-allowed; }
    @media (min-width: 768px) {
      .shell { width:90%; padding:24px 0 56px; }
      .sheet { padding:34px 36px; }
      .rate-grid, .adv-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); }
      .span-2 { grid-column:span 2; }
    }
    @media (min-width: 1024px) {
      .shell { width:80%; }
      .sheet { padding:42px 48px; }
    }
  </style>
</head>
<body data-page-type="advertise">
  ${
    !isPublished
      ? `<div class="preview-banner">EDITOR PREVIEW ONLY — /advertise is currently switched OFF. Flip it live in <a href="/editor">/editor &rarr; Sponsorships &amp; Stripe</a>.</div>`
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
        <div class="kicker">Local Sponsorships &amp; Featured Events</div>
        <h1>Put Your Business in Front of Independence Readers</h1>
        <p class="lead"><strong>The Independence Sentinel</strong> reaches engaged neighbors across Independence and Eastern Jackson County every Thursday morning. Simple published rates, zero ad clutter, and one exclusive issue sponsor per week.</p>
      </header>

      ${
        checkoutState === 'success'
          ? `<div class="adv-status is-ok">Payment received! Thank you for supporting local journalism in Independence. ${
              checkoutType === 'sponsorship'
                ? 'Your Thursday issue sponsorship slot is locked in — our editorial desk will send a proof before publication.'
                : 'Your featured event has been sent straight to our editorial verification desk for publication.'
            }</div>`
          : checkoutState === 'cancelled'
            ? `<div class="adv-status is-error">Checkout was cancelled — no card was charged. You can update your details and try again anytime.</div>`
            : ''
      }

      <section class="rate-grid" aria-label="Published sponsorship rates">
        <div class="rate-card is-brass">
          <div class="kicker">Option 1 &middot; Exclusive Weekly Slot</div>
          <div class="rate-price">${esc(fmtUsd(issuePriceCents))} <span>/ Thursday issue</span></div>
          <p style="margin:4px 0 8px;"><strong>&ldquo;Presented By&rdquo; Issue Sponsorship</strong></p>
          <ul class="rate-list">
            <li>Strictly <strong>one sponsor per Thursday edition</strong> &mdash; no competing banner clutter.</li>
            <li>Dedicated framed Sponsor box with your photo, story, link, and directions.</li>
            <li>Featured in both Thursday&rsquo;s email edition and on the homepage sponsor slot.</li>
          </ul>
        </div>
        <div class="rate-card">
          <div class="kicker">Option 2 &middot; Self-Serve Promotion</div>
          <div class="rate-price">${esc(fmtUsd(featuredPriceCents))} <span>/ event</span></div>
          <p style="margin:4px 0 8px;"><strong>Featured Event Placement</strong></p>
          <ul class="rate-list">
            <li>Standard community event submissions are always <a href="/submit">free</a>.</li>
            <li>Guaranteed inclusion in the Thursday newsletter + highlighted on <a href="/events">/events</a>.</li>
            <li>Clearly labeled <em>&ldquo;Sponsored Event&rdquo;</em> to preserve reader trust.</li>
          </ul>
        </div>
      </section>

      <div class="adv-tabs" role="tablist" aria-label="Choose sponsorship option">
        <button type="button" class="adv-tab is-active" role="tab" aria-selected="true" data-adv-tab="sponsorship">Book Thursday Issue Sponsor (${esc(fmtUsd(issuePriceCents))})</button>
        <button type="button" class="adv-tab" role="tab" aria-selected="false" data-adv-tab="featured">Book Featured Event (${esc(fmtUsd(featuredPriceCents))})</button>
      </div>

      <!-- Panel 1: Issue Sponsorship (Step 136 Floating Field Labels) -->
      <section id="panel-sponsorship" class="adv-panel" role="tabpanel">
        <h2 style="margin:0 0 6px;">Reserve an Exclusive Thursday Issue Sponsorship</h2>
        <p style="margin:0 0 18px;font-family:var(--sentinel-font-sans);font-size:13.5px;color:var(--sentinel-ink-muted);">
          Pick an open Thursday below. ${stripeConfigured ? 'Secure instant payment via Stripe Checkout.' : 'Your reservation is saved immediately and confirmed by our editor.'}
        </p>
        <div id="sponsor-msg" class="adv-status" hidden></div>
        <form id="sponsor-checkout-form" novalidate>
          <input class="hp-field" type="text" name="companyWebsiteTrap" tabindex="-1" autocomplete="off" />
          <div class="adv-grid">
            <div class="field-float always-raised span-2">
              <select id="sp-date" name="issueDate" required>
                <option value="" disabled selected>Select an available Thursday issue...</option>
                ${slotOptionsHtml}
              </select>
              <label for="sp-date">Thursday Issue Date *</label>
            </div>
            <div class="field-float">
              <input id="sp-biz" name="businessName" type="text" placeholder=" " required maxlength="120" />
              <label for="sp-biz">Business Name *</label>
            </div>
            <div class="field-float">
              <input id="sp-contact" name="contactName" type="text" placeholder=" " maxlength="100" />
              <label for="sp-contact">Your Name</label>
            </div>
            <div class="field-float">
              <input id="sp-email" name="contactEmail" type="email" placeholder=" " required maxlength="160" />
              <label for="sp-email">Contact Email *</label>
            </div>
            <div class="field-float">
              <input id="sp-phone" name="contactPhone" type="tel" placeholder=" " maxlength="40" />
              <label for="sp-phone">Phone Number (Optional)</label>
            </div>
            <div class="field-float">
              <input id="sp-web" name="website" type="url" placeholder=" " required maxlength="400" />
              <label for="sp-web">Business Website (https://...) *</label>
            </div>
            <div class="field-float">
              <input id="sp-addr" name="address" type="text" placeholder=" " maxlength="160" />
              <label for="sp-addr">Street Address / Neighborhood</label>
            </div>
            <div class="field-float span-2">
              <input id="sp-img" name="imageUrl" type="url" placeholder=" " maxlength="500" />
              <label for="sp-img">Photo or Logo URL (Optional, https://...)</label>
            </div>
            <div class="field-float span-2">
              <textarea id="sp-copy" name="offerCopy" rows="4" placeholder=" " required maxlength="500"></textarea>
              <label for="sp-copy">Sponsor Message / Reader Offer (2–3 sentences) *</label>
            </div>
            <label class="check-row span-2">
              <input type="checkbox" name="isAlcoholBusiness" />
              <span>This business primarily serves or sells alcohol (automatically excluded from future school/student sections per editorial policy).</span>
            </label>
          </div>
          <div style="margin:14px 0 4px;">
            <div class="cf-turnstile" data-sitekey="0x4AAAAAAGwFuTvAfT4973fV" data-theme="light"></div>
          </div>
          <button type="submit" class="btn-pay">${
            stripeConfigured
              ? `Continue to Stripe Checkout (${esc(fmtUsd(issuePriceCents))}) &rarr;`
              : `Reserve Thursday Slot (${esc(fmtUsd(issuePriceCents))}) &rarr;`
          }</button>
        </form>
      </section>

      <!-- Panel 2: Self-Serve Featured Event (Step 136 Floating Field Labels) -->
      <section id="panel-featured" class="adv-panel" role="tabpanel" hidden>
        <h2 style="margin:0 0 6px;">Promote a Featured Event</h2>
        <p style="margin:0 0 18px;font-family:var(--sentinel-font-sans);font-size:13.5px;color:var(--sentinel-ink-muted);">
          Want guaranteed placement in the Thursday newsletter and top highlighting on <a href="/events">/events</a>? Submit your verified event link below. (Standard calendar listings remain <a href="/submit">100% free</a>.)
        </p>
        <div id="featured-msg" class="adv-status" hidden></div>
        <form id="featured-checkout-form" novalidate>
          <input class="hp-field" type="text" name="companyWebsiteTrap" tabindex="-1" autocomplete="off" />
          <div class="adv-grid">
            <div class="field-float span-2">
              <input id="fe-title" name="title" type="text" placeholder=" " required maxlength="140" />
              <label for="fe-title">Event Title *</label>
            </div>
            <div class="field-float always-raised">
              <input id="fe-date" name="startDate" type="date" placeholder=" " required />
              <label for="fe-date">Start Date *</label>
            </div>
            <div class="field-float">
              <input id="fe-time" name="dateDisplay" type="text" placeholder=" " required maxlength="120" />
              <label for="fe-time">Display Date &amp; Time (e.g. Sat, Jan 10 · 6 p.m.) *</label>
            </div>
            <div class="field-float">
              <input id="fe-venue" name="venue" type="text" placeholder=" " required maxlength="160" />
              <label for="fe-venue">Venue &amp; City *</label>
            </div>
            <div class="field-float">
              <input id="fe-price" name="price" type="text" placeholder=" " maxlength="80" />
              <label for="fe-price">Ticket Price / Free</label>
            </div>
            <div class="field-float always-raised">
              <select id="fe-cat" name="categorySlug">
                <option value="community">Civic &amp; Community</option>
                <option value="arts-culture">Arts &amp; Performances</option>
                <option value="food-markets">Dining, Coffee &amp; Markets</option>
                <option value="family">Family &amp; Kids</option>
                <option value="outdoors">Parks &amp; Outdoors</option>
                <option value="music">Live Music &amp; Evenings</option>
                <option value="history">Historic Sites &amp; Tours</option>
                <option value="schools">School Events</option>
              </select>
              <label for="fe-cat">Category</label>
            </div>
            <div class="field-float">
              <input id="fe-url" name="verifyUrl" type="url" placeholder=" " required maxlength="500" />
              <label for="fe-url">Public Event Link to Verify (https://...) *</label>
            </div>
            <div class="field-float span-2">
              <input id="fe-img" name="imageUrl" type="url" placeholder=" " maxlength="500" />
              <label for="fe-img">Event Photo URL (Optional, https://...)</label>
            </div>
            <div class="field-float span-2">
              <textarea id="fe-desc" name="description" rows="3" placeholder=" " maxlength="500"></textarea>
              <label for="fe-desc">Short Description</label>
            </div>
            <div class="field-float">
              <input id="fe-name" name="purchaserName" type="text" placeholder=" " maxlength="100" />
              <label for="fe-name">Your Name</label>
            </div>
            <div class="field-float">
              <input id="fe-email" name="purchaserEmail" type="email" placeholder=" " required maxlength="160" />
              <label for="fe-email">Billing Email *</label>
            </div>
            <label class="check-row span-2">
              <input type="checkbox" name="ageRestricted" />
              <span>This event involves alcohol or requires attendees to be 21+ (protected by our pre-load 21+ gate).</span>
            </label>
          </div>
          <div style="margin:14px 0 4px;">
            <div class="cf-turnstile" data-sitekey="0x4AAAAAAGwFuTvAfT4973fV" data-theme="light"></div>
          </div>
          <button type="submit" class="btn-pay">${
            stripeConfigured
              ? `Continue to Stripe Checkout (${esc(fmtUsd(featuredPriceCents))}) &rarr;`
              : `Submit Featured Event Request (${esc(fmtUsd(featuredPriceCents))}) &rarr;`
          }</button>
        </form>
      </section>

      <aside class="firewall-note">
        <strong>Editorial Firewall Guarantee:</strong> Every paid sponsorship and featured event is clearly disclosed. Sponsors never pick or influence our organic editorial selections, and every featured event still passes our editorial verification check (if an event cannot be verified, we issue a full refund).
      </aside>
    </main>
  </div>
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
  <script src="/advertise.js?v=20261215b" defer></script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(isPublished ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
    },
  })
}
