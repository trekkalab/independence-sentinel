/**
 * Cloudflare Pages Function: GET & POST /api/admin
 *
 * Protected editorial triage & Stage 1 analytics API for /admin:
 * - Requires Authorization: Bearer <ADMIN_API_KEY>
 * - Manages community event submissions (/submit), nightly scraped drafts,
 *   quarantined items (MANUAL ONLY), published website events, and newsletter picks
 * - Can trigger the Stage 1/2 event gatherer Worker on demand
 */

import { sanitizeText, validatePublicUrl } from '../lib/sanitize.js'
import { validateEventImageUrl, extractEventImageFromUrl } from '../lib/extract-image.js'
import { mirrorImageToR2 } from '../lib/mirror-image.js'
import { submitIndexNow } from '../lib/indexnow.js'
import { getSiteSettings, isSettingEnabled, updateSiteSetting } from '../lib/site-settings.js'
import { fetchIndependenceWeekendWeather } from '../lib/weather.js'
import { buildEditorialInsights, parseAnalyticsImport } from '../lib/editorial-insights.js'
import { pickWeeklyNewsletterLineup } from '../lib/lineup-picker.js'
import {
  buildNewsletterIssue,
  getNextThursdayIso,
  getUpcomingThursdays,
} from '../lib/newsletter-builder.js'
import {
  verifyAdminApiKey,
  createAdminSessionToken,
  isAdminRequestAuthorized,
  buildSessionCookieHeader,
  buildClearSessionCookieHeader,
} from '../lib/admin-auth.js'
import {
  isSameOriginRequest,
  getClientIpHash,
  checkRateLimit,
  clearRateLimit,
} from '../lib/security.js'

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

const VALID_GROUP_CATS = new Set([
  'civic',
  'hobby',
  'youth',
  'arts',
  'outdoors',
  'service',
  'sports',
  'faith',
  'business',
])

const VALID_DIR_CATS = new Set([
  'dining',
  'retail',
  'professional',
  'healthcare',
  'home',
  'automotive',
  'arts',
  'nonprofit',
  'religious',
  'government',
  'education',
  'other',
])

const ALCOHOL_AGE_GATE_RE =
  /\b(whiskey|whisky|bourbon|scotch|cocktail|cocktails|bar|brewery|winery|tasting|spirits|distiller|distillery|pub|taproom|wine|beer|liquor|vodka|gin|rum|tequila|mezcal|old fashioned|21\+|sentinel room|sentinel['’]s reserve)\b/i

function detectAgeRestricted(...fields) {
  return ALCOHOL_AGE_GATE_RE.test(fields.filter(Boolean).join(' ')) ? 1 : 0
}

export async function onRequestGet({ request, env }) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ error: 'Unauthorized' }, 401)
  }
  if (!env.DB) {
    return json({ error: 'D1 database is not bound.' }, 503)
  }

  try {
    const workerUrl = (
      env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
    ).replace(/\/$/, '')

    const [
      subCounts,
      smsCount,
      issues,
      submissions,
      events,
      inbound,
      sourcesPayload,
      fbStatusPayload,
      socialStatusPayload,
      settings,
      socialPosts,
      groups,
      directoryListings,
      sponsorships,
      featuredOrders,
      insights,
    ] = await Promise.all([
      env.DB.prepare(`SELECT status, COUNT(*) AS count FROM subscribers GROUP BY status`).all(),
      env.DB.prepare(
        `SELECT COUNT(*) AS count FROM subscribers WHERE status = 'active' AND sms_newsletter_opt_in = 1`
      ).first(),
      env.DB.prepare(
        `SELECT s.issue_slug, s.subject, s.recipient_count, s.sent_at,
                (SELECT COUNT(DISTINCT recipient) FROM postmark_events e
                  WHERE e.issue_slug = s.issue_slug AND e.record_type = 'Open') AS unique_opens,
                (SELECT COUNT(DISTINCT recipient) FROM postmark_events e
                  WHERE e.issue_slug = s.issue_slug AND e.record_type = 'Click') AS unique_clicks
           FROM issue_sends s
          ORDER BY s.sent_at DESC
          LIMIT 12`
      ).all(),
      env.DB.prepare(
        `SELECT id, event_name, date_time, venue, price, verify_url, description,
                submitter_name, submitter_email, status, ai_flags, reviewed_by, reviewed_at, submitted_at
           FROM event_submissions
          ORDER BY CASE status WHEN 'quarantined' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
                   submitted_at DESC
          LIMIT 100`
      ).all(),
      env.DB.prepare(
        `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                verify_url, image_url, description, sentinel_take, source_type, source_name,
                status, publish_to_site, featured_in_newsletter, age_restricted, ai_flags,
                is_paid_featured, fb_post_id, fb_posted_at,
                verified_by, verified_at, verification_status, verification_confidence,
                verification_notes, auto_published, last_freshness_check_at,
                freshness_status, freshness_notes, created_at
           FROM events
          ORDER BY CASE status WHEN 'quarantined' THEN 0 WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END,
                   start_date ASC
          LIMIT 200`
      )
        .all()
        .catch(() =>
          env.DB.prepare(
            `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                    verify_url, image_url, description, sentinel_take, source_type, source_name,
                    status, publish_to_site, featured_in_newsletter, age_restricted, ai_flags,
                    verified_by, verified_at, created_at
               FROM events
              ORDER BY CASE status WHEN 'quarantined' THEN 0 WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END,
                       start_date ASC
              LIMIT 200`
          ).all()
        ),
      env.DB.prepare(
        `SELECT id, message_id, from_email, from_name, subject,
                COALESCE(NULLIF(stripped_reply, ''), text_body) AS body,
                status, ai_flags, received_at
           FROM inbound_submissions
          WHERE status IN ('new', 'quarantined')
          ORDER BY received_at DESC
          LIMIT 50`
      ).all(),
      fetch(`${workerUrl}/api/admin/sources`, {
        headers: { Authorization: `Bearer ${env.ADMIN_API_KEY}` },
        signal: AbortSignal.timeout(3000),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(`${workerUrl}/api/admin/facebook-status`, {
        headers: { Authorization: `Bearer ${env.ADMIN_API_KEY}` },
        signal: AbortSignal.timeout(3000),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(`${workerUrl}/api/admin/social-status`, {
        headers: { Authorization: `Bearer ${env.ADMIN_API_KEY}` },
        signal: AbortSignal.timeout(4000),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      getSiteSettings(env),
      env.DB.prepare(
        `SELECT id, platform, event_id, external_post_id, message, link_url, status, error_message, created_at
           FROM social_posts ORDER BY created_at DESC LIMIT 40`
      )
        .all()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        `SELECT id, name, slug, category, city, meeting_schedule, location, contact_email,
                website, description, image_url, active, updated_at
           FROM groups_and_clubs ORDER BY name ASC LIMIT 250`
      )
        .all()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        `SELECT id, name, slug, category, city, tier, address, phone, website, description,
                hours, image_url, tagline, featured_sponsor, is_alcohol_business, active, updated_at
           FROM directory_listings ORDER BY featured_sponsor DESC, name ASC LIMIT 250`
      )
        .all()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        `SELECT id, issue_date, slot_type, business_name, contact_name, contact_email, contact_phone,
                website, address, offer_copy, image_url, disclosure_text, is_house_business,
                is_alcohol_business, amount_cents, status, created_at
           FROM issue_sponsorships ORDER BY issue_date ASC, created_at DESC LIMIT 100`
      )
        .all()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        `SELECT id, event_id, title, start_date, date_display, venue, price, category_slug,
                verify_url, image_url, description, purchaser_name, purchaser_email,
                age_restricted, amount_cents, status, created_at
           FROM featured_event_orders ORDER BY created_at DESC LIMIT 100`
      )
        .all()
        .catch(() => ({ results: [] })),
      buildEditorialInsights(env).catch(() => null),
    ])

    const sentIssues = (issues.results || []).filter((r) => (r.recipient_count || 0) > 0)
    const nextIssueNumber = sentIssues.length + 1

    return json({
      stats: {
        subscribers: subCounts.results || [],
        smsOptInCount: smsCount?.count || 0,
        stage1Target: { subscribers: 500, openRatePct: 40 },
        issues: (issues.results || []).map((row) => ({
          ...row,
          openRatePct:
            row.recipient_count > 0
              ? Number(((row.unique_opens / row.recipient_count) * 100).toFixed(1))
              : 0,
        })),
      },
      submissions: submissions.results || [],
      events: events.results || [],
      inbound: inbound.results || [],
      sources: (sourcesPayload && sourcesPayload.sources) || [],
      gatherSchedule:
        (sourcesPayload && sourcesPayload.schedule) ||
        'Every other hour daytime — 8 AM to 8 PM CST (9 AM to 9 PM CDT)',
      settings,
      nextIssueNumber,
      nextThursdayDate: getNextThursdayIso(),
      upcomingThursdays: getUpcomingThursdays(10),
      facebookStatus: fbStatusPayload || { configured: false, pageIdMasked: null },
      socialChannels: (socialStatusPayload && socialStatusPayload.channels) || [],
      socialPosts: socialPosts.results || [],
      groups: groups.results || [],
      directoryListings: directoryListings.results || [],
      sponsorships: sponsorships.results || [],
      featuredOrders: featuredOrders.results || [],
      insights,
      stripeStatus: {
        secretConfigured: Boolean(env.STRIPE_SECRET_KEY && String(env.STRIPE_SECRET_KEY).trim()),
        webhookConfigured: Boolean(env.STRIPE_WEBHOOK_SECRET && String(env.STRIPE_WEBHOOK_SECRET).trim()),
      },
    })
  } catch (err) {
    console.error('GET /api/admin error:', err)
    return json({ error: 'Could not load admin dashboard.' }, 500)
  }
}

export async function onRequestPost({ request, env, waitUntil }) {
  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400)
  }

  const action = String(body.action || '')

  // Session login: exchange ADMIN_API_KEY once for a 30-day HttpOnly signed cookie
  // Protected by same-origin check + D1 per-IP brute-force lockout (5 failed tries / 15 min)
  if (action === 'login') {
    if (!isSameOriginRequest(request)) {
      return json({ error: 'Invalid request origin.' }, 403)
    }
    const ipHash = await getClientIpHash(request)
    const rl = await checkRateLimit(env, 'admin_login', ipHash, { maxHits: 5, windowSeconds: 900 })
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({
          error: `Too many failed login attempts. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} minute(s).`,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Retry-After': String(rl.retryAfterSeconds),
            'Cache-Control': 'no-store',
          },
        }
      )
    }
    const ok = await verifyAdminApiKey(body.apiKey, env)
    if (!ok) {
      return json({ error: 'Invalid Editor Key.' }, 401)
    }
    await clearRateLimit(env, 'admin_login', ipHash)
    const token = await createAdminSessionToken(env)
    return new Response(JSON.stringify({ ok: true, expiresInDays: 30 }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': buildSessionCookieHeader(token),
        'Cache-Control': 'no-store',
      },
    })
  }

  // Session logout: clear HttpOnly cookie immediately (same-origin protected)
  if (action === 'logout') {
    if (!isSameOriginRequest(request)) {
      return json({ error: 'Invalid request origin.' }, 403)
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': buildClearSessionCookieHeader(),
        'Cache-Control': 'no-store',
      },
    })
  }

  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ error: 'Unauthorized' }, 401)
  }
  if (!env.DB) {
    return json({ error: 'D1 database is not bound.' }, 503)
  }

  const reviewer = sanitizeText(body.reviewer || 'Travis', 60) || 'Editor'
  const now = new Date().toISOString()

  try {
    if (action === 'approve_submission') {
      const subId = sanitizeText(body.submissionId, 80)
      const sub = await env.DB.prepare(`SELECT * FROM event_submissions WHERE id = ? LIMIT 1`)
        .bind(subId)
        .first()
      if (!sub) return json({ error: 'Submission not found.' }, 404)

      const startDate = parseIsoDate(body.startDate) || new Date().toISOString().slice(0, 10)
      const category = VALID_CATEGORIES.has(body.categorySlug) ? body.categorySlug : 'community'
      const sentinelTake = sanitizeText(body.sentinelTake || '', 300)
      const featured = body.featuredInNewsletter ? 1 : 0
      const ageRestricted =
        typeof body.ageRestricted === 'boolean'
          ? body.ageRestricted
            ? 1
            : 0
          : detectAgeRestricted(sub.event_name, sub.venue, sub.description, sub.verify_url)
      const eventId = crypto.randomUUID()
      const slug = makeSlug(sub.event_name, startDate, eventId.slice(0, 6))
      const rawImageUrl =
        validateEventImageUrl(body.imageUrl) || (await extractEventImageFromUrl(sub.verify_url))
      const imageUrl = rawImageUrl ? await mirrorImageToR2(rawImageUrl, slug, env) : null
      const dedupeKey = `${slugifyBase(sub.event_name)}|${startDate}`

      await env.DB.prepare(
        `INSERT OR REPLACE INTO events
           (id, slug, title, start_date, date_display, venue, price, category_slug,
            verify_url, image_url, description, sentinel_take, source_type, source_name, dedupe_key,
            status, publish_to_site, featured_in_newsletter, age_restricted, verified_by, verified_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submission', 'Community Submission', ?,
                 'approved', 1, ?, ?, ?, ?, datetime('now'))`
      )
        .bind(
          eventId,
          slug,
          sub.event_name,
          startDate,
          sub.date_time,
          sub.venue,
          sub.price,
          category,
          sub.verify_url,
          imageUrl || null,
          sub.description || '',
          sentinelTake || null,
          dedupeKey,
          featured,
          ageRestricted,
          reviewer,
          now
        )
        .run()

      await env.DB.prepare(
        `UPDATE event_submissions
            SET status = 'approved', reviewed_by = ?, reviewed_at = ?
          WHERE id = ?`
      )
        .bind(reviewer, now, subId)
        .run()

      queueIndexNow(waitUntil, ['/', '/events', `/events/${slug}`])
      queueAutoFacebookPublish(waitUntil, env, eventId, Boolean(ageRestricted))

      return json({ ok: true, eventId, slug, imageUrl: imageUrl || null, ageRestricted, indexNowQueued: true })
    }

    if (action === 'reject_submission') {
      const subId = sanitizeText(body.submissionId, 80)
      await env.DB.prepare(
        `UPDATE event_submissions
            SET status = 'rejected', reviewed_by = ?, reviewed_at = ?
          WHERE id = ?`
      )
        .bind(reviewer, now, subId)
        .run()
      return json({ ok: true })
    }

    if (action === 'update_event') {
      const id = sanitizeText(body.id, 80)
      const existing = await env.DB.prepare(`SELECT * FROM events WHERE id = ? LIMIT 1`)
        .bind(id)
        .first()
      if (!existing) return json({ error: 'Event not found.' }, 404)

      const nextStatus = ['pending', 'approved', 'rejected', 'quarantined'].includes(body.status)
        ? body.status
        : existing.status
      const publishToSite =
        typeof body.publishToSite === 'boolean'
          ? body.publishToSite
            ? 1
            : 0
          : nextStatus === 'approved'
            ? 1
            : existing.publish_to_site
      const featured =
        typeof body.featuredInNewsletter === 'boolean'
          ? body.featuredInNewsletter
            ? 1
            : 0
          : existing.featured_in_newsletter
      const ageRestricted =
        typeof body.ageRestricted === 'boolean'
          ? body.ageRestricted
            ? 1
            : 0
          : existing.age_restricted || 0
      const category = VALID_CATEGORIES.has(body.categorySlug)
        ? body.categorySlug
        : existing.category_slug
      const title = body.title !== undefined ? sanitizeText(body.title, 140) || existing.title : existing.title
      const startDate = parseIsoDate(body.startDate) || existing.start_date
      const dateDisplay =
        body.dateDisplay !== undefined
          ? sanitizeText(body.dateDisplay, 120) || existing.date_display
          : existing.date_display
      const venue = body.venue !== undefined ? sanitizeText(body.venue, 160) || existing.venue : existing.venue
      const price = body.price !== undefined ? sanitizeText(body.price, 80) || existing.price : existing.price
      const sentinelTake =
        body.sentinelTake !== undefined
          ? sanitizeText(body.sentinelTake, 360)
          : existing.sentinel_take
      const candidateImageUrl =
        body.imageUrl !== undefined
          ? String(body.imageUrl || '').trim()
            ? validateEventImageUrl(body.imageUrl) || existing.image_url
            : null
          : existing.image_url
      const imageUrl =
        candidateImageUrl && nextStatus !== 'rejected'
          ? await mirrorImageToR2(candidateImageUrl, existing.slug || title, env)
          : candidateImageUrl
      const verifiedBy = nextStatus === 'approved' ? existing.verified_by || reviewer : existing.verified_by
      const verifiedAt = nextStatus === 'approved' ? existing.verified_at || now : existing.verified_at

      await env.DB.prepare(
        `UPDATE events
            SET title = ?, start_date = ?, date_display = ?, venue = ?, price = ?,
                category_slug = ?, image_url = ?, sentinel_take = ?, status = ?, publish_to_site = ?,
                featured_in_newsletter = ?, age_restricted = ?, verified_by = ?, verified_at = ?, updated_at = datetime('now')
          WHERE id = ?`
      )
        .bind(
          title,
          startDate,
          dateDisplay,
          venue,
          price,
          category,
          imageUrl || null,
          sentinelTake || null,
          nextStatus,
          nextStatus === 'rejected' ? 0 : publishToSite,
          nextStatus === 'rejected' ? 0 : featured,
          ageRestricted,
          verifiedBy,
          verifiedAt,
          id
        )
        .run()

      const shouldPing =
        (nextStatus === 'approved' && publishToSite === 1) ||
        (existing.status === 'approved' && existing.publish_to_site === 1)
      if (shouldPing && existing.slug) {
        queueIndexNow(waitUntil, ['/', '/events', `/events/${existing.slug}`])
      }
      if (nextStatus === 'approved' && publishToSite === 1 && existing.status !== 'approved') {
        queueAutoFacebookPublish(waitUntil, env, id, Boolean(ageRestricted))
      }

      return json({
        ok: true,
        id,
        status: nextStatus,
        imageUrl: imageUrl || null,
        ageRestricted,
        indexNowQueued: shouldPing,
      })
    }

    if (action === 'create_event') {
      const title = sanitizeText(body.title, 140)
      const startDate = parseIsoDate(body.startDate)
      const dateDisplay = sanitizeText(body.dateDisplay, 120)
      const venue = sanitizeText(body.venue, 160)
      const price = sanitizeText(body.price || 'Check venue', 80)
      const verifyUrl = validatePublicUrl(body.verifyUrl, 500)
      const category = VALID_CATEGORIES.has(body.categorySlug) ? body.categorySlug : 'community'
      const description = sanitizeText(body.description || '', 500, { allowNewlines: true })
      const sentinelTake = sanitizeText(body.sentinelTake || '', 360)
      const featured = body.featuredInNewsletter ? 1 : 0
      const ageRestricted =
        typeof body.ageRestricted === 'boolean'
          ? body.ageRestricted
            ? 1
            : 0
          : detectAgeRestricted(title, venue, description, verifyUrl)

      if (!title || !startDate || !dateDisplay || !venue || !verifyUrl) {
        return json({ error: 'Title, ISO start date, date display, venue, and public URL are required.' }, 400)
      }

      const id = crypto.randomUUID()
      const slug = makeSlug(title, startDate, id.slice(0, 6))
      const rawImageUrl =
        validateEventImageUrl(body.imageUrl) || (await extractEventImageFromUrl(verifyUrl))
      const imageUrl = rawImageUrl ? await mirrorImageToR2(rawImageUrl, slug, env) : null
      const dedupeKey = `${slugifyBase(title)}|${startDate}`

      await env.DB.prepare(
        `INSERT INTO events
           (id, slug, title, start_date, date_display, venue, price, category_slug,
            verify_url, image_url, description, sentinel_take, source_type, source_name, dedupe_key,
            status, publish_to_site, featured_in_newsletter, age_restricted, verified_by, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'Editorial Desk', ?, 'approved', 1, ?, ?, ?, ?)`
      )
        .bind(
          id,
          slug,
          title,
          startDate,
          dateDisplay,
          venue,
          price,
          category,
          verifyUrl,
          imageUrl || null,
          description || null,
          sentinelTake || null,
          dedupeKey,
          featured,
          ageRestricted,
          reviewer,
          now
        )
        .run()

      queueIndexNow(waitUntil, ['/', '/events', `/events/${slug}`])
      queueAutoFacebookPublish(waitUntil, env, id, Boolean(ageRestricted))

      return json({ ok: true, id, slug, imageUrl: imageUrl || null, ageRestricted, indexNowQueued: true })
    }

    if (action === 'fetch_image') {
      const targetUrl = validatePublicUrl(body.url, 500)
      if (!targetUrl) {
        return json({ error: 'A valid public https:// source URL is required.' }, 400)
      }
      const extracted = await extractEventImageFromUrl(targetUrl)
      if (!extracted) {
        return json({ ok: false, imageUrl: null, error: 'No event photo found on that source page.' }, 200)
      }
      const mirrored = await mirrorImageToR2(extracted, body.slug || 'imported', env)
      return json({ ok: true, imageUrl: mirrored || extracted })
    }

    if (action === 'mirror_all_images') {
      const rows = await env.DB.prepare(
        `SELECT id, slug, image_url FROM events
          WHERE status = 'approved' AND image_url LIKE 'http%'
          LIMIT 50`
      ).all()
      let mirrored = 0
      let failed = 0
      for (const row of rows.results || []) {
        const nextUrl = await mirrorImageToR2(row.image_url, row.slug || row.id, env)
        if (nextUrl && nextUrl.startsWith('/api/media/')) {
          await env.DB.prepare(`UPDATE events SET image_url = ?, updated_at = datetime('now') WHERE id = ?`)
            .bind(nextUrl, row.id)
            .run()
          mirrored++
        } else {
          failed++
        }
      }
      return json({ ok: true, scanned: (rows.results || []).length, mirrored, failed })
    }

    if (action === 'trigger_gather') {
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/gather-events`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ trigger: 'admin_ui' }),
      })
      const data = await res.json().catch(() => ({}))
      return json({ ok: res.ok, workerStatus: res.status, result: data }, res.ok ? 200 : 502)
    }

    if (action === 'draft_take') {
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/draft-take`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: sanitizeText(body.title, 140),
          startDate: sanitizeText(body.startDate, 20),
          dateDisplay: sanitizeText(body.dateDisplay, 120),
          venue: sanitizeText(body.venue, 160),
          price: sanitizeText(body.price, 80),
          categorySlug: sanitizeText(body.categorySlug, 40),
          description: sanitizeText(body.description, 450),
          verifyUrl: validatePublicUrl(body.verifyUrl, 500) || '',
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json(
        {
          ok: res.ok,
          take: data.take || '',
          geminiDraft: data.geminiDraft || '',
          editedByClaude: Boolean(data.editedByClaude),
          factStatus: data.factStatus || 'unverified',
          factNotes: data.factNotes || '',
          editorialNotes: data.editorialNotes || '',
          sourceChecked: Boolean(data.sourceChecked),
          error: data.error,
        },
        res.ok ? 200 : 502
      )
    }

    if (action === 'send_push') {
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/send-push`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: body.role === 'reader' ? 'reader' : 'editor',
          title: sanitizeText(body.title, 100),
          body: sanitizeText(body.body, 240),
          url: sanitizeText(body.url, 200),
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json({ ok: res.ok, ...data }, res.ok ? 200 : 502)
    }

    if (action === 'ping_indexnow') {
      const staticUrls = ['/', '/events', '/join', '/submit', '/preferences', '/privacy', '/terms', '/sms-terms']
      const rows = await env.DB.prepare(
        `SELECT slug FROM events
          WHERE status = 'approved' AND publish_to_site = 1
          ORDER BY start_date DESC LIMIT 500`
      ).all()
      const eventUrls = (rows.results || []).map((r) => `/events/${r.slug}`)
      const result = await submitIndexNow([...staticUrls, ...eventUrls])
      return json(result, result.ok ? 200 : 502)
    }

    // -----------------------------------------------------------------------
    // Site Publish Switches & Configurable Pricing
    // -----------------------------------------------------------------------
    if (action === 'update_setting') {
      const key = String(body.key || '').trim()
      const rawVal = body.value
      let value = String(rawVal ?? '')
      if (
        key === 'publish_groups_directory' ||
        key === 'publish_business_directory' ||
        key === 'publish_advertise' ||
        key === 'facebook_auto_publish' ||
        key === 'instagram_auto_publish' ||
        key === 'threads_auto_publish' ||
        key === 'x_auto_publish' ||
        key === 'bluesky_auto_publish' ||
        key === 'pinterest_auto_publish' ||
        key === 'gbp_auto_publish' ||
        key === 'facebook_skip_alcohol' ||
        key === 'facebook_featured_only' ||
        key === 'auto_verify_publish' ||
        key === 'auto_freshness_check'
      ) {
        value = rawVal === true || rawVal === '1' || rawVal === 1 ? '1' : '0'
      } else if (key === 'issue_sponsor_price_cents' || key === 'featured_event_price_cents') {
        const cents = parseInt(String(rawVal || ''), 10)
        if (!Number.isFinite(cents) || cents < 500 || cents > 1000000) {
          return json({ error: 'Price must be between $5 and $10,000.' }, 400)
        }
        value = String(cents)
      } else {
        return json({ error: `Unsupported setting key: ${key}` }, 400)
      }

      await updateSiteSetting(env, key, value)

      if (value === '1') {
        if (key === 'publish_groups_directory') queueIndexNow(waitUntil, ['/groups', '/'])
        if (key === 'publish_business_directory') queueIndexNow(waitUntil, ['/directory', '/'])
        if (key === 'publish_advertise') queueIndexNow(waitUntil, ['/advertise'])
      }

      return json({ ok: true, key, value })
    }

    // -----------------------------------------------------------------------
    // Sanitized Auto-Verify + Auto-Publish Gate (on-demand run)
    // -----------------------------------------------------------------------
    if (action === 'run_auto_verify') {
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/auto-verify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          limit: Number(body.limit) || 6,
          forceEnableAutoPublish: body.forceEnableAutoPublish === true,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && Number(data.autoPublished) > 0) {
        queueIndexNow(waitUntil, ['/', '/events'])
      }
      return json(data, res.ok ? 200 : 502)
    }

    // -----------------------------------------------------------------------
    // Tiered Published-Event Freshness Checker (on-demand run)
    // -----------------------------------------------------------------------
    if (action === 'run_freshness_check') {
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/check-freshness`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          limit: Number(body.limit) || 10,
          forceAll: Boolean(body.forceAll),
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json(data, res.ok ? 200 : 502)
    }

    // -----------------------------------------------------------------------
    // 1-Click Weekly Thursday Lineup Auto-Picker (6-10 picks + Quick Hits)
    // -----------------------------------------------------------------------
    if (action === 'auto_pick_lineup') {
      const result = await pickWeeklyNewsletterLineup(env, {
        targetCount: Number(body.targetCount) || 8,
        apply: body.apply !== false,
      })
      return json({ ok: true, ...result })
    }

    // -----------------------------------------------------------------------
    // Newsletter Composer & One-Click Issue Send
    // -----------------------------------------------------------------------
    if (action === 'preview_newsletter' || action === 'send_newsletter') {
      const issueDate = parseIsoDate(body.issueDate) || getNextThursdayIso()
      const sentCountRow = await env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM issue_sends WHERE recipient_count > 0`
      ).first()
      const defaultIssueNum = (Number(sentCountRow && sentCountRow.cnt) || 0) + 1
      const issueNumber = Math.max(1, parseInt(String(body.issueNumber || defaultIssueNum), 10) || defaultIssueNum)

      const todayChicagoIso = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date())

      const evRows = await env.DB.prepare(
        `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                verify_url, image_url, description, sentinel_take, age_restricted, is_paid_featured
           FROM events
          WHERE status = 'approved'
            AND featured_in_newsletter = 1
            AND COALESCE(freshness_status, 'ok') NOT IN ('canceled', 'broken_link', 'sold_out', 'changed')
            AND start_date >= ?
          ORDER BY is_paid_featured DESC, start_date ASC, title ASC
          LIMIT 30`
      )
        .bind(todayChicagoIso)
        .all()
        .catch(() =>
          env.DB.prepare(
            `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                    verify_url, image_url, description, sentinel_take, age_restricted
               FROM events
              WHERE status = 'approved'
                AND featured_in_newsletter = 1
                AND start_date >= ?
              ORDER BY start_date ASC, title ASC
              LIMIT 30`
          )
            .bind(todayChicagoIso)
            .all()
        )

      let sponsorRow = null
      try {
        if (body.sponsorId && body.sponsorId !== 'house') {
          sponsorRow = await env.DB.prepare(
            `SELECT * FROM issue_sponsorships WHERE id = ? LIMIT 1`
          )
            .bind(String(body.sponsorId))
            .first()
        } else if (body.sponsorId !== 'house') {
          sponsorRow = await env.DB.prepare(
            `SELECT * FROM issue_sponsorships
              WHERE issue_date = ? AND slot_type = 'main_presented_by' AND status IN ('paid', 'comped')
              LIMIT 1`
          )
            .bind(issueDate)
            .first()
        }
      } catch (_err) {
        sponsorRow = null
      }

      const weatherLine = await fetchIndependenceWeekendWeather()

      const compiled = await buildNewsletterIssue({
        issueNumber,
        issueDate,
        subject: sanitizeText(body.subject || '', 160),
        previewText: sanitizeText(body.previewText || '', 240),
        introNote: sanitizeText(body.introNote || '', 2000, { allowNewlines: true }),
        weatherLine,
        events: evRows.results || [],
        sponsor: sponsorRow,
        signKey: env.ADMIN_API_KEY || '',
      })

      if (action === 'preview_newsletter') {
        const previewHtml = compiled.htmlBody
          .replaceAll('{{GREETING}}', 'Good morning, Fellow Citizens.')
          .replaceAll('{{EDITION_CITY_LABEL}}', 'Independence &amp; Eastern Jackson County')
          .replaceAll('{{UNSUBSCRIBE_TOKEN}}', 'preview')
          .replaceAll('{{{ pm:unsubscribe }}}', 'https://independencesentinel.com/preferences')
        return json({ ok: true, ...compiled, htmlBody: previewHtml })
      }

      // Send via Worker Postmark batch endpoint
      const testEmail = sanitizeText(body.testEmail || '', 160).toLowerCase()
      const dryRun = Boolean(body.dryRun)
      const sendPushNotification = !testEmail && Boolean(body.sendPushNotification)
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'

      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/send-issue`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          issueSlug: compiled.issueSlug,
          subject: compiled.subject,
          htmlBody: compiled.htmlBody,
          textBody: compiled.textBody,
          testEmail: testEmail || undefined,
          dryRun,
          sendPushNotification,
        }),
      })
      const data = await res.json().catch(() => ({}))

      // Save permanent web archive mirror (/issues/<slug>) and ping IndexNow on live send
      if (res.ok && !testEmail && !dryRun) {
        const eventsSnapshot = JSON.stringify(
          (evRows.results || []).map((e) => ({
            id: e.id,
            slug: e.slug,
            title: e.title,
            category_slug: e.category_slug,
            venue: e.venue,
          }))
        )
        const archiveHtml = compiled.htmlBody
          .replaceAll('{{GREETING}}', 'Good morning, Fellow Citizens.')
          .replaceAll('{{EDITION_CITY_LABEL}}', 'Independence &amp; Eastern Jackson County')
          .replaceAll('{{UNSUBSCRIBE_TOKEN}}', 'web-archive')
          .replaceAll('{{PREFERENCES_URL}}', 'https://independencesentinel.com/preferences')
          .replaceAll('{{{ pm:unsubscribe }}}', 'https://independencesentinel.com/preferences')
        await env.DB.prepare(
          `INSERT INTO published_issues
             (id, slug, issue_number, vol_label, issue_date, subject, preview_text, intro_note,
              weather_line, html_body, events_json, sponsor_name, recipient_count)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(slug) DO UPDATE SET
             subject = excluded.subject,
             preview_text = excluded.preview_text,
             intro_note = excluded.intro_note,
             weather_line = excluded.weather_line,
             html_body = excluded.html_body,
             events_json = excluded.events_json,
             sponsor_name = excluded.sponsor_name,
             recipient_count = excluded.recipient_count,
             sent_at = datetime('now')`
        )
          .bind(
            crypto.randomUUID(),
            compiled.issueSlug,
            compiled.issueNumber,
            compiled.volLabel,
            compiled.issueDate,
            compiled.subject,
            compiled.previewText,
            compiled.introNote.replaceAll('{{GREETING}}', 'Good morning, Fellow Citizens.'),
            compiled.weatherLine || null,
            archiveHtml,
            eventsSnapshot,
            (compiled.sponsor && compiled.sponsor.business_name) || null,
            Number(data.sentCount || 0)
          )
          .run()
          .catch((err) => console.error('published_issues archive error:', err))

        queueIndexNow(waitUntil, ['/', '/issues', `/issues/${compiled.issueSlug}`])
      }

      return json({ ok: res.ok, compiledMeta: { issueSlug: compiled.issueSlug, volLabel: compiled.volLabel, webArchiveUrl: compiled.webArchiveUrl }, ...data }, res.ok ? 200 : 502)
    }

    // -----------------------------------------------------------------------
    // Import Google Search Console / GA4 / Clarity Analytics Snapshots
    // -----------------------------------------------------------------------
    if (action === 'import_analytics') {
      const source = String(body.source || '').trim().toLowerCase()
      if (!['gsc', 'ga4', 'clarity'].includes(source)) {
        return json({ error: 'source must be gsc, ga4, or clarity.' }, 400)
      }
      const parsed = parseAnalyticsImport({
        source,
        periodLabel: sanitizeText(body.periodLabel || '', 120),
        csvText: typeof body.csvText === 'string' ? body.csvText.slice(0, 120000) : '',
        summaryOverrides: body.summaryOverrides && typeof body.summaryOverrides === 'object' ? body.summaryOverrides : undefined,
        notes: sanitizeText(body.notes || '', 400),
      })

      const id = crypto.randomUUID()
      await env.DB.prepare(
        `INSERT INTO analytics_snapshots
           (id, source, period_label, summary_json, top_queries_json, top_pages_json, notes, imported_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id,
          parsed.source,
          parsed.periodLabel,
          JSON.stringify(parsed.summary),
          JSON.stringify(parsed.topQueries),
          JSON.stringify(parsed.topPages),
          parsed.notes || null,
          reviewer
        )
        .run()

      return json({
        ok: true,
        id,
        source: parsed.source,
        summary: parsed.summary,
        queriesImported: parsed.topQueries.length,
        pagesImported: parsed.topPages.length,
      })
    }

    // -----------------------------------------------------------------------
    // Facebook Page Manual / Instant Publish
    // -----------------------------------------------------------------------
    if (action === 'publish_facebook') {
      const eventId = sanitizeText(body.eventId, 80)
      if (!eventId) return json({ error: 'eventId is required.' }, 400)
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/publish-facebook`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eventId,
          customMessage: body.customMessage ? sanitizeText(body.customMessage, 1000, { allowNewlines: true }) : undefined,
          force: Boolean(body.force),
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json(data, res.status)
    }

    if (action === 'publish_facebook_roundup') {
      const settings = await getSiteSettings(env)
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/publish-facebook-roundup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          customMessage: body.customMessage ? sanitizeText(body.customMessage, 1500, { allowNewlines: true }) : undefined,
          skipAlcohol: isSettingEnabled(settings, 'facebook_skip_alcohol'),
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json(data, res.status)
    }

    if (action === 'publish_social') {
      const eventId = sanitizeText(body.eventId, 80)
      if (!eventId) return json({ error: 'eventId is required.' }, 400)
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/publish-social`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eventId,
          platforms: body.platforms || body.platform || 'all',
          customMessage: body.customMessage ? sanitizeText(body.customMessage, 1500, { allowNewlines: true }) : undefined,
          force: Boolean(body.force),
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json(data, res.status)
    }

    if (action === 'publish_social_roundup') {
      const settings = await getSiteSettings(env)
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/publish-social-roundup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          platforms: body.platforms || body.platform || 'all',
          skipAlcohol: isSettingEnabled(settings, 'facebook_skip_alcohol'),
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json(data, res.status)
    }

    if (action === 'post_social_event_update') {
      const eventId = sanitizeText(body.eventId || '', 100)
      if (!eventId) return json({ error: 'eventId is required.' }, 400)
      const workerUrl =
        env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
      const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/social-event-update`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.ADMIN_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eventId,
          mode: 'confirmed_editor',
          statusHint: body.statusHint ? sanitizeText(body.statusHint, 40) : undefined,
          customMessage: body.customMessage ? sanitizeText(body.customMessage, 1000, { allowNewlines: true }) : undefined,
          alsoPostStandaloneFb: Boolean(body.alsoPostStandaloneFb),
        }),
      })
      const data = await res.json().catch(() => ({}))
      return json(data, res.status)
    }

    if (action === 'reset_freshness_ok') {
      const eventId = sanitizeText(body.id || body.eventId || '', 100)
      if (!eventId) return json({ error: 'event id is required.' }, 400)
      await env.DB.prepare(
        `UPDATE events
            SET freshness_status = 'ok',
                freshness_notes = 'Manually verified by editor.',
                last_freshness_check_at = datetime('now'),
                updated_at = datetime('now')
          WHERE id = ?`
      )
        .bind(eventId)
        .run()
      return json({ ok: true, id: eventId, freshness_status: 'ok' })
    }

    // -----------------------------------------------------------------------
    // Community Groups & Clubs CRUD
    // -----------------------------------------------------------------------
    if (action === 'save_group') {
      const id = sanitizeText(body.id || '', 80) || crypto.randomUUID()
      const name = sanitizeText(body.name, 140)
      if (!name) return json({ error: 'Group name is required.' }, 400)
      const category = VALID_GROUP_CATS.has(body.category) ? body.category : 'civic'
      const city = sanitizeText(body.city || 'Independence', 80) || 'Independence'
      const meetingSchedule = sanitizeText(body.meetingSchedule || '', 160)
      const location = sanitizeText(body.location || '', 180)
      const contactEmail = sanitizeText(body.contactEmail || '', 160).toLowerCase()
      const website = body.website ? validatePublicUrl(body.website, 400) : null
      const description = sanitizeText(body.description || '', 600, { allowNewlines: true })
      const active = body.active === false || body.active === 0 ? 0 : 1
      const slug = `${slugifyBase(name)}-${id.slice(0, 6)}`

      const existing = await env.DB.prepare(`SELECT id, slug FROM groups_and_clubs WHERE id = ? LIMIT 1`)
        .bind(id)
        .first()

      if (existing) {
        await env.DB.prepare(
          `UPDATE groups_and_clubs
              SET name = ?, category = ?, city = ?, meeting_schedule = ?, location = ?,
                  contact_email = ?, website = ?, description = ?, active = ?,
                  verified_by = ?, verified_at = ?, updated_at = datetime('now')
            WHERE id = ?`
        )
          .bind(
            name,
            category,
            city,
            meetingSchedule || null,
            location || null,
            contactEmail || null,
            website || null,
            description || null,
            active,
            reviewer,
            now,
            id
          )
          .run()
      } else {
        await env.DB.prepare(
          `INSERT INTO groups_and_clubs
             (id, name, slug, category, city, meeting_schedule, location, contact_email,
              website, description, verified_by, verified_at, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            name,
            slug,
            category,
            city,
            meetingSchedule || null,
            location || null,
            contactEmail || null,
            website || null,
            description || null,
            reviewer,
            now,
            active
          )
          .run()
      }

      const settings = await getSiteSettings(env)
      if (isSettingEnabled(settings, 'publish_groups_directory')) {
        queueIndexNow(waitUntil, ['/groups'])
      }
      return json({ ok: true, id })
    }

    if (action === 'delete_group') {
      const id = sanitizeText(body.id, 80)
      if (!id) return json({ error: 'Group id is required.' }, 400)
      await env.DB.prepare(`DELETE FROM groups_and_clubs WHERE id = ?`).bind(id).run()
      return json({ ok: true, id })
    }

    // -----------------------------------------------------------------------
    // Local Business Directory CRUD
    // -----------------------------------------------------------------------
    if (action === 'save_directory_listing') {
      const id = sanitizeText(body.id || '', 80) || crypto.randomUUID()
      const name = sanitizeText(body.name, 140)
      if (!name) return json({ error: 'Business name is required.' }, 400)
      const category = VALID_DIR_CATS.has(body.category) ? body.category : 'other'
      const city = sanitizeText(body.city || 'Independence', 80) || 'Independence'
      const tier = ['verified', 'enhanced', 'sponsor'].includes(body.tier) ? body.tier : 'verified'
      const address = sanitizeText(body.address || '', 200)
      const phone = sanitizeText(body.phone || '', 40)
      const website = body.website ? validatePublicUrl(body.website, 400) : null
      const description = sanitizeText(body.description || '', 700, { allowNewlines: true })
      const hours = sanitizeText(body.hours || '', 160)
      const rawImg = body.imageUrl ? validateEventImageUrl(body.imageUrl) : null
      const imageUrl = rawImg ? await mirrorImageToR2(rawImg, `dir-${slugifyBase(name)}`, env) : null
      const tagline = sanitizeText(body.tagline || '', 200)
      const featuredSponsor = body.featuredSponsor ? 1 : 0
      const isAlcoholBusiness = body.isAlcoholBusiness ? 1 : 0
      const active = body.active === false || body.active === 0 ? 0 : 1
      const slug = `${slugifyBase(name)}-${id.slice(0, 6)}`

      const existing = await env.DB.prepare(`SELECT id FROM directory_listings WHERE id = ? LIMIT 1`)
        .bind(id)
        .first()

      if (existing) {
        await env.DB.prepare(
          `UPDATE directory_listings
              SET name = ?, category = ?, city = ?, tier = ?, address = ?, phone = ?,
                  website = ?, description = ?, hours = ?, image_url = ?, tagline = ?,
                  featured_sponsor = ?, is_alcohol_business = ?, active = ?, updated_at = datetime('now')
            WHERE id = ?`
        )
          .bind(
            name,
            category,
            city,
            tier,
            address || null,
            phone || null,
            website || null,
            description || null,
            hours || null,
            imageUrl || null,
            tagline || null,
            featuredSponsor,
            isAlcoholBusiness,
            active,
            id
          )
          .run()
      } else {
        await env.DB.prepare(
          `INSERT INTO directory_listings
             (id, name, slug, category, city, tier, address, phone, website, description,
              hours, image_url, tagline, featured_sponsor, is_alcohol_business, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            name,
            slug,
            category,
            city,
            tier,
            address || null,
            phone || null,
            website || null,
            description || null,
            hours || null,
            imageUrl || null,
            tagline || null,
            featuredSponsor,
            isAlcoholBusiness,
            active
          )
          .run()
      }

      const settings = await getSiteSettings(env)
      if (isSettingEnabled(settings, 'publish_business_directory')) {
        queueIndexNow(waitUntil, ['/directory'])
      }
      return json({ ok: true, id })
    }

    if (action === 'delete_directory_listing') {
      const id = sanitizeText(body.id, 80)
      if (!id) return json({ error: 'Listing id is required.' }, 400)
      await env.DB.prepare(`DELETE FROM directory_listings WHERE id = ?`).bind(id).run()
      return json({ ok: true, id })
    }

    // -----------------------------------------------------------------------
    // Issue Sponsorships & Self-Serve Featured Event Order Management
    // -----------------------------------------------------------------------
    if (action === 'save_sponsorship') {
      const id = sanitizeText(body.id || '', 80) || crypto.randomUUID()
      const existing = await env.DB.prepare(`SELECT * FROM issue_sponsorships WHERE id = ? LIMIT 1`)
        .bind(id)
        .first()

      if (existing && body.statusOnly) {
        const nextStatus = ['pending', 'paid', 'comped', 'cancelled', 'refunded'].includes(body.status)
          ? body.status
          : existing.status
        await env.DB.prepare(
          `UPDATE issue_sponsorships SET status = ?, updated_at = datetime('now') WHERE id = ?`
        )
          .bind(nextStatus, id)
          .run()
        return json({ ok: true, id, status: nextStatus })
      }

      const issueDate = parseIsoDate(body.issueDate)
      const businessName = sanitizeText(body.businessName, 120)
      const contactEmail = sanitizeText(body.contactEmail || 'editor@independencesentinel.com', 160).toLowerCase()
      const website = validatePublicUrl(body.website, 400)
      const offerCopy = sanitizeText(body.offerCopy, 500)
      if (!issueDate || !businessName || !website || !offerCopy) {
        return json({ error: 'Thursday date, business name, website, and sponsor copy are required.' }, 400)
      }
      const status = ['pending', 'paid', 'comped', 'cancelled', 'refunded'].includes(body.status)
        ? body.status
        : 'comped'
      const rawImg = body.imageUrl ? validateEventImageUrl(body.imageUrl) : null
      const imageUrl = rawImg ? await mirrorImageToR2(rawImg, `sponsor-${slugifyBase(businessName)}`, env) : null
      const amountCents = Math.max(0, parseInt(String(body.amountCents ?? 0), 10) || 0)

      await env.DB.prepare(
        `INSERT INTO issue_sponsorships
           (id, issue_date, slot_type, business_name, contact_name, contact_email, website,
            address, offer_copy, image_url, disclosure_text, is_house_business, is_alcohol_business,
            amount_cents, status)
         VALUES (?, ?, 'main_presented_by', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id,
          issueDate,
          businessName,
          sanitizeText(body.contactName || '', 100) || null,
          contactEmail,
          website,
          sanitizeText(body.address || '', 160) || null,
          offerCopy,
          imageUrl || null,
          sanitizeText(body.disclosureText || '', 300) || null,
          body.isHouseBusiness ? 1 : 0,
          body.isAlcoholBusiness ? 1 : 0,
          amountCents,
          status
        )
        .run()

      return json({ ok: true, id, status })
    }

    if (action === 'update_featured_order') {
      const id = sanitizeText(body.id, 80)
      const order = await env.DB.prepare(`SELECT * FROM featured_event_orders WHERE id = ? LIMIT 1`)
        .bind(id)
        .first()
      if (!order) return json({ error: 'Featured order not found.' }, 404)

      const nextStatus = ['pending', 'paid', 'approved', 'refunded', 'rejected'].includes(body.status)
        ? body.status
        : order.status

      let eventId = order.event_id
      let slug = null

      if (nextStatus === 'approved') {
        if (eventId) {
          const ev = await env.DB.prepare(`SELECT slug FROM events WHERE id = ? LIMIT 1`).bind(eventId).first()
          slug = ev && ev.slug
          await env.DB.prepare(
            `UPDATE events
                SET status = 'approved', publish_to_site = 1, featured_in_newsletter = 1,
                    is_paid_featured = 1, verified_by = ?, verified_at = ?, updated_at = datetime('now')
              WHERE id = ?`
          )
            .bind(reviewer, now, eventId)
            .run()
        } else {
          eventId = crypto.randomUUID()
          slug = makeSlug(order.title, order.start_date, eventId.slice(0, 6))
          const rawImg =
            validateEventImageUrl(order.image_url) ||
            (await extractEventImageFromUrl(order.verify_url).catch(() => null))
          const mirrored = rawImg ? await mirrorImageToR2(rawImg, slug, env).catch(() => rawImg) : null
          const dedupeKey = `paid|${slugifyBase(order.title)}|${order.start_date}|${eventId.slice(0, 6)}`
          await env.DB.prepare(
            `INSERT INTO events
               (id, slug, title, start_date, date_display, venue, price, category_slug,
                verify_url, image_url, description, source_type, source_name, dedupe_key,
                status, publish_to_site, featured_in_newsletter, is_paid_featured, age_restricted,
                verified_by, verified_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submission', 'Paid Featured Event (Stripe)', ?,
                     'approved', 1, 1, 1, ?, ?, ?)`
          )
            .bind(
              eventId,
              slug,
              order.title,
              order.start_date,
              order.date_display,
              order.venue,
              order.price || 'Check venue',
              order.category_slug || 'community',
              order.verify_url,
              mirrored || null,
              order.description || '',
              dedupeKey,
              order.age_restricted ? 1 : 0,
              reviewer,
              now
            )
            .run()
        }
        if (slug) {
          queueIndexNow(waitUntil, ['/', '/events', `/events/${slug}`])
          queueAutoFacebookPublish(waitUntil, env, eventId, Boolean(order.age_restricted))
        }
      }

      await env.DB.prepare(
        `UPDATE featured_event_orders
            SET status = ?, event_id = ?, updated_at = datetime('now')
          WHERE id = ?`
      )
        .bind(nextStatus, eventId || null, id)
        .run()

      return json({ ok: true, id, status: nextStatus, eventId })
    }

    return json({ error: `Unknown action: ${action}` }, 400)
  } catch (err) {
    console.error('POST /api/admin error:', err)
    return json({ error: 'Admin action failed.' }, 500)
  }
}

function queueIndexNow(waitUntil, urls) {
  const promise = submitIndexNow(urls).catch((err) => {
    console.error('IndexNow background ping error:', err)
  })
  if (typeof waitUntil === 'function') {
    waitUntil(promise)
  }
}

function queueAutoFacebookPublish(waitUntil, env, eventId, isAgeRestricted) {
  if (!eventId || !env || !env.ADMIN_API_KEY) return
  const workerUrl =
    env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
  const promise = (async () => {
    const settings = await getSiteSettings(env)
    const channelMap = [
      ['facebook', 'facebook_auto_publish'],
      ['instagram', 'instagram_auto_publish'],
      ['threads', 'threads_auto_publish'],
      ['x', 'x_auto_publish'],
      ['bluesky', 'bluesky_auto_publish'],
      ['pinterest', 'pinterest_auto_publish'],
      ['gbp', 'gbp_auto_publish'],
    ]
    const enabledPlatforms = channelMap
      .filter(([, key]) => isSettingEnabled(settings, key))
      .map(([platform]) => platform)
    if (enabledPlatforms.length === 0) return

    if (isAgeRestricted && isSettingEnabled(settings, 'facebook_skip_alcohol')) return
    if (env.DB) {
      const ev = await env.DB.prepare(
        `SELECT featured_in_newsletter, age_restricted FROM events WHERE id = ? LIMIT 1`
      )
        .bind(eventId)
        .first()
        .catch(() => null)
      if (!ev) return
      if (ev.age_restricted && isSettingEnabled(settings, 'facebook_skip_alcohol')) return
      if (isSettingEnabled(settings, 'facebook_featured_only') && !ev.featured_in_newsletter) return
    }
    await fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/publish-social`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.ADMIN_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ eventId, platforms: enabledPlatforms }),
    })
  })().catch((err) => {
    console.error('Multi-channel social auto-publish background error:', err)
  })
  if (typeof waitUntil === 'function') {
    waitUntil(promise)
  }
}

function parseIsoDate(raw) {
  const s = String(raw || '').trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}

function slugifyBase(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

function makeSlug(title, startDate, suffix) {
  return `${slugifyBase(title)}-${startDate}-${suffix}`
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
