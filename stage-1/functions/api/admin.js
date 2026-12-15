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
import {
  verifyAdminApiKey,
  createAdminSessionToken,
  isAdminRequestAuthorized,
  buildSessionCookieHeader,
  buildClearSessionCookieHeader,
} from '../lib/admin-auth.js'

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

    const [subCounts, smsCount, issues, submissions, events, inbound, sourcesPayload] = await Promise.all([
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
                verified_by, verified_at, created_at
           FROM events
          ORDER BY CASE status WHEN 'quarantined' THEN 0 WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END,
                   start_date ASC
          LIMIT 200`
      ).all(),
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
    ])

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
        'Every other hour daytime — 7 AM to 9 PM CST (8 AM to 10 PM CDT)',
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
  if (action === 'login') {
    const ok = await verifyAdminApiKey(body.apiKey, env)
    if (!ok) {
      return json({ error: 'Invalid Editor Key.' }, 401)
    }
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

  // Session logout: clear HttpOnly cookie immediately
  if (action === 'logout') {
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
