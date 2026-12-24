/**
 * Worker-side typed Holiday Context helper for automatic Thursday newsletters.
 * Mirrors stage-1/functions/lib/holidays.js so Gemini's Thursday morning intro
 * naturally acknowledges holidays falling on Thursday or approaching within 7 days.
 */

export interface HolidayPromptContext {
  name: string
  date: string
  daysUntil: number
  isToday: boolean
  tone: 'warm' | 'witty' | 'dignified'
  promptContext: string
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const offset = (weekday - firstDow + 7) % 7
  return isoDate(year, month, 1 + offset + (nth - 1) * 7)
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastDow = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay()
  const back = (lastDow - weekday + 7) % 7
  return isoDate(year, month, lastDay - back)
}

function easterSundayIso(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return isoDate(year, month, day)
}

interface HolidayEntry {
  date: string
  name: string
  tone: 'warm' | 'witty' | 'dignified'
  priority: number
}

function buildYearHolidays(year: number): HolidayEntry[] {
  return [
    { date: isoDate(year, 1, 1), name: "New Year's Day", tone: 'warm', priority: 10 },
    { date: nthWeekdayOfMonth(year, 1, 1, 3), name: 'Martin Luther King Jr. Day', tone: 'dignified', priority: 7 },
    { date: isoDate(year, 2, 14), name: "Valentine's Day", tone: 'witty', priority: 8 },
    { date: nthWeekdayOfMonth(year, 2, 1, 3), name: "Presidents' Day", tone: 'warm', priority: 6 },
    { date: isoDate(year, 3, 17), name: "St. Patrick's Day", tone: 'witty', priority: 7 },
    { date: easterSundayIso(year), name: 'Easter Sunday', tone: 'warm', priority: 9 },
    { date: nthWeekdayOfMonth(year, 5, 0, 2), name: "Mother's Day", tone: 'warm', priority: 8 },
    { date: lastWeekdayOfMonth(year, 5, 1), name: 'Memorial Day', tone: 'dignified', priority: 10 },
    { date: isoDate(year, 6, 19), name: 'Juneteenth', tone: 'dignified', priority: 8 },
    { date: nthWeekdayOfMonth(year, 6, 0, 3), name: "Father's Day", tone: 'warm', priority: 8 },
    { date: isoDate(year, 7, 4), name: 'Independence Day', tone: 'warm', priority: 10 },
    { date: nthWeekdayOfMonth(year, 9, 1, 1), name: 'Labor Day', tone: 'warm', priority: 9 },
    { date: isoDate(year, 10, 31), name: 'Halloween', tone: 'witty', priority: 9 },
    { date: isoDate(year, 11, 11), name: 'Veterans Day', tone: 'dignified', priority: 9 },
    { date: nthWeekdayOfMonth(year, 11, 4, 4), name: 'Thanksgiving', tone: 'warm', priority: 10 },
    { date: isoDate(year, 12, 24), name: 'Christmas Eve', tone: 'warm', priority: 10 },
    { date: isoDate(year, 12, 25), name: 'Christmas Day', tone: 'warm', priority: 10 },
    { date: isoDate(year, 12, 31), name: "New Year's Eve", tone: 'warm', priority: 10 },
  ]
}

function dayDiffIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T12:00:00Z`)
  const b = Date.parse(`${toIso}T12:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b)) return 999
  return Math.round((b - a) / 86400000)
}

function formatHolidayWeekday(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)))
}

export function getHolidayContextForDate(issueDateIso: string): HolidayPromptContext | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(issueDateIso || ''))) return null
  const year = parseInt(issueDateIso.slice(0, 4), 10)
  const candidates = [...buildYearHolidays(year), ...buildYearHolidays(year + 1)]

  const matches = candidates
    .map((h) => ({ ...h, daysUntil: dayDiffIso(issueDateIso, h.date) }))
    .filter((h) => h.daysUntil >= 0 && h.daysUntil <= 7)

  if (matches.length === 0) return null

  matches.sort((a, b) => {
    const aToday = a.daysUntil === 0 ? 0 : 1
    const bToday = b.daysUntil === 0 ? 0 : 1
    if (aToday !== bToday) return aToday - bToday
    if (b.priority !== a.priority) return b.priority - a.priority
    return a.daysUntil - b.daysUntil
  })

  const primary = matches[0]
  const isToday = primary.daysUntil === 0
  const secondary = matches.find((m) => m.name !== primary.name && m.daysUntil <= 2) || null
  const whenLabel = isToday
    ? 'today'
    : primary.daysUntil === 1
      ? 'tomorrow'
      : `on ${formatHolidayWeekday(primary.date)}`

  const toneNote =
    primary.tone === 'dignified'
      ? 'Keep the holiday mention warm, sincere, and dignified (no jokes or flippant humor).'
      : 'Keep the holiday mention warm, neighborly, and lightly witty in Sentinel broadsheet voice (never corny, no emojis).'

  const promptContext = isToday
    ? `Holiday context: Today (${issueDateIso}) is ${primary.name}${secondary ? ` (with ${secondary.name} ${secondary.daysUntil === 1 ? 'tomorrow' : 'right ahead'})` : ''}. Naturally acknowledge ${primary.name} in your opening sentence. ${toneNote}`
    : `Holiday context: ${primary.name} is approaching ${whenLabel} (${primary.date}). Naturally mention the upcoming ${primary.name} holiday in your intro. ${toneNote}`

  return {
    name: primary.name,
    date: primary.date,
    daysUntil: primary.daysUntil,
    isToday,
    tone: primary.tone,
    promptContext,
  }
}
