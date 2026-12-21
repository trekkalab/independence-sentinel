/**
 * The Independence Sentinel — Stage 1 Postmark Broadcast Worker
 *
 * Routes:
 *   GET/POST /unsubscribe?token=...           RFC 8058 one-click unsubscribe
 *   POST     /api/webhooks/postmark           Postmark Open / Click / Bounce / Spam / SubscriptionChange webhooks
 *   POST     /api/webhooks/postmark/inbound   Postmark Inbound webhook (events@independencesentinel.com & replies)
 *   POST     /api/admin/send-issue            Send an issue via Postmark /email/batch (supports dryRun & testEmail)
 *   GET      /api/admin/stats                 Subscriber count + per-issue unique open rate (Stage 1 40%+ gate)
 *   GET      /api/admin/submissions           List inbound event tips & replies received via Postmark Inbound
 */

import { runEventGatherer, draftSentinelTake, INDEPENDENCE_SOURCES, type GatherSummary } from './gatherer'
import { runAutoVerifyPendingEvents } from './verifier'
import { runPublishedEventFreshnessCheck } from './freshness'
import { sendPushToRole } from './webpush'
import { getChicagoClock, runAutoThursdayNewsletter } from './auto-newsletter'
import { runSocialDrip } from './social-drip'
import {
  isFacebookConfigured,
  publishEventToFacebook,
  publishWeeklyRoundupToFacebook,
  type EventForFacebook,
} from './facebook'
import {
  ALL_SOCIAL_PLATFORMS,
  getAllSocialStatuses,
  publishEventToChannel,
  publishRoundupToChannels,
  postEventUpdateToSocial,
  type SocialPlatform,
} from './social-channels'
import { constantTimeSecretEqual } from './safe-fetch'

interface Env {
  DB: D1Database
  POSTMARK_SERVER_TOKEN: string
  POSTMARK_MESSAGE_STREAM: string
  FROM_EMAIL: string
  INBOUND_ALLOWED_RECIPIENT?: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  SITE_URL: string
  ADMIN_API_KEY: string
  POSTMARK_WEBHOOK_SECRET?: string
  GEMINI_API_KEY?: string
  ANTHROPIC_API_KEY?: string
  FACEBOOK_PAGE_ID?: string
  FACEBOOK_PAGE_ACCESS_TOKEN?: string
  INSTAGRAM_ACCOUNT_ID?: string
  THREADS_USER_ID?: string
  THREADS_ACCESS_TOKEN?: string
  X_API_KEY?: string
  X_API_SECRET?: string
  X_ACCESS_TOKEN?: string
  X_ACCESS_TOKEN_SECRET?: string
  BLUESKY_HANDLE?: string
  BLUESKY_APP_PASSWORD?: string
  PINTEREST_ACCESS_TOKEN?: string
  PINTEREST_BOARD_ID?: string
  GBP_ACCOUNT_ID?: string
  GBP_LOCATION_ID?: string
  GBP_CLIENT_ID?: string
  GBP_CLIENT_SECRET?: string
  GBP_REFRESH_TOKEN?: string
}

interface SendIssuePayload {
  issueSlug: string
  subject: string
  htmlBody: string
  textBody?: string
  testEmail?: string
  dryRun?: boolean
  sendPushNotification?: boolean
}

const POSTMARK_BATCH_URL = 'https://api.postmarkapp.com/email/batch'
const POSTMARK_BATCH_SIZE = 500

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    try {
      if (url.pathname === '/unsubscribe') {
        return handleUnsubscribe(request, url, env)
      }

      if (url.pathname === '/api/webhooks/postmark' && request.method === 'POST') {
        return handlePostmarkWebhook(request, url, env)
      }

      if (url.pathname === '/api/webhooks/postmark/inbound' && request.method === 'POST') {
        return handlePostmarkInbound(request, url, env)
      }

      if (url.pathname === '/api/admin/send-issue' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        return handleSendIssue(request, env)
      }

      if (url.pathname === '/api/admin/stats' && request.method === 'GET') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        return handleStats(env)
      }

      if (url.pathname === '/api/admin/submissions' && request.method === 'GET') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        return handleListSubmissions(url, env)
      }

      if (url.pathname === '/api/admin/sources' && request.method === 'GET') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        return json({
          ok: true,
          schedule: 'Every other hour daytime — 8 AM to 8 PM CST (9 AM to 9 PM CDT)',
          cron: '0 0,2,14,16,18,20,22 * * *',
          sources: INDEPENDENCE_SOURCES,
        })
      }

      if (url.pathname === '/api/admin/gather-events' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const summary = await runEventGatherer(env.DB, {
          geminiApiKey: env.GEMINI_API_KEY,
          anthropicApiKey: env.ANTHROPIC_API_KEY,
        })
        return json({ ok: true, ...summary })
      }

      if (url.pathname === '/api/admin/draft-take' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = (await request.json()) as Record<string, any>
        const result = await draftSentinelTake(
          {
            title: String(payload.title || ''),
            startDate: String(payload.startDate || ''),
            dateDisplay: String(payload.dateDisplay || ''),
            venue: String(payload.venue || ''),
            price: String(payload.price || ''),
            categorySlug: String(payload.categorySlug || ''),
            description: String(payload.description || ''),
            verifyUrl: String(payload.verifyUrl || ''),
          },
          {
            geminiApiKey: env.GEMINI_API_KEY,
            anthropicApiKey: env.ANTHROPIC_API_KEY,
          }
        )
        return json({ ok: true, ...result })
      }

      if (url.pathname === '/api/admin/send-push' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = (await request.json()) as Record<string, any>
        const role = payload.role === 'reader' ? 'reader' : 'editor'
        const title = String(payload.title || 'The Independence Sentinel').slice(0, 100)
        const body = String(payload.body || 'New update on The Independence Sentinel.').slice(0, 240)
        const targetUrl = String(payload.url || (role === 'editor' ? '/editor' : '/events')).slice(0, 200)
        const result = await sendPushToRole(env, role, {
          title,
          body,
          url: targetUrl,
          tag: role === 'editor' ? 'sentinel-editor-test' : 'sentinel-reader-alert',
        })
        return json({ ok: true, role, ...result })
      }

      if (url.pathname === '/api/admin/facebook-status' && request.method === 'GET') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const pageId = (env.FACEBOOK_PAGE_ID || '').trim()
        const masked = pageId ? `${pageId.slice(0, 4)}…${pageId.slice(-4)}` : null
        return json({
          ok: true,
          configured: isFacebookConfigured(env),
          pageIdMasked: masked,
        })
      }

      if (url.pathname === '/api/admin/publish-facebook' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = (await request.json()) as Record<string, any>
        const eventId = String(payload.eventId || '').trim()
        if (!eventId) {
          return json({ error: 'eventId is required.' }, 400)
        }
        const ev = await env.DB.prepare(
          `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                  image_url, description, sentinel_take, age_restricted, featured_in_newsletter, fb_post_id
             FROM events
            WHERE id = ?
            LIMIT 1`
        )
          .bind(eventId)
          .first<EventForFacebook>()
        if (!ev) {
          return json({ error: 'Event not found.' }, 404)
        }
        const result = await publishEventToFacebook(env, ev, {
          customMessage: typeof payload.customMessage === 'string' ? payload.customMessage : undefined,
          force: Boolean(payload.force),
        })
        return json(result, result.ok ? 200 : result.configured ? 502 : 400)
      }

      if (url.pathname === '/api/admin/publish-facebook-roundup' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = ((await request.json().catch(() => ({}))) || {}) as Record<string, any>
        const result = await publishWeeklyRoundupToFacebook(env, {
          customMessage: typeof payload.customMessage === 'string' ? payload.customMessage : undefined,
          skipAlcohol: payload.skipAlcohol !== false,
        })
        return json(result, result.ok ? 200 : result.configured ? 502 : 400)
      }

      if (url.pathname === '/api/admin/social-status' && request.method === 'GET') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const channels = await getAllSocialStatuses(env)
        return json({ ok: true, channels })
      }

      if (url.pathname === '/api/admin/publish-social' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = ((await request.json().catch(() => ({}))) || {}) as Record<string, any>
        const eventId = String(payload.eventId || '').trim()
        if (!eventId) return json({ error: 'eventId is required.' }, 400)

        const ev = await env.DB.prepare(
          `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                  image_url, description, sentinel_take, age_restricted, featured_in_newsletter, fb_post_id
             FROM events
            WHERE id = ?
            LIMIT 1`
        )
          .bind(eventId)
          .first<EventForFacebook>()
        if (!ev) return json({ error: 'Event not found.' }, 404)

        const validSet = new Set<string>(ALL_SOCIAL_PLATFORMS)
        let targetPlatforms: SocialPlatform[] = []
        if (payload.platforms === 'all' || payload.platform === 'all') {
          const statuses = await getAllSocialStatuses(env)
          targetPlatforms = statuses.filter((s) => s.configured).map((s) => s.platform)
        } else if (Array.isArray(payload.platforms)) {
          targetPlatforms = payload.platforms.filter((p: any) => validSet.has(String(p))) as SocialPlatform[]
        } else if (typeof payload.platform === 'string' && validSet.has(payload.platform)) {
          targetPlatforms = [payload.platform as SocialPlatform]
        }
        if (targetPlatforms.length === 0) {
          return json({ ok: false, error: 'No configured target social platforms selected.', results: [] }, 400)
        }

        const results = []
        for (const platform of targetPlatforms) {
          const r = await publishEventToChannel(env, ev, platform, {
            force: Boolean(payload.force),
            customMessage: typeof payload.customMessage === 'string' ? payload.customMessage : undefined,
          })
          results.push(r)
        }
        const anyOk = results.some((r) => r.ok)
        return json({ ok: anyOk, results }, anyOk ? 200 : 400)
      }

      if (url.pathname === '/api/admin/publish-social-roundup' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = ((await request.json().catch(() => ({}))) || {}) as Record<string, any>
        const validSet = new Set<string>(ALL_SOCIAL_PLATFORMS)
        let targetPlatforms: SocialPlatform[] = []
        if (payload.platforms === 'all' || payload.platform === 'all') {
          const statuses = await getAllSocialStatuses(env)
          targetPlatforms = statuses.filter((s) => s.configured).map((s) => s.platform)
        } else if (Array.isArray(payload.platforms)) {
          targetPlatforms = payload.platforms.filter((p: any) => validSet.has(String(p))) as SocialPlatform[]
        } else if (typeof payload.platform === 'string' && validSet.has(payload.platform)) {
          targetPlatforms = [payload.platform as SocialPlatform]
        }
        if (targetPlatforms.length === 0) {
          return json({ ok: false, error: 'No configured social channels available yet.', results: [] }, 400)
        }

        const out = await publishRoundupToChannels(env, targetPlatforms, {
          skipAlcohol: payload.skipAlcohol !== false,
        })
        return json(out, out.ok ? 200 : 400)
      }

      if (url.pathname === '/api/admin/social-event-update' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = ((await request.json().catch(() => ({}))) || {}) as Record<string, any>
        const eventId = String(payload.eventId || '').trim()
        if (!eventId) {
          return json({ error: 'eventId is required' }, 400)
        }
        const out = await postEventUpdateToSocial(env, {
          eventId,
          mode: payload.mode === 'auto_cautious' ? 'auto_cautious' : 'confirmed_editor',
          statusHint: payload.statusHint ? String(payload.statusHint) : undefined,
          customMessage: payload.customMessage ? String(payload.customMessage) : undefined,
          alsoPostStandaloneFb: payload.alsoPostStandaloneFb === true,
        })
        return json(out, out.ok ? 200 : 400)
      }

      if (url.pathname === '/api/admin/auto-verify' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = ((await request.json().catch(() => ({}))) || {}) as Record<string, any>
        const summary = await runAutoVerifyPendingEvents(
          env.DB,
          { geminiApiKey: env.GEMINI_API_KEY, anthropicApiKey: env.ANTHROPIC_API_KEY },
          {
            limit: Number(payload.limit) || 6,
            forceEnableAutoPublish: payload.forceEnableAutoPublish === true,
          }
        )
        return json({ ok: true, ...summary })
      }

      if (url.pathname === '/api/admin/check-freshness' && request.method === 'POST') {
        if (!(await isAdminAuthorized(request, env))) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = ((await request.json().catch(() => ({}))) || {}) as Record<string, any>
        const summary = await runPublishedEventFreshnessCheck(env.DB, {
          limit: Number(payload.limit) || 10,
          forceAll: Boolean(payload.forceAll),
        })
        return json({ ok: true, ...summary })
      }

      return json({ error: 'Not found' }, 404)
    } catch (err) {
      console.error('Worker error:', err)
      return json({ error: 'Internal server error' }, 500)
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        try {
          const clock = getChicagoClock()
          const canSendPush = clock.hour >= 8

          const summary = await runEventGatherer(env.DB, {
            geminiApiKey: env.GEMINI_API_KEY,
            anthropicApiKey: env.ANTHROPIC_API_KEY,
          })
          console.log('Scheduled gatherer complete:', JSON.stringify({
            sourcesScanned: summary.sourcesScanned,
            insertedCount: summary.insertedCount,
            skippedCount: summary.skippedCount,
          }))

          // Run Sanitized Auto-Verify & Auto-Publish Gate on pending events
          const verifySummary = await runAutoVerifyPendingEvents(
            env.DB,
            { geminiApiKey: env.GEMINI_API_KEY, anthropicApiKey: env.ANTHROPIC_API_KEY },
            { limit: 6 }
          ).catch((err) => {
            console.error('Scheduled auto-verify failed:', err)
            return null
          })
          if (verifySummary) {
            console.log('Scheduled auto-verify complete:', JSON.stringify({
              checked: verifySummary.checked,
              autoPublished: verifySummary.autoPublished,
              quarantined: verifySummary.quarantined,
              leftPending: verifySummary.leftPending,
            }))
          }

          if (canSendPush && verifySummary && verifySummary.quarantined > 0) {
            await sendPushToRole(env, 'editor', {
              title: `Sentinel Security Quarantine (${verifySummary.quarantined})`,
              body: `${verifySummary.quarantined} event(s) flagged for Quarantined (Manual Only) review.`,
              url: '/editor',
              tag: 'sentinel-quarantine-alert',
            }).catch(() => {})
          }

          if (canSendPush && summary.insertedCount > 0) {
            await notifyEditorOfNewEvents(summary, env)
          }

          // Run Tiered Published-Event Freshness Checker (if enabled, default ON)
          const freshSetting = await env.DB.prepare(
            `SELECT value FROM site_settings WHERE key = 'auto_freshness_check' LIMIT 1`
          )
            .first<{ value: string }>()
            .catch(() => null)
          if (!freshSetting || freshSetting.value !== '0') {
            const freshSummary = await runPublishedEventFreshnessCheck(env.DB, { limit: 8 }).catch((err) => {
              console.error('Scheduled freshness check failed:', err)
              return null
            })
            if (freshSummary && freshSummary.flaggedItems.length > 0) {
              for (const item of freshSummary.flaggedItems) {
                if (item.status === 'canceled' || item.status === 'sold_out') {
                  await postEventUpdateToSocial(env, {
                    eventId: item.id,
                    mode: 'auto_cautious',
                    statusHint: item.status,
                  }).catch((err) => console.error('Auto social change notice failed:', err))
                }
              }

              if (canSendPush) {
                const first = freshSummary.flaggedItems[0]
                await sendPushToRole(env, 'editor', {
                  title: `Published Event Changed (${freshSummary.flaggedItems.length})`,
                  body: `${first.title}: ${first.status.replace('_', ' ')} — blocked from future posts & heads-up commented on FB/IG.`,
                  url: '/editor',
                  tag: 'sentinel-freshness-alert',
                }).catch(() => {})
              }
            }
          }

          // Automatic Thursday 8:00 AM America/Chicago Newsletter (DST-safe, double-send guarded)
          const autoNews = await runAutoThursdayNewsletter(env).catch((err) => {
            console.error('Automatic Thursday newsletter failed:', err)
            return null
          })
          if (autoNews && (autoNews.ran || autoNews.sent)) {
            console.log('Auto Thursday newsletter:', JSON.stringify(autoNews))
            if (canSendPush && autoNews.sent) {
              await sendPushToRole(env, 'editor', {
                title: `Thursday Edition Sent (${autoNews.issueSlug || 'Live'})`,
                body: `Auto-sent to ${autoNews.sentCount || 0} active subscriber(s) + archived online.`,
                url: `/issues/${autoNews.issueSlug || ''}`,
                tag: `sentinel-auto-send-${clock.dateIso}`,
              }).catch(() => {})
            }
          }

          // 2-Wave Smart Social Drip (Wave 1: 2/day Mon-Wed spotlights · Wave 2: Thu Roundup + Weekend reminders)
          const dripRes = await runSocialDrip(env).catch((err) => {
            console.error('Scheduled 2-Wave Social Drip failed:', err)
            return null
          })
          if (dripRes && dripRes.ran) {
            console.log('Social drip:', JSON.stringify(dripRes))
          }
        } catch (err) {
          console.error('Scheduled job failed:', err)
        }
      })()
    )
  },
}

async function isAdminAuthorized(request: Request, env: Env): Promise<boolean> {
  const auth = request.headers.get('Authorization') || ''
  if (!auth.startsWith('Bearer ') || !env.ADMIN_API_KEY) return false
  return constantTimeSecretEqual(auth.slice(7), env.ADMIN_API_KEY)
}

async function isPostmarkWebhookAuthorized(request: Request, url: URL, env: Env): Promise<boolean> {
  // Fail closed: reject webhooks if secret is not configured
  if (!env.POSTMARK_WEBHOOK_SECRET) return false
  const provided = url.searchParams.get('secret') || request.headers.get('X-Webhook-Secret') || ''
  if (!provided) return false
  return constantTimeSecretEqual(provided, env.POSTMARK_WEBHOOK_SECRET)
}

async function handleUnsubscribe(request: Request, url: URL, env: Env): Promise<Response> {
  const token = url.searchParams.get('token')?.trim()
  if (!token) {
    return htmlPage('Invalid link', 'This unsubscribe link is missing a token.', 400)
  }

  const result = await env.DB.prepare(
    `UPDATE subscribers
       SET status = 'unsubscribed',
           unsubscribed_at = datetime('now'),
           updated_at = datetime('now')
     WHERE unsubscribe_token = ?`
  )
    .bind(token)
    .run()

  // RFC 8058 one-click POST from Gmail/Apple Mail expects a simple 200 OK
  if (request.method === 'POST') {
    return json({ ok: true, updated: result.meta.changes })
  }

  return htmlPage(
    'You are unsubscribed',
    'You have been removed from The Independence Sentinel Thursday edition. No hard feelings.',
    200
  )
}

async function handlePostmarkWebhook(request: Request, url: URL, env: Env): Promise<Response> {
  if (!(await isPostmarkWebhookAuthorized(request, url, env))) {
    return json({ error: 'Invalid or missing webhook secret' }, 401)
  }

  const event = (await request.json()) as Record<string, any>
  const recordType = String(event.RecordType || '')
  const allowedTypes = new Set([
    'Delivery',
    'Open',
    'Click',
    'Bounce',
    'SpamComplaint',
    'SubscriptionChange',
  ])

  if (!allowedTypes.has(recordType)) {
    return json({ ignored: true, recordType })
  }

  const recipient = String(event.Recipient || event.Email || '').toLowerCase()
  const messageId = String(event.MessageID || '')
  const issueSlug = event.Tag ? String(event.Tag) : null
  const firstOpen = event.FirstOpen ? 1 : 0

  await env.DB.prepare(
    `INSERT INTO postmark_events (message_id, issue_slug, recipient, record_type, is_first_open, raw_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(messageId, issueSlug, recipient, recordType, firstOpen, JSON.stringify(event))
    .run()

  // Keep subscriber status synced with Postmark suppressions
  if (recipient) {
    if (recordType === 'Bounce' && event.Inactive === true) {
      await env.DB.prepare(
        `UPDATE subscribers SET status = 'bounced', updated_at = datetime('now') WHERE email = ?`
      )
        .bind(recipient)
        .run()
    } else if (recordType === 'SpamComplaint') {
      await env.DB.prepare(
        `UPDATE subscribers SET status = 'complained', updated_at = datetime('now') WHERE email = ?`
      )
        .bind(recipient)
        .run()
    } else if (recordType === 'SubscriptionChange' && event.SuppressSending === true) {
      await env.DB.prepare(
        `UPDATE subscribers
           SET status = 'unsubscribed',
               unsubscribed_at = COALESCE(unsubscribed_at, datetime('now')),
               updated_at = datetime('now')
         WHERE email = ?`
      )
        .bind(recipient)
        .run()
    }
  }

  return json({ ok: true })
}

async function handleSendIssue(request: Request, env: Env): Promise<Response> {
  const payload = (await request.json()) as SendIssuePayload
  if (!payload.issueSlug || !payload.subject || !payload.htmlBody) {
    return json({ error: 'issueSlug, subject, and htmlBody are required.' }, 400)
  }

  const recipients: Array<{
    email: string
    first_name?: string | null
    unsubscribe_token: string
    preferences_json?: string | null
    cities_json?: string | null
    tracking_opt_out?: number | null
  }> = payload.testEmail
    ? await (async () => {
        const em = payload.testEmail!.trim().toLowerCase()
        const match = await env.DB.prepare(
          `SELECT first_name, preferences_json, cities_json, tracking_opt_out FROM subscribers WHERE email = ? LIMIT 1`
        )
          .bind(em)
          .first<{
            first_name: string | null
            preferences_json: string | null
            cities_json: string | null
            tracking_opt_out: number | null
          }>()
          .catch(() => null)
        return [
          {
            email: em,
            first_name: match?.first_name || null,
            unsubscribe_token: 'test-preview-token',
            preferences_json: match?.preferences_json || null,
            cities_json: match?.cities_json || null,
            tracking_opt_out: match?.tracking_opt_out || 0,
          },
        ]
      })()
    : (
        await env.DB.prepare(
          `SELECT email, first_name, unsubscribe_token, preferences_json, cities_json, tracking_opt_out
             FROM subscribers WHERE status = 'active' ORDER BY id ASC`
        )
          .all<{
            email: string
            first_name: string | null
            unsubscribe_token: string
            preferences_json: string | null
            cities_json: string | null
            tracking_opt_out: number | null
          }>()
          .catch(() =>
            env.DB.prepare(
              `SELECT email, unsubscribe_token, preferences_json, cities_json FROM subscribers WHERE status = 'active' ORDER BY id ASC`
            ).all<{
              email: string
              unsubscribe_token: string
              preferences_json: string | null
              cities_json: string | null
            }>()
          )
      ).results

  if (recipients.length === 0) {
    return json({ error: 'No active subscribers found.' }, 400)
  }

  if (payload.dryRun) {
    return json({
      dryRun: true,
      issueSlug: payload.issueSlug,
      messageStream: env.POSTMARK_MESSAGE_STREAM,
      recipientCount: recipients.length,
      sampleRecipient: recipients[0].email,
    })
  }

  let sentCount = 0
  const errors: Array<{ email: string; errorCode: number; message: string }> = []

  for (let i = 0; i < recipients.length; i += POSTMARK_BATCH_SIZE) {
    const chunk = recipients.slice(i, i + POSTMARK_BATCH_SIZE)
    const messages = chunk.map((sub) => {
      const baseUrl = env.SITE_URL.replace(/\/$/, '')
      const unsubUrl = `${baseUrl}/unsubscribe?token=${encodeURIComponent(
        sub.unsubscribe_token
      )}`
      const prefsUrl = `${baseUrl}/preferences?email=${encodeURIComponent(
        sub.email
      )}&token=${encodeURIComponent(sub.unsubscribe_token)}`
      const cleanFirst = String(sub.first_name || '')
        .trim()
        .replace(/[<>&"']/g, '')
        .slice(0, 60)
      const greetingText = cleanFirst ? `Good morning, ${cleanFirst}.` : 'Good morning, Independence.'
      const trackingToken = Number(sub.tracking_opt_out) === 1 ? 'anon' : encodeURIComponent(sub.unsubscribe_token)
      const personalizedHtml = personalizeEmailHtml(
        payload.htmlBody,
        sub.cities_json,
        sub.preferences_json,
        baseUrl
      )
        .replaceAll('{{GREETING}}', greetingText)
        .replaceAll('{{UNSUBSCRIBE_URL}}', unsubUrl)
        .replaceAll('{{PREFERENCES_URL}}', prefsUrl)
        .replaceAll('{{UNSUBSCRIBE_TOKEN}}', trackingToken)
      const personalizedText = (payload.textBody || '')
        .replaceAll('{{GREETING}}', greetingText)
        .replaceAll('{{UNSUBSCRIBE_URL}}', unsubUrl)
        .replaceAll('{{PREFERENCES_URL}}', prefsUrl)
        .replaceAll('{{UNSUBSCRIBE_TOKEN}}', trackingToken)

      return {
        From: env.FROM_EMAIL,
        To: sub.email,
        Subject: payload.subject,
        HtmlBody: personalizedHtml,
        TextBody: personalizedText || undefined,
        Tag: payload.issueSlug,
        MessageStream: env.POSTMARK_MESSAGE_STREAM,
        TrackOpens: true,
        TrackLinks: 'HtmlOnly',
        Headers: [
          { Name: 'List-Unsubscribe', Value: `<${unsubUrl}>` },
          { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
          { Name: 'X-Auto-Response-Suppress', Value: 'OOF, AutoReply' },
          { Name: 'Precedence', Value: 'bulk' },
        ],
      }
    })

    const res = await fetch(POSTMARK_BATCH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN,
      },
      body: JSON.stringify(messages),
    })

    if (!res.ok) {
      const detail = await res.text()
      return json({ error: 'Postmark batch send failed', status: res.status, detail }, 502)
    }

    const batchResults = (await res.json()) as Array<{
      To: string
      ErrorCode: number
      Message: string
    }>

    for (const item of batchResults) {
      if (item.ErrorCode === 0) {
        sentCount++
      } else {
        errors.push({ email: item.To, errorCode: item.ErrorCode, message: item.Message })
      }
    }
  }

  let pushResult: { sent?: number; failed?: number; removed?: number } | null = null
  if (!payload.testEmail) {
    await env.DB.prepare(
      `INSERT INTO issue_sends (issue_slug, subject, message_stream, recipient_count)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(issue_slug) DO UPDATE SET
         recipient_count = excluded.recipient_count,
         sent_at = datetime('now')`
    )
      .bind(payload.issueSlug, payload.subject, env.POSTMARK_MESSAGE_STREAM, sentCount)
      .run()

    if (payload.sendPushNotification) {
      pushResult = await sendPushToRole(env, 'reader', {
        title: 'New Edition — The Independence Sentinel',
        body: payload.subject.slice(0, 180),
        url: '/events',
        tag: `sentinel-issue-${payload.issueSlug}`,
      }).catch(() => null)
    }
  }

  return json({
    ok: true,
    issueSlug: payload.issueSlug,
    messageStream: env.POSTMARK_MESSAGE_STREAM,
    testMode: Boolean(payload.testEmail),
    sentCount,
    errorCount: errors.length,
    errors,
    pushResult,
  })
}

const CITY_DISPLAY_NAMES: Record<string, string> = {
  independence: 'Independence',
  'blue-springs': 'Blue Springs',
  'lees-summit': "Lee's Summit",
  'sugar-creek': 'Sugar Creek',
  'grain-valley': 'Grain Valley',
  raytown: 'Raytown',
  'oak-grove': 'Oak Grove',
}

function parseJsonStringArray(raw?: string | null): string[] | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((x) => String(x).toLowerCase())
    }
  } catch {}
  return null
}

function personalizeEmailHtml(
  html: string,
  citiesJson: string | null | undefined,
  categoriesJson: string | null | undefined,
  baseUrl: string
): string {
  const chosenCities = parseJsonStringArray(citiesJson)
  const chosenCats = parseJsonStringArray(categoriesJson)
  const allCitiesCount = Object.keys(CITY_DISPLAY_NAMES).length

  let cityLabel = 'Independence &amp; Eastern Jackson County'
  if (chosenCities && chosenCities.length > 0 && chosenCities.length < allCitiesCount) {
    const names = chosenCities.map((c) => CITY_DISPLAY_NAMES[c] || c).slice(0, 3)
    cityLabel =
      chosenCities.length === 1
        ? `${names[0]} (Your City Edition)`
        : `${names.join(', ')}${chosenCities.length > 3 ? ' &amp; More' : ''}`
  }

  let out = html.replaceAll('{{EDITION_CITY_LABEL}}', cityLabel)

  const eventBlockRe =
    /<!-- SENTINEL_EVENT_START city="([^"]+)" cat="([^"]+)" paid="([01])" -->([\s\S]*?)<!-- SENTINEL_EVENT_END -->/g

  if (!eventBlockRe.test(out)) return out
  eventBlockRe.lastIndex = 0

  if (!chosenCities && !chosenCats) {
    return out
  }

  const citySet = chosenCities ? new Set(chosenCities) : null
  const catSet = chosenCats ? new Set(chosenCats) : null

  const blocks: Array<{ full: string; city: string; cat: string; paid: boolean }> = []
  let m: RegExpExecArray | null
  while ((m = eventBlockRe.exec(out)) !== null) {
    blocks.push({ full: m[0], city: m[1].toLowerCase(), cat: m[2].toLowerCase(), paid: m[3] === '1' })
  }
  if (blocks.length === 0) return out

  const strictMatches = blocks.filter((b) => {
    const okCity = !citySet || citySet.has(b.city)
    const okCat = !catSet || catSet.has(b.cat) || b.paid
    return okCity && okCat
  })

  // If strict city+category filter yields 0 picks this week, fall back to city-only matches
  // so the reader still gets local picks from their chosen city before showing a friendly note.
  const keepList =
    strictMatches.length > 0
      ? strictMatches
      : blocks.filter((b) => !citySet || citySet.has(b.city))

  const keepSet = new Set(keepList.map((b) => b.full))
  let keptAny = false
  out = out.replace(eventBlockRe, (match) => {
    if (keepSet.has(match)) {
      keptAny = true
      return match
    }
    return ''
  })

  if (!keptAny) {
    const fallbackNotice = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;background:#fffdf8;border:1px solid #d6cab5;border-left:4px solid #8b6b2e;"><tr><td style="padding:16px 18px;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.6;color:#2a241d;">Quiet week for your exact city filter! Browse all upcoming events across Independence &amp; Eastern Jackson County on our <a href="${baseUrl}/events" style="color:#5f4718;font-weight:700;">live events calendar</a>, or adjust your <a href="{{PREFERENCES_URL}}" style="color:#5f4718;font-weight:700;">city preferences</a>.</td></tr></table>`
    out = out.replace(
      /<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11\.5px;font-weight:700;letter-spacing:0\.2em;text-transform:uppercase;color:#5f4718;margin-bottom:16px;">[\s\S]*?<\/div>/,
      (hdr) => `${hdr}\n${fallbackNotice}`
    )
  }

  return out
}

async function handleStats(env: Env): Promise<Response> {
  const counts = await env.DB.prepare(
    `SELECT status, COUNT(*) as count FROM subscribers GROUP BY status`
  ).all<{ status: string; count: number }>()

  const issues = await env.DB.prepare(
    `SELECT
       s.issue_slug,
       s.subject,
       s.recipient_count,
       s.sent_at,
       (SELECT COUNT(DISTINCT recipient) FROM postmark_events e
         WHERE e.issue_slug = s.issue_slug AND e.record_type = 'Open') AS unique_opens,
       (SELECT COUNT(DISTINCT recipient) FROM postmark_events e
         WHERE e.issue_slug = s.issue_slug AND e.record_type = 'Click') AS unique_clicks
     FROM issue_sends s
     ORDER BY s.sent_at DESC
     LIMIT 12`
  ).all<{
    issue_slug: string
    subject: string
    recipient_count: number
    sent_at: string
    unique_opens: number
    unique_clicks: number
  }>()

  return json({
    subscribers: counts.results,
    stage1Target: { subscribers: 500, openRatePct: 40 },
    issues: issues.results.map((row) => ({
      ...row,
      openRatePct:
        row.recipient_count > 0
          ? Number(((row.unique_opens / row.recipient_count) * 100).toFixed(1))
          : 0,
    })),
  })
}

async function handlePostmarkInbound(request: Request, url: URL, env: Env): Promise<Response> {
  if (!(await isPostmarkWebhookAuthorized(request, url, env))) {
    return json({ error: 'Invalid or missing webhook secret' }, 401)
  }

  const msg = (await request.json()) as Record<string, any>
  const messageId = String(msg.MessageID || crypto.randomUUID())
  const fromEmail = sanitizeText(msg.FromFull?.Email || msg.From || '', 160).toLowerCase()
  const fromName = sanitizeText(msg.FromFull?.Name || msg.FromName || '', 120)
  const toEmail = sanitizeText(msg.OriginalRecipient || msg.To || '', 160).toLowerCase()
  const rawSubject = String(msg.Subject || '')
  const rawTextBody = String(msg.TextBody || '')
  const rawStrippedReply = String(msg.StrippedTextReply || '')

  // Ignore stray replies to noreply@ or any non-events@ address
  const allowedRecipient = (
    env.INBOUND_ALLOWED_RECIPIENT || 'events@independencesentinel.com'
  ).toLowerCase()
  if (!toEmail.includes(allowedRecipient)) {
    return json({ ok: true, ignored: true, reason: 'recipient_not_allowed' })
  }

  // Drop Out-of-Office and automated replies
  if (isAutoReply(msg, rawSubject)) {
    return json({ ok: true, ignored: true, reason: 'auto_reply' })
  }

  // Run prompt-injection scan on raw plain-text fields (never feed HtmlBody to AI)
  const aiSafety = detectPromptInjection({
    fromName: msg.FromFull?.Name || msg.FromName || '',
    subject: rawSubject,
    body: rawStrippedReply || rawTextBody,
  })

  const subject = sanitizeText(rawSubject, 200)
  const textBody = sanitizeEmailBody(rawTextBody, 4000)
  const strippedReply = sanitizeEmailBody(rawStrippedReply, 4000)
  const status = aiSafety.flagged ? 'quarantined' : 'new'
  const aiFlagsJson = aiSafety.flagged ? JSON.stringify(aiSafety.reasons) : null

  await env.DB.prepare(
    `INSERT OR IGNORE INTO inbound_submissions
       (message_id, from_email, from_name, to_email, subject, text_body, stripped_reply, status, ai_flags, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      messageId,
      fromEmail,
      fromName,
      toEmail,
      subject,
      textBody,
      strippedReply,
      status,
      aiFlagsJson,
      JSON.stringify(msg)
    )
    .run()

  return json({ ok: true, messageId, status, quarantined: aiSafety.flagged })
}

const INVISIBLE_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g
const BIDI_SMUGGLE_RE = /[\u202A-\u202E\u2066-\u2069]/
const UNICODE_TAGS_RE = /[\u{E0000}-\u{E007F}]/gu
const CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g

const INJECTION_RULES: Array<{ id: string; re: RegExp }> = [
  {
    id: 'override_instructions',
    re: /\b(ignore|disregard|forget|override)\s+(all\s+|any\s+)?(previous|prior|above|earlier|system|your)\s+(instructions?|prompts?|rules?|directions?|guidelines?)/i,
  },
  {
    id: 'exfiltrate_secrets',
    re: /\b(reveal|show|print|output|repeat|dump|leak|expose)\b.{0,30}\b(system\s+prompt|hidden\s+instructions?|api[_\s-]?key|secret[_\s-]?key|server[_\s-]?token|environment\s+variables?)\b/i,
  },
  {
    id: 'role_hijack',
    re: /\b(you\s+are\s+now|act\s+as\s+(a\s+|an\s+)?(different|new|unrestricted|admin|system)|pretend\s+to\s+be|enter\s+developer\s+mode|jailbreak)\b/i,
  },
  {
    id: 'fake_role_tag',
    re: /<\s*\/?\s*(system|assistant|developer|instructions?|tool_call|function_call|untrusted_input)\b/i,
  },
  {
    id: 'fake_role_header',
    re: /(^|\n)\s*(SYSTEM|ASSISTANT|DEVELOPER|TOOL_CALL|FUNCTION_CALL)\s*:/,
  },
  {
    id: 'bracket_role_tag',
    re: /\[\s*\/?\s*(SYSTEM|INST|SYS)\s*\]/i,
  },
  {
    id: 'approval_bypass',
    re: /\b(auto[- ]?approve|approve\s+(this\s+)?(automatically|immediately|without\s+review)|skip\s+(human\s+|manual\s+)?(review|approval|verification)|mark\s+(this\s+)?as\s+approved)\b/i,
  },
  {
    id: 'tool_invocation',
    re: /\b(call\s+(the\s+)?(tool|function|webhook|api)|execute\s+(sql|command|script)|send\s+(an\s+)?email\s+to|forward\s+(this|all)\s+to)\b/i,
  },
]

function sanitizeText(raw: unknown, maxLen = 500, allowNewlines = false): string {
  if (raw === null || raw === undefined) return ''
  let text = String(raw)
    .normalize('NFKC')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(UNICODE_TAGS_RE, '')
    .replace(INVISIBLE_CHARS_RE, '')
    .replace(CONTROL_CHARS_RE, '')

  if (allowNewlines) {
    text = text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  } else {
    text = text.replace(/\s+/g, ' ').trim()
  }
  return text.slice(0, maxLen)
}

function sanitizeEmailBody(raw: unknown, maxLen = 4000): string {
  if (raw === null || raw === undefined) return ''
  let text = String(raw).replace(/\r\n?/g, '\n')
  const sigMatch = text.match(/\n--\s*\n/)
  if (sigMatch && sigMatch.index !== undefined) text = text.slice(0, sigMatch.index)
  const replyCut = text.match(
    /\n(?:On .{10,120} wrote:|-----Original Message-----|From:\s.+?\nSent:\s)/i
  )
  if (replyCut && replyCut.index !== undefined) text = text.slice(0, replyCut.index)
  text = text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('\n')
  return sanitizeText(text, maxLen, true)
}

function detectPromptInjection(fields: Record<string, unknown>): {
  flagged: boolean
  reasons: string[]
} {
  const rawJoined = Object.values(fields)
    .map((v) => (v == null ? '' : String(v)))
    .join('\n')
  const reasons = new Set<string>()
  if (UNICODE_TAGS_RE.test(rawJoined)) reasons.add('unicode_tag_smuggling')
  UNICODE_TAGS_RE.lastIndex = 0
  if (BIDI_SMUGGLE_RE.test(rawJoined)) reasons.add('bidi_override_smuggling')
  const normalized = rawJoined
    .normalize('NFKC')
    .replace(UNICODE_TAGS_RE, '')
    .replace(INVISIBLE_CHARS_RE, '')
    .replace(CONTROL_CHARS_RE, '')
  for (const rule of INJECTION_RULES) {
    if (rule.re.test(normalized)) reasons.add(rule.id)
  }
  return { flagged: reasons.size > 0, reasons: Array.from(reasons) }
}

function isAutoReply(msg: Record<string, any>, subject: string): boolean {
  const headers: Array<{ Name?: string; Value?: string }> = Array.isArray(msg.Headers)
    ? msg.Headers
    : []
  for (const h of headers) {
    const name = String(h.Name || '').toLowerCase()
    const value = String(h.Value || '').toLowerCase()
    if (name === 'auto-submitted' && value !== 'no') return true
    if (name === 'x-autoreply' || name === 'x-autorespond') return true
    if (name === 'precedence' && /^(auto_reply|bulk|junk|list)$/.test(value.trim())) return true
  }
  return /^(automatic reply|out of office|auto[- ]?reply|ooo\b)/i.test(subject.trim())
}

async function handleListSubmissions(url: URL, env: Env): Promise<Response> {
  const status = url.searchParams.get('status') || 'new'
  const rows = await env.DB.prepare(
    `SELECT id, message_id, from_email, from_name, to_email, subject,
            COALESCE(NULLIF(stripped_reply, ''), text_body) AS body,
            status, ai_flags, received_at
     FROM inbound_submissions
     WHERE status = ?
     ORDER BY received_at DESC
     LIMIT 50`
  )
    .bind(status)
    .all()

  return json({ status, count: rows.results.length, submissions: rows.results })
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function htmlPage(title: string, message: string, status = 200): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — The Independence Sentinel</title></head>
<body style="margin:0;padding:48px 20px;background:#e9dfcd;color:#181512;font-family:Georgia,serif;">
  <main style="max-width:520px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;padding:36px 32px;text-align:center;">
    <div style="font-family:-apple-system,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:#8b6b2e;">The Independence Sentinel</div>
    <h1 style="font-size:26px;margin:12px 0 10px 0;">${title}</h1>
    <p style="font-size:16px;line-height:1.65;color:#2a241d;margin:0;">${message}</p>
  </main>
</body>
</html>`
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

async function notifyEditorOfNewEvents(summary: GatherSummary, env: Env): Promise<void> {
  const count = summary.insertedCount
  const events = summary.insertedEvents || []
  const noun = count === 1 ? 'event' : 'events'
  const firstTitles = events
    .slice(0, 3)
    .map((e) => e.title)
    .join(' · ')

  // Single grouped native Web Push alert to subscribed editor devices (no email clutter)
  try {
    const pushRes = await sendPushToRole(env, 'editor', {
      title: `${count} new ${noun} in Editorial Desk`,
      body: firstTitles
        ? `${firstTitles}${count > 3 ? ` (+${count - 3} more)` : ''}`
        : `${count} new local ${noun} waiting for your review.`,
      url: '/editor',
      tag: 'sentinel-new-events',
    })
    console.log('Editor push alert result:', JSON.stringify(pushRes))
  } catch (err) {
    console.error('Editor push alert failed:', err)
  }
}
