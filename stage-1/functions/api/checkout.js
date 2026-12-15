/**
 * Cloudflare Pages Function: GET & POST /api/checkout
 *
 * Stripe Checkout integration for:
 *   1. Thursday Issue Sponsorship ("Presented by" — strictly 1 active sponsor per Thursday)
 *   2. Self-Serve Featured Event Listing (paid placement in calendar + Thursday newsletter)
 *
 * Uses native Web fetch to Stripe REST API (no heavy Node SDK).
 * Requires Cloudflare Pages secret: STRIPE_SECRET_KEY (and STRIPE_WEBHOOK_SECRET for webhooks).
 */

import { getSiteSettings, isSettingEnabled } from '../lib/site-settings.js'
import { getUpcomingThursdays } from '../lib/newsletter-builder.js'
import { sanitizeText, validatePublicUrl } from '../lib/sanitize.js'
import {
  isSameOriginRequest,
  getClientIpHash,
  checkRateLimit,
  verifyTurnstileStrict,
} from '../lib/security.js'

const SITE_ORIGIN = 'https://independencesentinel.com'

const VALID_CATEGORIES = new Set([
  'arts-culture',
  'food-markets',
  'family',
  'outdoors',
  'community',
  'music',
  'history',
  'schools',
])

const ALCOHOL_RE =
  /\b(whiskey|whisky|bourbon|scotch|cocktail|cocktails|bar|brewery|winery|tasting|spirits|distiller|distillery|pub|taproom|wine|beer|liquor|vodka|gin|rum|tequila|mezcal|21\+)\b/i

export async function onRequestGet({ env }) {
  const settings = await getSiteSettings(env)
  const issueSponsorPriceCents = Math.max(500, parseInt(settings.issue_sponsor_price_cents, 10) || 15000)
  const featuredEventPriceCents = Math.max(500, parseInt(settings.featured_event_price_cents, 10) || 3500)
  const upcoming = getUpcomingThursdays(10)

  const bookedDates = new Set()
  if (env.DB) {
    try {
      const rows = await env.DB.prepare(
        `SELECT issue_date FROM issue_sponsorships
          WHERE slot_type = 'main_presented_by' AND status IN ('paid', 'comped')`
      ).all()
      for (const r of rows.results || []) {
        if (r && r.issue_date) bookedDates.add(String(r.issue_date))
      }
    } catch (err) {
      console.error('GET /api/checkout bookedDates error:', err)
    }
  }

  return json({
    ok: true,
    publishAdvertise: isSettingEnabled(settings, 'publish_advertise'),
    stripeConfigured: Boolean(env.STRIPE_SECRET_KEY && String(env.STRIPE_SECRET_KEY).trim()),
    issueSponsorPriceCents,
    featuredEventPriceCents,
    thursdaySlots: upcoming.map((t) => ({
      iso: t.iso,
      label: t.label,
      available: !bookedDates.has(t.iso),
    })),
  })
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) {
    return json({ error: 'Database unavailable.' }, 503)
  }

  if (!isSameOriginRequest(request)) {
    return json({ error: 'Invalid request origin.' }, 403)
  }

  const ipHash = await getClientIpHash(request)
  const rl = await checkRateLimit(env, 'checkout_post', ipHash, { maxHits: 8, windowSeconds: 900 })
  if (!rl.allowed) {
    return json({ error: 'Too many booking attempts. Please wait a few minutes and try again.' }, 429)
  }

  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid JSON request.' }, 400)
  }

  // Honeypot anti-spam check
  if (String(body.companyWebsiteTrap || '').trim()) {
    return json({ ok: true, ignored: true })
  }

  // Verify Cloudflare Turnstile (fail-closed in production)
  const tsOk = await verifyTurnstileStrict(body['cf-turnstile-response'], request, env)
  if (!tsOk) {
    return json({ error: 'Please complete the human verification check and try again.' }, 400)
  }

  const settings = await getSiteSettings(env)
  if (!isSettingEnabled(settings, 'publish_advertise')) {
    return json({ error: 'Sponsorship bookings are currently paused.' }, 403)
  }

  const orderType = String(body.orderType || '')
  const stripeKey = String(env.STRIPE_SECRET_KEY || '').trim()

  if (orderType === 'issue_sponsorship') {
    const issueDate = String(body.issueDate || '').trim()
    const validThursdays = new Set(getUpcomingThursdays(16).map((t) => t.iso))
    const businessName = sanitizeText(body.businessName, 120)
    const contactName = sanitizeText(body.contactName, 100)
    const contactEmail = sanitizeText(body.contactEmail, 160).toLowerCase()
    const contactPhone = sanitizeText(body.contactPhone || '', 40)
    const website = validatePublicUrl(body.website, 400)
    const address = sanitizeText(body.address || '', 160)
    const offerCopy = sanitizeText(body.offerCopy, 500)
    const imageUrl = body.imageUrl ? validatePublicUrl(body.imageUrl, 500) : null
    const isAlcohol =
      Boolean(body.isAlcoholBusiness) || ALCOHOL_RE.test(`${businessName} ${offerCopy}`) ? 1 : 0

    if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || !validThursdays.has(issueDate)) {
      return json({ error: 'Please select a valid upcoming Thursday issue date.' }, 400)
    }
    if (!businessName || !contactEmail || !contactEmail.includes('@') || !website || !offerCopy) {
      return json(
        { error: 'Business name, contact email, valid https:// website, and sponsor message are required.' },
        400
      )
    }

    // Verify slot is still available
    const taken = await env.DB.prepare(
      `SELECT id FROM issue_sponsorships
        WHERE issue_date = ? AND slot_type = 'main_presented_by' AND status IN ('paid', 'comped')
        LIMIT 1`
    )
      .bind(issueDate)
      .first()
    if (taken) {
      return json({ error: 'That Thursday issue slot was just booked. Please pick another date.' }, 409)
    }

    const amountCents = Math.max(500, parseInt(settings.issue_sponsor_price_cents, 10) || 15000)
    const orderId = crypto.randomUUID()

    await env.DB.prepare(
      `INSERT INTO issue_sponsorships
         (id, issue_date, slot_type, business_name, contact_name, contact_email, contact_phone,
          website, address, offer_copy, image_url, is_house_business, is_alcohol_business, amount_cents, status)
       VALUES (?, ?, 'main_presented_by', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'pending')`
    )
      .bind(
        orderId,
        issueDate,
        businessName,
        contactName || null,
        contactEmail,
        contactPhone || null,
        website,
        address || null,
        offerCopy,
        imageUrl || null,
        isAlcohol,
        amountCents
      )
      .run()

    if (!stripeKey) {
      return json({
        ok: true,
        stripeConfigured: false,
        orderId,
        message:
          'Your sponsorship reservation has been saved. Online card checkout is being activated — our editor will send your payment link shortly.',
      })
    }

    const session = await createStripeCheckoutSession(stripeKey, {
      amountCents,
      productName: `The Independence Sentinel — Issue Sponsorship (${issueDate})`,
      productDescription: `Exclusive "Presented By" sponsor placement for ${businessName} in the ${issueDate} Thursday edition.`,
      customerEmail: contactEmail,
      metadata: {
        order_type: 'issue_sponsorship',
        order_id: orderId,
        issue_date: issueDate,
      },
      successUrl: `${SITE_ORIGIN}/advertise?checkout=success&type=sponsorship&order=${encodeURIComponent(orderId)}`,
      cancelUrl: `${SITE_ORIGIN}/advertise?checkout=cancelled&type=sponsorship`,
    })

    if (!session.ok) {
      return json({ error: session.error || 'Could not start Stripe Checkout.' }, 502)
    }

    await env.DB.prepare(
      `UPDATE issue_sponsorships SET stripe_checkout_session_id = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(session.id, orderId)
      .run()

    return json({
      ok: true,
      stripeConfigured: true,
      orderId,
      checkoutUrl: session.url,
    })
  }

  if (orderType === 'featured_event') {
    const title = sanitizeText(body.title, 140)
    const startDate = String(body.startDate || '').trim()
    const dateDisplay = sanitizeText(body.dateDisplay, 120)
    const venue = sanitizeText(body.venue, 160)
    const price = sanitizeText(body.price || 'Check venue', 80)
    const categorySlug = VALID_CATEGORIES.has(body.categorySlug) ? body.categorySlug : 'community'
    const verifyUrl = validatePublicUrl(body.verifyUrl, 500)
    const imageUrl = body.imageUrl ? validatePublicUrl(body.imageUrl, 500) : null
    const description = sanitizeText(body.description || '', 500, { allowNewlines: true })
    const purchaserName = sanitizeText(body.purchaserName || '', 100)
    const purchaserEmail = sanitizeText(body.purchaserEmail, 160).toLowerCase()
    const purchaserPhone = sanitizeText(body.purchaserPhone || '', 40)
    const ageRestricted =
      Boolean(body.ageRestricted) || ALCOHOL_RE.test(`${title} ${venue} ${description}`) ? 1 : 0

    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !dateDisplay || !venue || !verifyUrl) {
      return json(
        { error: 'Event title, date, display time, venue, and a public https:// event link are required.' },
        400
      )
    }
    if (!purchaserEmail || !purchaserEmail.includes('@')) {
      return json({ error: 'A valid contact email address is required.' }, 400)
    }

    const amountCents = Math.max(500, parseInt(settings.featured_event_price_cents, 10) || 3500)
    const orderId = crypto.randomUUID()

    await env.DB.prepare(
      `INSERT INTO featured_event_orders
         (id, title, start_date, date_display, venue, price, category_slug, verify_url,
          image_url, description, purchaser_name, purchaser_email, purchaser_phone,
          age_restricted, amount_cents, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
    )
      .bind(
        orderId,
        title,
        startDate,
        dateDisplay,
        venue,
        price,
        categorySlug,
        verifyUrl,
        imageUrl || null,
        description || null,
        purchaserName || null,
        purchaserEmail,
        purchaserPhone || null,
        ageRestricted,
        amountCents
      )
      .run()

    if (!stripeKey) {
      return json({
        ok: true,
        stripeConfigured: false,
        orderId,
        message:
          'Your featured event order has been saved. Online card checkout is being activated — our editor will review and send your payment link shortly.',
      })
    }

    const session = await createStripeCheckoutSession(stripeKey, {
      amountCents,
      productName: `Featured Event Listing — ${title.slice(0, 80)}`,
      productDescription: `Sponsored Event highlight on independencesentinel.com/events and the Thursday edition (${dateDisplay}).`,
      customerEmail: purchaserEmail,
      metadata: {
        order_type: 'featured_event',
        order_id: orderId,
      },
      successUrl: `${SITE_ORIGIN}/advertise?checkout=success&type=featured_event&order=${encodeURIComponent(orderId)}`,
      cancelUrl: `${SITE_ORIGIN}/advertise?checkout=cancelled&type=featured_event`,
    })

    if (!session.ok) {
      return json({ error: session.error || 'Could not start Stripe Checkout.' }, 502)
    }

    await env.DB.prepare(
      `UPDATE featured_event_orders SET stripe_checkout_session_id = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(session.id, orderId)
      .run()

    return json({
      ok: true,
      stripeConfigured: true,
      orderId,
      checkoutUrl: session.url,
    })
  }

  return json({ error: 'Unsupported orderType. Use issue_sponsorship or featured_event.' }, 400)
}

async function createStripeCheckoutSession(
  stripeSecretKey,
  { amountCents, productName, productDescription, customerEmail, metadata, successUrl, cancelUrl }
) {
  const form = new URLSearchParams()
  form.set('mode', 'payment')
  form.set('success_url', successUrl)
  form.set('cancel_url', cancelUrl)
  form.set('customer_email', customerEmail)
  form.set('line_items[0][quantity]', '1')
  form.set('line_items[0][price_data][currency]', 'usd')
  form.set('line_items[0][price_data][unit_amount]', String(amountCents))
  form.set('line_items[0][price_data][product_data][name]', productName)
  form.set('line_items[0][price_data][product_data][description]', productDescription)
  for (const [k, v] of Object.entries(metadata || {})) {
    form.set(`metadata[${k}]`, String(v))
  }

  try {
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.url) {
      return { ok: false, error: (data.error && data.error.message) || `Stripe HTTP ${res.status}` }
    }
    return { ok: true, id: data.id, url: data.url }
  } catch (err) {
    return { ok: false, error: String(err?.message || 'Network error calling Stripe') }
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
