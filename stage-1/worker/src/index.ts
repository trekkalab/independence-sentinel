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

import { runEventGatherer, draftSentinelTake, type GatherSummary } from './gatherer'
import { sendPushToRole } from './webpush'

interface Env {
  DB: D1Database
  POSTMARK_SERVER_TOKEN: string
  POSTMARK_MESSAGE_STREAM: string
  FROM_EMAIL: string
  INBOUND_ALLOWED_RECIPIENT?: string
  EDITOR_ALERT_EMAIL?: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  SITE_URL: string
  ADMIN_API_KEY: string
  POSTMARK_WEBHOOK_SECRET?: string
  GEMINI_API_KEY?: string
  ANTHROPIC_API_KEY?: string
}

interface SendIssuePayload {
  issueSlug: string
  subject: string
  htmlBody: string
  textBody?: string
  testEmail?: string
  dryRun?: boolean
}

const POSTMARK_BATCH_URL = 'https://api.postmarkapp.com/email/batch'
const POSTMARK_SINGLE_URL = 'https://api.postmarkapp.com/email'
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
        if (!isAdminAuthorized(request, env)) {
          return json({ error: 'Unauthorized' }, 401)
        }
        return handleSendIssue(request, env)
      }

      if (url.pathname === '/api/admin/stats' && request.method === 'GET') {
        if (!isAdminAuthorized(request, env)) {
          return json({ error: 'Unauthorized' }, 401)
        }
        return handleStats(env)
      }

      if (url.pathname === '/api/admin/submissions' && request.method === 'GET') {
        if (!isAdminAuthorized(request, env)) {
          return json({ error: 'Unauthorized' }, 401)
        }
        return handleListSubmissions(url, env)
      }

      if (url.pathname === '/api/admin/gather-events' && request.method === 'POST') {
        if (!isAdminAuthorized(request, env)) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const summary = await runEventGatherer(env.DB, {
          geminiApiKey: env.GEMINI_API_KEY,
          anthropicApiKey: env.ANTHROPIC_API_KEY,
        })
        return json({ ok: true, ...summary })
      }

      if (url.pathname === '/api/admin/draft-take' && request.method === 'POST') {
        if (!isAdminAuthorized(request, env)) {
          return json({ error: 'Unauthorized' }, 401)
        }
        const payload = (await request.json()) as Record<string, any>
        const take = await draftSentinelTake(
          {
            title: String(payload.title || ''),
            dateDisplay: String(payload.dateDisplay || ''),
            venue: String(payload.venue || ''),
            price: String(payload.price || ''),
            categorySlug: String(payload.categorySlug || ''),
            description: String(payload.description || ''),
          },
          { geminiApiKey: env.GEMINI_API_KEY }
        )
        return json({ ok: true, take })
      }

      if (url.pathname === '/api/admin/send-push' && request.method === 'POST') {
        if (!isAdminAuthorized(request, env)) {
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

      return json({ error: 'Not found' }, 404)
    } catch (err) {
      console.error('Worker error:', err)
      return json({ error: 'Internal server error' }, 500)
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runEventGatherer(env.DB, {
        geminiApiKey: env.GEMINI_API_KEY,
        anthropicApiKey: env.ANTHROPIC_API_KEY,
      })
        .then(async (summary) => {
          console.log('Scheduled gatherer complete:', JSON.stringify({
            sourcesScanned: summary.sourcesScanned,
            insertedCount: summary.insertedCount,
            skippedCount: summary.skippedCount,
          }))
          if (summary.insertedCount > 0) {
            await notifyEditorOfNewEvents(summary, env)
          }
        })
        .catch((err) => console.error('Scheduled gatherer failed:', err))
    )
  },
}

function isAdminAuthorized(request: Request, env: Env): boolean {
  const auth = request.headers.get('Authorization') || ''
  return Boolean(env.ADMIN_API_KEY) && auth === `Bearer ${env.ADMIN_API_KEY}`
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
  if (env.POSTMARK_WEBHOOK_SECRET) {
    const provided =
      url.searchParams.get('secret') || request.headers.get('X-Webhook-Secret') || ''
    if (provided !== env.POSTMARK_WEBHOOK_SECRET) {
      return json({ error: 'Invalid webhook secret' }, 401)
    }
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

  const recipients: Array<{ email: string; unsubscribe_token: string }> = payload.testEmail
    ? [{ email: payload.testEmail.trim(), unsubscribe_token: 'test-preview-token' }]
    : (
        await env.DB.prepare(
          `SELECT email, unsubscribe_token FROM subscribers WHERE status = 'active' ORDER BY id ASC`
        ).all<{ email: string; unsubscribe_token: string }>()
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
      const personalizedHtml = payload.htmlBody
        .replaceAll('{{UNSUBSCRIBE_URL}}', unsubUrl)
        .replaceAll('{{PREFERENCES_URL}}', prefsUrl)

      return {
        From: env.FROM_EMAIL,
        To: sub.email,
        Subject: payload.subject,
        HtmlBody: personalizedHtml,
        TextBody: payload.textBody,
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
  }

  return json({
    ok: true,
    issueSlug: payload.issueSlug,
    messageStream: env.POSTMARK_MESSAGE_STREAM,
    testMode: Boolean(payload.testEmail),
    sentCount,
    errorCount: errors.length,
    errors,
  })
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
  if (env.POSTMARK_WEBHOOK_SECRET) {
    const provided =
      url.searchParams.get('secret') || request.headers.get('X-Webhook-Secret') || ''
    if (provided !== env.POSTMARK_WEBHOOK_SECRET) {
      return json({ error: 'Invalid webhook secret' }, 401)
    }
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

function escHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function notifyEditorOfNewEvents(summary: GatherSummary, env: Env): Promise<void> {
  const count = summary.insertedCount
  const events = summary.insertedEvents || []
  const editorUrl = `${(env.SITE_URL || 'https://independencesentinel.com').replace(/\/$/, '')}/editor`
  const noun = count === 1 ? 'event' : 'events'
  const firstTitles = events
    .slice(0, 3)
    .map((e) => e.title)
    .join(' · ')

  // 1. Native Web Push alert to subscribed editor devices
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

  // 2. Postmark transactional email alert to EDITOR_ALERT_EMAIL
  if (!env.POSTMARK_SERVER_TOKEN || !env.EDITOR_ALERT_EMAIL) return

  const listItemsHtml = events
    .slice(0, 20)
    .map(
      (ev) => `
      <li style="margin:0 0 12px 0;padding:10px 12px;background:#fffdf8;border:1px solid #d6cab5;border-left:3px solid ${ev.ageRestricted ? '#6b1d26' : '#181512'};">
        <div style="font-weight:700;font-size:15px;color:#181512;">${escHtml(ev.title)}${ev.ageRestricted ? ' <span style="background:#4a151b;color:#faf6ee;font-size:10px;padding:2px 6px;text-transform:uppercase;letter-spacing:0.1em;">21+</span>' : ''}</div>
        <div style="font-size:13px;color:#5c554b;margin-top:3px;">${escHtml(ev.dateDisplay)} &middot; ${escHtml(ev.venue)} &middot; ${escHtml(ev.price)}</div>
        <div style="font-size:12px;color:#785a24;margin-top:3px;">Source: ${escHtml(ev.source)}</div>
      </li>`
    )
    .join('')

  const listItemsText = events
    .slice(0, 20)
    .map(
      (ev, i) =>
        `${i + 1}. ${ev.title}${ev.ageRestricted ? ' [21+]' : ''}\n   ${ev.dateDisplay} · ${ev.venue} · ${ev.price}\n   Source: ${ev.source} (${ev.verifyUrl})`
    )
    .join('\n\n')

  const htmlBody = `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:24px;background:#f4ede0;color:#181512;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="max-width:580px;margin:0 auto;background:#fbf7ef;border:1px solid #d6cab5;border-top:4px solid #181512;padding:24px;">
    <div style="font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:#785a24;">The Independence Sentinel &middot; Editorial Desk</div>
    <h1 style="margin:8px 0 12px;font-family:Georgia,serif;font-size:22px;color:#181512;">${count} new ${noun} gathered for review</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#38332c;line-height:1.55;">The daytime event gatherer scanned ${summary.sourcesScanned} local sources and queued ${count} new ${noun} in Scraped Drafts. Nothing has been published yet.</p>
    <ul style="list-style:none;padding:0;margin:0 0 20px;">${listItemsHtml}</ul>
    <a href="${editorUrl}" style="display:inline-block;background:#181512;color:#f4ede0;text-decoration:none;padding:12px 18px;font-size:12px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;">Review in Editorial Desk &rarr;</a>
  </div>
</body></html>`

  const textBody = `THE INDEPENDENCE SENTINEL — EDITORIAL DESK\n\n${count} new ${noun} gathered for review (nothing auto-published):\n\n${listItemsText}\n\nReview & approve: ${editorUrl}\n`

  try {
    const res = await fetch(POSTMARK_SINGLE_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': env.POSTMARK_SERVER_TOKEN,
      },
      body: JSON.stringify({
        From: env.FROM_EMAIL,
        To: env.EDITOR_ALERT_EMAIL,
        Subject: `[Sentinel Desk] ${count} new ${noun} ready for review`,
        HtmlBody: htmlBody,
        TextBody: textBody,
        MessageStream: 'outbound',
        Tag: 'editor-new-events-alert',
      }),
    })
    if (!res.ok) {
      console.error('Postmark editor alert failed:', res.status, await res.text())
    }
  } catch (err) {
    console.error('Postmark editor alert error:', err)
  }
}
