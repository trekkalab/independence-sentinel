/**
 * Shared Upcoming / Ongoing Event Filtering & Deduplication Helpers
 *
 * Used by both GET /api/events and the edge homepage renderer (_middleware.js)
 * so the front page and full calendar ALWAYS show live upcoming or currently
 * ongoing events in America/Chicago time — never expired past events.
 */

const MONTH_MAP = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
}

export function getChicagoTodayIso(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export function formatChicagoDisplayDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(now)
}

export function formatChicagoShortDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(now)
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function buildIso(year, month, day) {
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return ''
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/**
 * Resolves the effective end date (YYYY-MM-DD) for an event.
 * Supports multi-day runs whose date_display or venue states an end date
 * such as "Thru Dec 30", "November 19 - December 30, 2026", "Dec. 16 - Apr. 4",
 * or "Apr. 9 - 11". Falls back to start_date for single-day events.
 */
export function resolveEventEndDate(ev) {
  const startIso = String((ev && ev.start_date) || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso)) {
    return { startIso: '', endIso: '' }
  }

  const [startYear, startMonth] = startIso.split('-').map(Number)
  const text = `${String((ev && ev.date_display) || '')} ${String((ev && ev.venue) || '')}`

  // Pattern 1: "Thru Dec 30", "Through December 30, 2026", "- December 30, 2026", "to Apr. 4"
  const monthEndRe =
    /(?:thru|through|[-–—]|to)\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/gi
  let match
  let bestEndIso = startIso
  while ((match = monthEndRe.exec(text)) !== null) {
    const monKey = match[1].toLowerCase()
    const endMonth = MONTH_MAP[monKey]
    const endDay = parseInt(match[2], 10)
    let endYear = match[3] ? parseInt(match[3], 10) : startYear
    if (!match[3] && endMonth < startMonth) {
      // Cross-year range like "Dec. 16 - Apr. 4"
      endYear = startYear + 1
    }
    const candidate = buildIso(endYear, endMonth, endDay)
    if (candidate && candidate > bestEndIso) {
      bestEndIso = candidate
    }
  }

  // Pattern 2: same-month numeric range like "Apr. 9 - 11" or "December 17 to 20"
  if (bestEndIso === startIso) {
    const sameMonthRe =
      /(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?\s*(?:[-–—]|to)\s*(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i
    const m2 = text.match(sameMonthRe)
    if (m2) {
      const endMonth = MONTH_MAP[m2[1].toLowerCase()]
      const endDay = parseInt(m2[2], 10)
      const endYear = m2[3] ? parseInt(m2[3], 10) : startYear
      const candidate = buildIso(endYear, endMonth, endDay)
      if (candidate && candidate > bestEndIso) {
        bestEndIso = candidate
      }
    }
  }

  return { startIso, endIso: bestEndIso }
}

export function isUpcomingOrOngoing(ev, todayIso) {
  const { startIso, endIso } = resolveEventEndDate(ev)
  if (!startIso) return false
  return endIso >= todayIso
}

function normalizeTitleTokens(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['the', 'and', 'for', 'with', 'at', 'of', 'in', 'on'].includes(w))
}

function normalizeVenueKey(venue) {
  return String(venue || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 3)
    .join(' ')
}

function areNearDuplicateEvents(a, b) {
  const aDate = String(a.start_date || '').slice(0, 10)
  const bDate = String(b.start_date || '').slice(0, 10)
  const aEnd = resolveEventEndDate(a).endIso
  const bEnd = resolveEventEndDate(b).endIso

  // Exact same start date OR both ongoing with exact same end date
  const sameWindow = aDate === bDate || (aEnd && bEnd && aEnd === bEnd && aEnd !== aDate)
  if (!sameWindow) return false

  const aNorm = String(a.title || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const bNorm = String(b.title || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!aNorm || !bNorm) return false
  if (aNorm === bNorm || aNorm.includes(bNorm) || bNorm.includes(aNorm)) return true

  // Check venue match + token overlap (handles typos like "Stephanie Skyes Trio" vs "Stephanie Sykes Trio")
  const aVenue = normalizeVenueKey(a.venue)
  const bVenue = normalizeVenueKey(b.venue)
  if (aVenue && bVenue && (aVenue === bVenue || aVenue.includes(bVenue) || bVenue.includes(aVenue))) {
    const aToks = normalizeTitleTokens(a.title)
    const bToks = normalizeTitleTokens(b.title)
    if (aToks.length > 0 && bToks.length > 0) {
      let overlap = 0
      for (const t of aToks) {
        if (bToks.some((bt) => bt === t || (t.length >= 4 && bt.length >= 4 && bt.slice(0, 3) === t.slice(0, 3)))) {
          overlap++
        }
      }
      const minLen = Math.min(aToks.length, bToks.length)
      if (overlap >= Math.max(1, Math.ceil(minLen * 0.65))) return true
    }
  }
  return false
}

function scoreEventRichness(ev) {
  let score = 0
  if (ev.featured_in_newsletter) score += 20
  if (ev.sentinel_take && String(ev.sentinel_take).trim().length > 10) score += 15
  if (ev.image_url && String(ev.image_url).startsWith('/images/events/')) score += 10
  else if (ev.image_url && String(ev.image_url).trim()) score += 4
  if (ev.description && String(ev.description).trim().length > 30) score += 5
  const price = String(ev.price || '').trim().toLowerCase()
  if (price && price !== 'varies' && !price.startsWith('check')) score += 3
  return score
}

/**
 * Deduplicates near-identical events on the same date/window, keeping the richest listing.
 */
export function dedupeUpcomingEvents(events) {
  const kept = []
  for (const ev of events || []) {
    const existingIdx = kept.findIndex((k) => areNearDuplicateEvents(k, ev))
    if (existingIdx === -1) {
      kept.push(ev)
    } else if (scoreEventRichness(ev) > scoreEventRichness(kept[existingIdx])) {
      kept[existingIdx] = ev
    }
  }
  return kept
}

export function isIndependenceLocal(ev) {
  const text = `${ev.venue || ''} ${ev.title || ''}`
  const otherCities =
    /\b(blue springs|lee['’]?s summit|sugar creek|grain valley|raytown|oak grove|buckner|lone jack|lake lotawana)\b/i
  return !otherCities.test(text)
}

/**
 * Selects and orders live upcoming/ongoing events for the front page.
 */
export function prepareHomepageEvents(rawEvents, todayIso) {
  const eligible = (rawEvents || []).filter((ev) => {
    if (!ev || ev.age_restricted) return false
    const status = String(ev.freshness_status || 'ok').toLowerCase()
    if (status === 'canceled' || status === 'broken_link') return false
    return isUpcomingOrOngoing(ev, todayIso)
  })

  const deduped = dedupeUpcomingEvents(eligible)

  // Sort by effective upcoming date (ongoing events use todayIso so they surface now),
  // prioritizing editorial takes / Independence listings among events on the same effective day.
  deduped.sort((a, b) => {
    const aDates = resolveEventEndDate(a)
    const bDates = resolveEventEndDate(b)
    const aEff = aDates.startIso >= todayIso ? aDates.startIso : todayIso
    const bEff = bDates.startIso >= todayIso ? bDates.startIso : todayIso
    if (aEff !== bEff) return aEff.localeCompare(bEff)

    // Prefer single-day or soon-ending events over season-long schedules when tied on todayIso
    if (aDates.endIso !== bDates.endIso) return aDates.endIso.localeCompare(bDates.endIso)

    const aRank = scoreEventRichness(a) + (isIndependenceLocal(a) ? 6 : 0)
    const bRank = scoreEventRichness(b) + (isIndependenceLocal(b) ? 6 : 0)
    if (aRank !== bRank) return bRank - aRank

    return String(a.title || '').localeCompare(String(b.title || ''))
  })

  return deduped
}
