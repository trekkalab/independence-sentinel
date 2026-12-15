/**
 * Cloudflare Pages Function: POST /api/stripe-webhook
 *
 * Verifies Stripe-Signature HMAC-SHA256 using Web Crypto API (zero Node dependencies),
 * marks paid Issue Sponsorships and Self-Serve Featured Event Orders in D1,
 * queues paid featured events for quick editor verification (marked is_paid_featured = 1),
 * and notifies editors via Web Push.
 */

import { mirrorImageToR2 } from '../lib/mirror-image.js'
import { extractEventImageFromUrl, validateEventImageUrl } from '../lib/extract-image.js'

const REPLAY_TOLERANCE_SECONDS = 300

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.DB) return json({ error: 'Database unavailable.' }, 503)

  const webhookSecret = String(env.STRIPE_WEBHOOK_SECRET || '').trim()
  if (!webhookSecret) {
    return json({ error: 'STRIPE_WEBHOOK_SECRET is not configured.' }, 503)
  }

  const sigHeader = request.headers.get('Stripe-Signature') || ''
  const rawBody = await request.text()

  const valid = await verifyStripeSignature(rawBody, sigHeader, webhookSecret)
  if (!valid) {
    return json({ error: 'Invalid Stripe signature.' }, 400)
  }

  let event
  try {
    event = JSON.parse(rawBody)
  } catch {
    return json({ error: 'Invalid JSON payload.' }, 400)
  }

  try {
    // Replay idempotency: skip already-processed Stripe event IDs
    const stripeEventId = String(event.id || '').trim().slice(0, 120)
    if (stripeEventId) {
      const inserted = await env.DB.prepare(
        `INSERT OR IGNORE INTO stripe_webhook_events (event_id, event_type) VALUES (?, ?)`
      )
        .bind(stripeEventId, String(event.type || '').slice(0, 80))
        .run()
        .catch(() => null)
      if (inserted && inserted.meta && inserted.meta.changes === 0) {
        return json({ ok: true, duplicate: true, eventId: stripeEventId })
      }
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data && event.data.object
      if (!session) return json({ ok: true, ignored: true })

      // Never fulfill unpaid or async-pending checkout sessions
      if (session.payment_status !== 'paid') {
        return json({ ok: true, ignored: true, reason: 'payment_not_paid' })
      }

      const meta = session.metadata || {}
      const orderType = String(meta.order_type || '')
      const orderId = String(meta.order_id || '')
      const sessionId = String(session.id || '')
      const paymentIntentId = String(session.payment_intent || '')

      if (orderType === 'issue_sponsorship' && orderId) {
        const existing = await env.DB.prepare(
          `SELECT id, business_name, issue_date, amount_cents, stripe_checkout_session_id, status
             FROM issue_sponsorships
            WHERE id = ?
            LIMIT 1`
        )
          .bind(orderId)
          .first()

        if (!existing) return json({ ok: true, ignored: true })
        if (
          existing.stripe_checkout_session_id &&
          sessionId &&
          existing.stripe_checkout_session_id !== sessionId
        ) {
          return json({ error: 'Checkout session mismatch.' }, 400)
        }
        if (existing.status === 'paid') {
          return json({ ok: true, alreadyPaid: true, orderId })
        }

        await env.DB.prepare(
          `UPDATE issue_sponsorships
              SET status = 'paid',
                  stripe_payment_intent_id = ?,
                  updated_at = datetime('now')
            WHERE id = ?`
        )
          .bind(paymentIntentId || null, orderId)
          .run()

        queueEditorPush(
          waitUntil,
          env,
          'Paid Issue Sponsor Booked!',
          `${existing.business_name} booked ${existing.issue_date} ($${((existing.amount_cents || 0) / 100).toFixed(0)}).`,
          '/editor'
        )
        return json({ ok: true, handled: 'issue_sponsorship', orderId })
      }

      if (orderType === 'featured_event' && orderId) {
        const order = await env.DB.prepare(
          `SELECT * FROM featured_event_orders WHERE id = ? LIMIT 1`
        )
          .bind(orderId)
          .first()

        if (!order) return json({ ok: true, ignored: true })
        if (
          order.stripe_checkout_session_id &&
          sessionId &&
          order.stripe_checkout_session_id !== sessionId
        ) {
          return json({ error: 'Checkout session mismatch.' }, 400)
        }
        if (order.status === 'paid') {
          return json({ ok: true, alreadyPaid: true, orderId, eventId: order.event_id })
        }

        let eventId = order.event_id
        if (!eventId) {
          eventId = crypto.randomUUID()
          const baseSlug = String(order.title || 'event')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60)
          const slug = `${baseSlug}-${order.start_date}-${eventId.slice(0, 6)}`
          const rawImg =
            validateEventImageUrl(order.image_url) ||
            (await extractEventImageFromUrl(order.verify_url).catch(() => null))
          const mirroredImg = rawImg ? await mirrorImageToR2(rawImg, slug, env).catch(() => rawImg) : null
          const dedupeKey = `paid|${baseSlug}|${order.start_date}|${eventId.slice(0, 6)}`

          await env.DB.prepare(
            `INSERT INTO events
               (id, slug, title, start_date, date_display, venue, price, category_slug,
                verify_url, image_url, description, source_type, source_name, dedupe_key,
                status, publish_to_site, featured_in_newsletter, is_paid_featured, age_restricted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submission', 'Paid Featured Event (Stripe)', ?,
                     'pending', 0, 1, 1, ?)`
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
              mirroredImg || null,
              order.description || '',
              dedupeKey,
              order.age_restricted ? 1 : 0
            )
            .run()
        }

        await env.DB.prepare(
          `UPDATE featured_event_orders
              SET status = 'paid',
                  event_id = ?,
                  stripe_payment_intent_id = ?,
                  updated_at = datetime('now')
            WHERE id = ?`
        )
          .bind(eventId, paymentIntentId || null, orderId)
          .run()

        queueEditorPush(
          waitUntil,
          env,
          'Paid Featured Event Ready for Review',
          `"${order.title}" ($${((order.amount_cents || 0) / 100).toFixed(0)}) is queued in /editor.`,
          '/editor'
        )
        return json({ ok: true, handled: 'featured_event', orderId, eventId })
      }
    }

    if (event.type === 'charge.refunded') {
      const charge = event.data && event.data.object
      const pi = String((charge && charge.payment_intent) || '')
      if (pi) {
        await env.DB.prepare(
          `UPDATE issue_sponsorships SET status = 'refunded', updated_at = datetime('now') WHERE stripe_payment_intent_id = ?`
        )
          .bind(pi)
          .run()
        await env.DB.prepare(
          `UPDATE featured_event_orders SET status = 'refunded', updated_at = datetime('now') WHERE stripe_payment_intent_id = ?`
        )
          .bind(pi)
          .run()
      }
      return json({ ok: true, handled: 'charge.refunded' })
    }

    return json({ ok: true, ignored: event.type })
  } catch (err) {
    console.error('Stripe webhook handler error:', err)
    return json({ error: 'Webhook processing error.' }, 500)
  }
}

async function verifyStripeSignature(payload, sigHeader, secret) {
  const parts = {}
  for (const piece of String(sigHeader || '').split(',')) {
    const [k, v] = piece.split('=')
    if (k && v) {
      if (!parts[k.trim()]) parts[k.trim()] = []
      parts[k.trim()].push(v.trim())
    }
  }
  const timestamp = Number((parts.t && parts.t[0]) || 0)
  const v1Sigs = parts.v1 || []
  if (!timestamp || v1Sigs.length === 0) return false

  const nowSec = Math.floor(Date.now() / 1000)
  if (Math.abs(nowSec - timestamp) > REPLAY_TOLERANCE_SECONDS) return false

  const signedPayload = `${timestamp}.${payload}`
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(signedPayload))
  const expectedHex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

  return v1Sigs.some((sig) => timingSafeEqualHex(sig, expectedHex))
}

function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

function queueEditorPush(waitUntil, env, title, body, url) {
  if (!env.ADMIN_API_KEY) return
  const workerUrl =
    env.WORKER_URL || 'https://independence-sentinel-mailer.1-travis-personal-projects.workers.dev'
  const promise = fetch(`${workerUrl.replace(/\/$/, '')}/api/admin/send-push`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.ADMIN_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role: 'editor', title, body, url }),
  }).catch(() => {})
  if (typeof waitUntil === 'function') waitUntil(promise)
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
