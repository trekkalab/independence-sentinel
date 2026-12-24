/**
 * The Independence Sentinel | Automatic Thursday Morning Newsletter Engine
 *
 * Runs inside the Worker's scheduled() cron handler:
 *   1. Checks local Independence, MO time (America/Chicago, DST-safe).
 *      Only fires on Thursdays at or after 8:00 AM Central (never before 8 AM).
 *   2. Respects D1 `site_settings.auto_send_newsletter` (default ON = '1').
 *   3. Double-send guard: skips if today's Thursday date is already in
 *      `site_settings.last_auto_newsletter_date` OR `published_issues.issue_date`.
 *      (So if you manually sent Thursday's issue earlier, cron skips cleanly.)
 *   4. Smart lineup fallback: if fewer than 5 upcoming approved events are
 *      currently starred for Thursday, runs `auto_pick_lineup` (top 8 picks)
 *      via /api/admin before compiling and sending.
 *   5. Triggers the single-source-of-truth `/api/admin` `send_newsletter` flow
 *      (live weather, HMAC-signed tracking links, Postmark Broadcast, permanent
 *      `/issues/issue-XXX` web archive, IndexNow ping, and optional reader push).
 */

import { getHolidayContextForDate } from './holidays'

export interface AutoNewsletterEnv {
  DB: D1Database
  SITE_URL: string
  ADMIN_API_KEY: string
  GEMINI_API_KEY?: string
}

async function draftTimelySentinelIntro(
  env: AutoNewsletterEnv,
  dateIso: string
): Promise<string> {
  if (!env.GEMINI_API_KEY) return ''
  try {
    const rows = await env.DB.prepare(
      `SELECT title, venue, price
         FROM events
        WHERE status = 'approved'
          AND featured_in_newsletter = 1
          AND start_date >= ?
        ORDER BY start_date ASC
        LIMIT 5`
    )
      .bind(dateIso)
      .all<{ title: string; venue: string; price?: string }>()
    const picks = (rows.results || []).map((r) => `${r.title} (${r.venue})`).join('; ')
    if (!picks) return ''

    const holiday = getHolidayContextForDate(dateIso)

    const prompt = [
      'Write a single short, punchy 2-sentence Thursday morning newsletter intro for "The Independence Sentinel News" in Independence, Missouri.',
      holiday?.tone === 'dignified'
        ? 'Voice: warm, sincere, grounded Midwest broadsheet journalism. Neighborly and respectful, never corny or salesy, no emojis, no exclamation spam.'
        : 'Voice: warm, dry Midwest broadsheet wit. Neighborly, lightly funny, grounded, never corny or salesy, no emojis, no exclamation spam.',
      'Mission: encourage readers to get off their phones and reconnect with real people in person across Independence and Eastern Jackson County.',
      `This week's date: ${dateIso}. Top verified picks: ${picks}.`,
      ...(holiday ? [holiday.promptContext] : []),
      'Rules: Do NOT include a greeting like "Good morning" (that is added automatically). Never use em-dashes; use commas, colons, or short sentences instead. Return ONLY the 2 sentences of plain prose (max 320 characters).',
    ].join('\n')

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: holiday?.tone === 'dignified' ? 0.55 : 0.85, maxOutputTokens: 200 },
        }),
      }
    )
    if (!res.ok) return ''
    const data = (await res.json().catch(() => ({}))) as any
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p: any) => !p.thought)
      .map((p: any) => String(p.text || ''))
      .join(' ')
      .replace(/^["'\s]+|["'\s]+$/g, '')
      .replace(/\s*\u2014\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim()
    if (text.length < 60 || text.length > 380) return ''
    return text
  } catch {
    return ''
  }
}

export interface ChicagoClock {
  dateIso: string
  weekday: string
  hour: number
}

export function getChicagoClock(now = new Date()): ChicagoClock {
  const dateIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    weekday: 'short',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(now)

  const weekday = parts.find((p) => p.type === 'weekday')?.value || ''
  const rawHour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10)
  const hour = rawHour === 24 ? 0 : rawHour

  return { dateIso, weekday, hour }
}

export interface AutoNewsletterResult {
  ran: boolean
  sent: boolean
  reason: string
  issueSlug?: string
  sentCount?: number
  autoPickedCount?: number
}

async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT value FROM site_settings WHERE key = ? LIMIT 1`)
    .bind(key)
    .first<{ value: string }>()
    .catch(() => null)
  return row ? String(row.value) : null
}

async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .bind(key, value)
    .run()
}

export async function runAutoThursdayNewsletter(
  env: AutoNewsletterEnv,
  now = new Date()
): Promise<AutoNewsletterResult> {
  const clock = getChicagoClock(now)

  // Only fire on Thursdays at or after 8:00 AM America/Chicago (never before 8 AM)
  if (clock.weekday !== 'Thu' || clock.hour < 8) {
    return {
      ran: false,
      sent: false,
      reason: `Outside Thursday >= 8 AM CT window (${clock.weekday} ${clock.hour}:00 CT)`,
    }
  }

  // Respect editor Auto-Send toggle (default ON when unset)
  const autoSendFlag = await getSetting(env.DB, 'auto_send_newsletter')
  if (autoSendFlag === '0') {
    return { ran: false, sent: false, reason: 'auto_send_newsletter is paused in /editor' }
  }

  if (!env.ADMIN_API_KEY) {
    return { ran: false, sent: false, reason: 'ADMIN_API_KEY secret missing in Worker' }
  }

  // Idempotent double-send guard #1: already auto-sent today
  const lastAutoDate = await getSetting(env.DB, 'last_auto_newsletter_date')
  if (lastAutoDate === clock.dateIso) {
    return { ran: false, sent: false, reason: `Already auto-sent for ${clock.dateIso}` }
  }

  // Idempotent double-send guard #2: already manually published today
  const existingIssue = await env.DB.prepare(
    `SELECT slug FROM published_issues WHERE issue_date = ? LIMIT 1`
  )
    .bind(clock.dateIso)
    .first<{ slug: string }>()
    .catch(() => null)

  if (existingIssue?.slug) {
    await setSetting(env.DB, 'last_auto_newsletter_date', clock.dateIso).catch(() => {})
    return {
      ran: false,
      sent: false,
      reason: `Issue ${existingIssue.slug} already published for ${clock.dateIso}`,
      issueSlug: existingIssue.slug,
    }
  }

  // Check active subscriber count before sending
  const subRow = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM subscribers WHERE status = 'active'`
  )
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }))
  const activeSubs = Number(subRow?.cnt || 0)
  if (activeSubs === 0) {
    return { ran: false, sent: false, reason: '0 active subscribers in D1' }
  }

  const baseUrl = (env.SITE_URL || 'https://independencesentinel.com').replace(/\/$/, '')
  const authHeaders = {
    Authorization: `Bearer ${env.ADMIN_API_KEY}`,
    'Content-Type': 'application/json',
  }

  // Check upcoming approved starred events for this Thursday onward
  const countUpcomingStarred = async (): Promise<number> => {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt
         FROM events
        WHERE status = 'approved'
          AND featured_in_newsletter = 1
          AND start_date >= ?`
    )
      .bind(clock.dateIso)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }))
    return Number(row?.cnt || 0)
  }

  let starredCount = await countUpcomingStarred()
  let autoPickedCount = 0

  // Smart fallback: if fewer than 5 upcoming picks are starred, auto-pick top 8 balanced events
  if (starredCount < 5) {
    const pickRes = await fetch(`${baseUrl}/api/admin`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'auto_pick_lineup',
        targetCount: 8,
        apply: true,
      }),
    })
    if (pickRes.ok) {
      const pickData = (await pickRes.json().catch(() => ({}))) as { featuredCount?: number }
      autoPickedCount = Number(pickData?.featuredCount || 0)
    }
    starredCount = await countUpcomingStarred()
  }

  if (starredCount === 0) {
    return {
      ran: true,
      sent: false,
      reason: 'No upcoming approved events available to send, skipped empty issue',
    }
  }

  // Check whether reader Web Push should also accompany the automatic Thursday edition
  const pushFlag = await getSetting(env.DB, 'auto_send_newsletter_push')
  const sendPushNotification = pushFlag !== '0'

  // Draft a fresh, timely 2-sentence Sentinel intro tailored to this week's picks
  // (falls back automatically to our 16-week rotating handcrafted opener bank if blank)
  const wittyIntro = await draftTimelySentinelIntro(env, clock.dateIso)

  // Trigger single-source-of-truth Pages `/api/admin` newsletter composer & broadcast
  const sendRes = await fetch(`${baseUrl}/api/admin`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      action: 'send_newsletter',
      issueDate: clock.dateIso,
      introNote: wittyIntro || undefined,
      sendPushNotification,
    }),
  })
  const sendData = (await sendRes.json().catch(() => ({}))) as {
    ok?: boolean
    sentCount?: number
    error?: string
    compiledMeta?: { issueSlug?: string }
  }

  if (!sendRes.ok || !sendData.ok) {
    return {
      ran: true,
      sent: false,
      reason: sendData?.error || `send_newsletter HTTP ${sendRes.status}`,
      autoPickedCount,
    }
  }

  // Mark today's Thursday as completed so subsequent cron ticks never double-send
  await setSetting(env.DB, 'last_auto_newsletter_date', clock.dateIso).catch(() => {})

  return {
    ran: true,
    sent: true,
    reason: 'Thursday newsletter auto-sent successfully',
    issueSlug: sendData.compiledMeta?.issueSlug,
    sentCount: Number(sendData.sentCount || 0),
    autoPickedCount,
  }
}
