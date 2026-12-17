/**
 * The Independence Sentinel — 2-Wave Smart Social Drip Engine
 *
 * Keeps Facebook, Instagram (and any other enabled social channels) lively
 * all week without burst-spamming on scraper runs:
 *
 *   WAVE 1 (Mon, Tue, Wed — 2 posts/day, "Just Verified / Plan Ahead"):
 *     - AM slot (10:00 AM – 1:59 PM CT) & PM slot (4:00 PM – 7:59 PM CT)
 *     - Picks the highest-appeal newly verified upcoming event (2–21 days out)
 *       that has NOT yet received a Wave 1 spotlight (logs under event_id = ev.id).
 *     - Varies categories between AM and PM slots on the same day.
 *
 *   WAVE 2 (Thu, Fri, Sat, Sun — "Weekend Action"):
 *     - Thu morning (>= 8:00 AM CT, 1x/week): Auto-publishes the Weekly Weekend
 *       Roundup across all enabled channels.
 *     - Thu afternoon + Fri/Sat/Sun (up to 2 posts/day: AM 8–12 CT on Fri–Sun,
 *       PM 2–6 CT on Thu–Sun): Re-spotlights starred Thursday Picks (or top
 *       upcoming events) happening TODAY or TOMORROW with fresh urgency copy
 *       (logs under event_id = `${ev.id}:wave2`, so Wave 1 events get 1 fresh
 *       weekend reminder and never repeat beyond that).
 */

import { getChicagoClock } from './auto-newsletter'
import { type EventForFacebook } from './facebook'
import {
  ALL_SOCIAL_PLATFORMS,
  publishEventToChannel,
  publishRoundupToChannels,
  type SocialEnv,
  type SocialPlatform,
} from './social-channels'

export interface SocialDripResult {
  ran: boolean
  wave: 'wave1' | 'wave2_roundup' | 'wave2_reminder' | 'none'
  slotKey?: string
  eventTitle?: string
  platforms?: SocialPlatform[]
  postedCount?: number
  reason: string
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days, 18, 0, 0))
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt)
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

function isPlatformSecretReady(env: SocialEnv, p: SocialPlatform): boolean {
  if (p === 'facebook') {
    return Boolean((env.FACEBOOK_PAGE_ID || '').trim() && (env.FACEBOOK_PAGE_ACCESS_TOKEN || '').trim())
  }
  if (p === 'instagram') {
    return Boolean((env.FACEBOOK_PAGE_ID || '').trim() && (env.FACEBOOK_PAGE_ACCESS_TOKEN || '').trim())
  }
  if (p === 'threads') {
    return Boolean((env.THREADS_USER_ID || '').trim() && (env.THREADS_ACCESS_TOKEN || '').trim())
  }
  if (p === 'x') {
    return Boolean(
      (env.X_API_KEY || '').trim() &&
        (env.X_API_SECRET || '').trim() &&
        (env.X_ACCESS_TOKEN || '').trim() &&
        (env.X_ACCESS_TOKEN_SECRET || '').trim()
    )
  }
  if (p === 'bluesky') {
    return Boolean((env.BLUESKY_HANDLE || '').trim() && (env.BLUESKY_APP_PASSWORD || '').trim())
  }
  if (p === 'pinterest') {
    return Boolean((env.PINTEREST_ACCESS_TOKEN || '').trim() && (env.PINTEREST_BOARD_ID || '').trim())
  }
  if (p === 'gbp') {
    return Boolean(
      (env.GBP_ACCOUNT_ID || '').trim() &&
        (env.GBP_LOCATION_ID || '').trim() &&
        (env.GBP_CLIENT_ID || '').trim() &&
        (env.GBP_CLIENT_SECRET || '').trim() &&
        (env.GBP_REFRESH_TOKEN || '').trim()
    )
  }
  return false
}

async function getEnabledAutoPlatforms(env: SocialEnv): Promise<SocialPlatform[]> {
  const rows = await env.DB.prepare(
    `SELECT key, value FROM site_settings WHERE key LIKE '%_auto_publish'`
  )
    .all<{ key: string; value: string }>()
    .catch(() => ({ results: [] }))

  const map: Record<string, string> = {}
  for (const r of rows.results || []) {
    map[r.key] = String(r.value)
  }

  const out: SocialPlatform[] = []
  for (const p of ALL_SOCIAL_PLATFORMS) {
    if (map[`${p}_auto_publish`] === '1' && isPlatformSecretReady(env, p)) {
      out.push(p)
    }
  }
  return out
}

function detectCity(ev: EventForFacebook): string {
  const hay = `${ev.venue || ''} ${ev.title || ''}`.toLowerCase()
  if (/blue springs/.test(hay)) return 'Blue Springs'
  if (/lee'?s summit/.test(hay)) return "Lee's Summit"
  if (/sugar creek/.test(hay)) return 'Sugar Creek'
  if (/grain valley/.test(hay)) return 'Grain Valley'
  if (/raytown/.test(hay)) return 'Raytown'
  if (/oak grove/.test(hay)) return 'Oak Grove'
  return 'Independence'
}

function buildWave1Message(ev: EventForFacebook, platform: SocialPlatform, slot: 'am' | 'pm'): string {
  const city = detectCity(ev)
  const isFree = /\bfree\b/i.test(String(ev.price || ''))
  const take = String(ev.sentinel_take || ev.description || '').trim()
  const opener =
    slot === 'am'
      ? `📌 JUST ADDED TO THE CALENDAR${isFree ? ' · FREE' : ''} (${city}): ${ev.title}`
      : `🗓️ PLAN AHEAD, ${city.toUpperCase()}${isFree ? ' · FREE' : ''}: ${ev.title}`

  if (platform === 'instagram') {
    return [
      opener,
      '',
      take ? `“${take.slice(0, 300)}” — The Sentinel` : '',
      '',
      `📅 ${ev.date_display || ev.start_date}`,
      `📍 ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`,
      '',
      `Save this post so it doesn't sneak up on you — and tag who you're bringing!`,
      `👉 Full details & free Thursday weekend guide at link in bio (independencesentinel.com/events)`,
      '',
      `#IndependenceMO #EasternJacksonCounty #KCWeekend #MissouriEvents #IndependenceSentinel`,
    ]
      .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
      .join('\n')
  }

  // Facebook & link-supporting platforms (publishEventToFacebook appends tracked link automatically)
  return [
    opener,
    '',
    take ? `“${take.slice(0, 320)}” — The Sentinel` : '',
    '',
    `📅 ${ev.date_display || ev.start_date}`,
    `📍 ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`,
    '',
    `Save it before the week fills up — who are you taking with you? 👇`,
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n')
}

function buildWave2ReminderMessage(
  ev: EventForFacebook,
  platform: SocialPlatform,
  todayIso: string
): string {
  const city = detectCity(ev)
  const isFree = /\bfree\b/i.test(String(ev.price || ''))
  const isToday = ev.start_date === todayIso
  const take = String(ev.sentinel_take || ev.description || '').trim()
  const opener = isToday
    ? `🔔 HAPPENING TODAY IN ${city.toUpperCase()}${isFree ? ' · FREE' : ''}: ${ev.title}`
    : `★ TOMORROW IN ${city.toUpperCase()}${isFree ? ' · FREE' : ''}: ${ev.title}`

  if (platform === 'instagram') {
    return [
      opener,
      '',
      take ? `“${take.slice(0, 300)}” — The Sentinel` : '',
      '',
      `📅 ${ev.date_display || ev.start_date}`,
      `📍 ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`,
      '',
      isToday
        ? `Still deciding what to do today? Tag a friend and get out the door!`
        : `Lock in your weekend plans now — tag who you're going with!`,
      `👉 Full weekend calendar at link in bio (independencesentinel.com/events)`,
      '',
      `#IndependenceMO #EasternJacksonCounty #WeekendPlans #IndependenceSquare #IndependenceSentinel`,
    ]
      .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
      .join('\n')
  }

  return [
    opener,
    '',
    take ? `“${take.slice(0, 320)}” — The Sentinel` : '',
    '',
    `📅 ${ev.date_display || ev.start_date}`,
    `📍 ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`,
    '',
    isToday
      ? `Still figuring out plans today? Tag somebody who should go with you 👇`
      : `Good one to put on the calendar for tomorrow — tag who you're bringing 👇`,
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n')
}

function parseStartHour24(dateDisplay: string | null | undefined): number | null {
  const s = String(dateDisplay || '')
  const m = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i)
  if (!m) return null
  let hr = parseInt(m[1], 10)
  const isPm = /^p/i.test(m[3])
  if (isPm && hr < 12) hr += 12
  if (!isPm && hr === 12) hr = 0
  return hr
}

async function pickEventForWave(
  env: SocialEnv,
  mode: 'wave1' | 'wave2',
  todayIso: string,
  currentHourCt: number,
  skipAlcohol: boolean,
  avoidCategory: string | null
): Promise<EventForFacebook | null> {
  const minDate = mode === 'wave1' ? addDaysIso(todayIso, 1) : todayIso
  const maxDate = mode === 'wave1' ? addDaysIso(todayIso, 21) : addDaysIso(todayIso, 1)

  const candidatesRes = await env.DB.prepare(
    `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
            image_url, sentinel_take, description, age_restricted, featured_in_newsletter, fb_post_id
       FROM events
      WHERE status = 'approved'
        AND publish_to_site = 1
        AND COALESCE(freshness_status, 'ok') NOT IN ('canceled', 'broken_link', 'sold_out', 'changed')
        AND start_date >= ?
        AND start_date <= ?
        ${skipAlcohol ? 'AND COALESCE(age_restricted, 0) = 0' : ''}
      ORDER BY featured_in_newsletter DESC, start_date ASC, created_at DESC
      LIMIT 40`
  )
    .bind(minDate, maxDate)
    .all<EventForFacebook>()
    .catch(() => ({ results: [] }))

  const candidates = candidatesRes.results || []
  if (candidates.length === 0) return null

  // Fetch already-posted event IDs for this wave
  const postedRows = await env.DB.prepare(
    `SELECT DISTINCT event_id FROM social_posts WHERE status = 'posted' AND event_id IS NOT NULL`
  )
    .all<{ event_id: string }>()
    .catch(() => ({ results: [] }))
  const postedSet = new Set((postedRows.results || []).map((r) => String(r.event_id)))

  const eligible = candidates.filter((ev) => {
    const key = mode === 'wave2' ? `${ev.id}:wave2` : ev.id
    if (postedSet.has(key)) return false
    // Don't promote an event today whose start hour has already passed
    if (mode === 'wave2' && ev.start_date === todayIso) {
      const startHr = parseStartHour24(ev.date_display)
      if (startHr !== null && startHr <= currentHourCt) return false
    }
    return true
  })
  if (eligible.length === 0) return null

  // Score candidates to prefer rich photography, Sentinel Takes, Independence events, and category variety
  const scored = eligible.map((ev) => {
    let score = 0
    if (mode === 'wave2' && Number(ev.featured_in_newsletter) === 1) score += 50
    if (mode === 'wave1' && Number(ev.featured_in_newsletter) === 1) score += 15
    if (ev.image_url && !/(?:logo|mymcpl|mcpl)/i.test(ev.image_url)) score += 25
    if (ev.sentinel_take && ev.sentinel_take.trim().length > 15) score += 18
    if (detectCity(ev) === 'Independence') score += 12
    if (/\bfree\b/i.test(String(ev.price || ''))) score += 6
    if (avoidCategory && ev.category_slug === avoidCategory) score -= 14
    return { ev, score }
  })

  scored.sort((a, b) => b.score - a.score)
  return scored[0]?.ev || null
}

export async function runSocialDrip(env: SocialEnv, now = new Date()): Promise<SocialDripResult> {
  const dripEnabled = await getSetting(env.DB, 'social_auto_drip')
  if (dripEnabled === '0') {
    return { ran: false, wave: 'none', reason: 'social_auto_drip is paused in /editor' }
  }

  const clock = getChicagoClock(now)
  if (clock.hour < 8 || clock.hour >= 20) {
    return { ran: false, wave: 'none', reason: `Outside daytime social window (${clock.hour}:00 CT)` }
  }

  const platforms = await getEnabledAutoPlatforms(env)
  if (platforms.length === 0) {
    return { ran: false, wave: 'none', reason: 'No social channels have auto_publish enabled & configured' }
  }

  const skipAlcohol = (await getSetting(env.DB, 'facebook_skip_alcohol')) !== '0'
  const lastSlot = (await getSetting(env.DB, 'social_drip_last_slot')) || ''
  const lastCat = (await getSetting(env.DB, 'social_drip_last_cat')) || ''
  const lastRoundupDate = (await getSetting(env.DB, 'social_drip_last_roundup_date')) || ''

  // -------------------------------------------------------------------------
  // WAVE 2A: Thursday Morning Weekly Weekend Roundup (1x/week >= 8 AM CT)
  // -------------------------------------------------------------------------
  if (clock.weekday === 'Thu' && clock.hour >= 8 && lastRoundupDate !== clock.dateIso) {
    const res = await publishRoundupToChannels(env, platforms, { skipAlcohol })
    const postedCount = res.results.filter((r) => r.ok && !r.skipped).length
    if (postedCount > 0) {
      await setSetting(env.DB, 'social_drip_last_roundup_date', clock.dateIso).catch(() => {})
    }
    return {
      ran: true,
      wave: 'wave2_roundup',
      slotKey: `${clock.dateIso}-roundup`,
      platforms,
      postedCount,
      reason: postedCount > 0 ? 'Published Thursday Weekly Weekend Roundup' : 'Roundup publish returned 0 posts',
    }
  }

  // -------------------------------------------------------------------------
  // WAVE 1: Mon, Tue, Wed — 2 Posts / Day ("Just Added / Plan Ahead")
  //   - AM Slot: 10 AM – 1:59 PM CT
  //   - PM Slot: 4 PM – 7:59 PM CT
  // -------------------------------------------------------------------------
  const isWave1Day = clock.weekday === 'Mon' || clock.weekday === 'Tue' || clock.weekday === 'Wed'
  if (isWave1Day) {
    const slot: 'am' | 'pm' | null =
      clock.hour >= 10 && clock.hour < 14 ? 'am' : clock.hour >= 16 && clock.hour < 20 ? 'pm' : null
    if (!slot) {
      return { ran: false, wave: 'none', reason: `Wave 1 waiting for AM (10-14 CT) or PM (16-20 CT) slot` }
    }
    const slotKey = `${clock.dateIso}-wave1-${slot}`
    if (lastSlot === slotKey) {
      return { ran: false, wave: 'none', reason: `Slot ${slotKey} already completed` }
    }

    const avoidCat = lastSlot.startsWith(clock.dateIso) ? lastCat || null : null
    const ev = await pickEventForWave(env, 'wave1', clock.dateIso, clock.hour, skipAlcohol, avoidCat)
    if (!ev) {
      return { ran: false, wave: 'wave1', slotKey, reason: 'No unposted upcoming Wave 1 events left' }
    }

    let postedCount = 0
    for (const platform of platforms) {
      const customMessage =
        platform === 'facebook' || platform === 'instagram'
          ? buildWave1Message(ev, platform, slot)
          : undefined
      const r = await publishEventToChannel(env, ev, platform, {
        force: false,
        customMessage,
        logEventId: ev.id,
      })
      if (r.ok && !r.skipped) postedCount++
    }

    if (postedCount > 0) {
      await setSetting(env.DB, 'social_drip_last_slot', slotKey).catch(() => {})
      if (ev.category_slug) {
        await setSetting(env.DB, 'social_drip_last_cat', ev.category_slug).catch(() => {})
      }
    }

    return {
      ran: true,
      wave: 'wave1',
      slotKey,
      eventTitle: ev.title,
      platforms,
      postedCount,
      reason: postedCount > 0 ? `Wave 1 (${slot.toUpperCase()}) spotlight posted: ${ev.title}` : 'Wave 1 post skipped/failed',
    }
  }

  // -------------------------------------------------------------------------
  // WAVE 2B: Thu PM + Fri/Sat/Sun AM & PM — Weekend Action Reminders (up to 2/day)
  //   - AM Slot (Fri/Sat/Sun only): 8 AM – 12:59 PM CT
  //   - PM Slot (Thu/Fri/Sat/Sun): 2 PM – 6:59 PM CT
  // -------------------------------------------------------------------------
  const isWave2Day =
    clock.weekday === 'Thu' || clock.weekday === 'Fri' || clock.weekday === 'Sat' || clock.weekday === 'Sun'
  if (isWave2Day) {
    const slot: 'am' | 'pm' | null =
      clock.weekday !== 'Thu' && clock.hour >= 8 && clock.hour < 13
        ? 'am'
        : clock.hour >= 14 && clock.hour < 19
          ? 'pm'
          : null
    if (!slot) {
      return { ran: false, wave: 'none', reason: `Wave 2 waiting for AM (8-13 CT) or PM (14-19 CT) slot` }
    }
    const slotKey = `${clock.dateIso}-wave2-${slot}`
    if (lastSlot === slotKey) {
      return { ran: false, wave: 'none', reason: `Slot ${slotKey} already completed` }
    }

    const avoidCat = lastSlot.startsWith(clock.dateIso) ? lastCat || null : null
    const ev = await pickEventForWave(env, 'wave2', clock.dateIso, clock.hour, skipAlcohol, avoidCat)
    if (!ev) {
      return { ran: false, wave: 'wave2_reminder', slotKey, reason: 'No unreminded events for today/tomorrow' }
    }

    const wave2LogId = `${ev.id}:wave2`
    let postedCount = 0
    for (const platform of platforms) {
      const customMessage =
        platform === 'facebook' || platform === 'instagram'
          ? buildWave2ReminderMessage(ev, platform, clock.dateIso)
          : undefined
      const r = await publishEventToChannel(env, ev, platform, {
        force: true,
        customMessage,
        logEventId: wave2LogId,
      })
      if (r.ok && !r.skipped) postedCount++
    }

    if (postedCount > 0) {
      await setSetting(env.DB, 'social_drip_last_slot', slotKey).catch(() => {})
      if (ev.category_slug) {
        await setSetting(env.DB, 'social_drip_last_cat', ev.category_slug).catch(() => {})
      }
    }

    return {
      ran: true,
      wave: 'wave2_reminder',
      slotKey,
      eventTitle: ev.title,
      platforms,
      postedCount,
      reason:
        postedCount > 0
          ? `Wave 2 weekend reminder (${slot.toUpperCase()}) posted: ${ev.title}`
          : 'Wave 2 reminder skipped/failed',
    }
  }

  return { ran: false, wave: 'none', reason: 'No active social drip slot' }
}
