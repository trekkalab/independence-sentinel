/**
 * Add-to-Calendar Helpers (.ics RFC 5545 + Google Calendar 1-Tap URL)
 *
 * Used across /events/<slug>, /api/calendar/<slug>.ics, and Thursday newsletter cards.
 */

const SITE_ORIGIN = 'https://independencesentinel.com'

function parseStartTime(dateDisplay) {
  const s = String(dateDisplay || '')
  // Matches e.g. "6:00 p.m.", "6 p.m.", "9:30 a.m.", "11 am", "1:00 PM"
  const m = s.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i)
  if (!m) return null
  let hour = parseInt(m[1], 10)
  const minute = m[2] ? parseInt(m[2], 10) : 0
  const isPm = m[3].toLowerCase().startsWith('p')
  if (isPm && hour < 12) hour += 12
  if (!isPm && hour === 12) hour = 0
  return { hour, minute }
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function nextDateIso(isoDate) {
  const [y, m, d] = isoDate.split('-').map((x) => parseInt(x, 10))
  const dt = new Date(Date.UTC(y, m - 1, d + 1))
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}`
}

function formatLocalStamp(isoDate, hour, minute) {
  const [y, m, d] = isoDate.split('-').map((x) => parseInt(x, 10))
  const dt = new Date(Date.UTC(y, m - 1, d, hour, minute, 0))
  return (
    `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}` +
    `T${pad2(dt.getUTCHours())}${pad2(dt.getUTCMinutes())}00`
  )
}

export function buildCalendarDates(startDate, dateDisplay) {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ''))
    ? String(startDate)
    : new Date().toISOString().slice(0, 10)
  const compactDate = cleanDate.replace(/-/g, '')
  const parsedTime = parseStartTime(dateDisplay)

  if (!parsedTime) {
    return {
      allDay: true,
      start: compactDate,
      end: nextDateIso(cleanDate),
    }
  }

  return {
    allDay: false,
    start: formatLocalStamp(cleanDate, parsedTime.hour, parsedTime.minute),
    end: formatLocalStamp(cleanDate, parsedTime.hour + 2, parsedTime.minute),
  }
}

export function buildGoogleCalendarUrl(ev) {
  const dates = buildCalendarDates(ev.start_date, ev.date_display)
  const eventUrl = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`
  const detailsParts = []
  if (ev.sentinel_take) detailsParts.push(`The Sentinel's Take: ${ev.sentinel_take}`)
  else if (ev.description) detailsParts.push(ev.description)
  if (ev.price) detailsParts.push(`Admission: ${ev.price}`)
  detailsParts.push(`Full details & verification: ${eventUrl}`)

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: String(ev.title || 'Local Event'),
    dates: `${dates.start}/${dates.end}`,
    ctz: 'America/Chicago',
    location: `${ev.venue || 'Independence, MO'}`,
    details: detailsParts.join('\n\n'),
  })
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

export function buildIcsDownloadUrl(ev) {
  return `${SITE_ORIGIN}/api/calendar/${encodeURIComponent(ev.slug)}.ics`
}

function escapeIcsText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

export function buildIcsContent(ev) {
  const dates = buildCalendarDates(ev.start_date, ev.date_display)
  const eventUrl = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`
  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const detailsParts = []
  if (ev.sentinel_take) detailsParts.push(`The Sentinel's Take: ${ev.sentinel_take}`)
  else if (ev.description) detailsParts.push(ev.description)
  if (ev.price) detailsParts.push(`Admission: ${ev.price}`)
  detailsParts.push(`Details: ${eventUrl}`)

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Independence Sentinel//Events Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${ev.slug}@independencesentinel.com`,
    `DTSTAMP:${dtStamp}`,
    dates.allDay
      ? `DTSTART;VALUE=DATE:${dates.start}`
      : `DTSTART;TZID=America/Chicago:${dates.start}`,
    dates.allDay
      ? `DTEND;VALUE=DATE:${dates.end}`
      : `DTEND;TZID=America/Chicago:${dates.end}`,
    `SUMMARY:${escapeIcsText(ev.title || 'Local Event')}`,
    `LOCATION:${escapeIcsText(ev.venue || 'Independence, MO')}`,
    `DESCRIPTION:${escapeIcsText(detailsParts.join('\n\n'))}`,
    `URL:${eventUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.join('\r\n') + '\r\n'
}
