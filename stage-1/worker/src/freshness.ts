/**
 * The Independence Sentinel — Tiered Published-Event Freshness Checker
 *
 * Re-verifies live published upcoming events on a proximity schedule:
 *   - Day-of / < 24 hours out: re-check every 4 hours
 *   - 2 to 14 days out:        re-check every 24 hours
 *   - 15 to 60+ days out:      re-check every 7 days
 *
 * Detects broken links (404/410), cancellations, postponements, and sold-out
 * notices on the sanitized primary source page, flags the event in D1, and
 * alerts the editor via push notification so readers never drive to a canceled event.
 */

import { deepSanitizeExternalHtml } from './verifier'
import { safeFetchPublicUrl } from './safe-fetch'

const CANCELED_RE = /\b(event\s+(?:is\s+|has\s+been\s+)?cancell?ed|cancell?ed\s+due\s+to|this\s+event\s+has\s+been\s+postponed|postponed\s+until|rescheduled\s+to|has\s+been\s+cancell?ed)\b/i
const SOLD_OUT_RE = /\b(sold\s*out|no\s+tickets\s+(?:left|remaining|available)|event\s+is\s+at\s+capacity|registration\s+(?:is\s+)?full)\b/i

export interface FreshnessCheckSummary {
  checked: number
  okCount: number
  flaggedCount: number
  flaggedItems: Array<{
    id: string
    title: string
    startDate: string
    status: 'canceled' | 'sold_out' | 'broken_link' | 'changed'
    notes: string
  }>
}

function getTodayChicagoIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function isDueForFreshnessCheck(startDateIso: string, lastCheckedAt: string | null, todayIso: string): boolean {
  if (!lastCheckedAt) return true
  const lastMs = Date.parse(lastCheckedAt.includes('T') ? lastCheckedAt : `${lastCheckedAt.replace(' ', 'T')}Z`)
  if (Number.isNaN(lastMs)) return true
  const ageHours = (Date.now() - lastMs) / 3600000

  const startMs = Date.parse(`${startDateIso}T12:00:00Z`)
  const todayMs = Date.parse(`${todayIso}T12:00:00Z`)
  const daysAway = (startMs - todayMs) / 86400000

  if (daysAway <= 1) return ageHours >= 4       // Day-of / tomorrow: every 4 hours
  if (daysAway <= 14) return ageHours >= 24     // Next 2 weeks: every 24 hours
  return ageHours >= 168                        // 15+ days out: once per week
}

function extractRelevantExcerpt(sanitizedText: string, title: string): string {
  const lower = sanitizedText.toLowerCase()
  const keywords = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4)
    .slice(0, 4)

  for (const kw of keywords) {
    const idx = lower.indexOf(kw)
    if (idx !== -1) {
      const start = Math.max(0, idx - 180)
      const end = Math.min(sanitizedText.length, idx + 450)
      return sanitizedText.slice(start, end)
    }
  }
  return sanitizedText.slice(0, 1200)
}

export async function runPublishedEventFreshnessCheck(
  db: D1Database,
  opts: { limit?: number; forceAll?: boolean } = {}
): Promise<FreshnessCheckSummary> {
  const limit = Math.max(1, Math.min(15, opts.limit || 8))
  const todayIso = getTodayChicagoIso()

  const rowsRes = await db
    .prepare(
      `SELECT id, slug, title, start_date, date_display, verify_url,
              last_freshness_check_at, freshness_status
         FROM events
        WHERE status = 'approved'
          AND publish_to_site = 1
          AND start_date >= ?
          AND verify_url IS NOT NULL
          AND verify_url != ''
        ORDER BY start_date ASC, last_freshness_check_at ASC
        LIMIT 60`
    )
    .bind(todayIso)
    .all<any>()
    .catch(() => ({ results: [] }))

  const allUpcoming = rowsRes.results || []
  const due = (opts.forceAll
    ? allUpcoming
    : allUpcoming.filter((ev) => isDueForFreshnessCheck(ev.start_date, ev.last_freshness_check_at, todayIso))
  ).slice(0, limit)

  const summary: FreshnessCheckSummary = {
    checked: due.length,
    okCount: 0,
    flaggedCount: 0,
    flaggedItems: [],
  }

  for (const ev of due) {
    let nextStatus: 'ok' | 'canceled' | 'sold_out' | 'broken_link' | 'changed' = 'ok'
    let nextNotes = `Confirmed live on ${todayIso}.`

    try {
      const res = await safeFetchPublicUrl(
        ev.verify_url,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          },
        },
        { maxHops: 3, timeoutMs: 6500 }
      )

      if (res.status === 404 || res.status === 410) {
        nextStatus = 'broken_link'
        nextNotes = `Official source page returned HTTP ${res.status} — event may have been removed or moved.`
      } else if (res.ok) {
        const raw = await res.text()
        const { sanitized } = deepSanitizeExternalHtml(raw, 12000)
        const excerpt = extractRelevantExcerpt(sanitized, ev.title || '')

        if (CANCELED_RE.test(excerpt)) {
          nextStatus = 'canceled'
          nextNotes = 'Source page mentions cancellation/postponement near this event title. Please confirm immediately.'
        } else if (SOLD_OUT_RE.test(excerpt)) {
          nextStatus = 'sold_out'
          nextNotes = 'Source page indicates Sold Out / At Capacity near this event title.'
        } else {
          nextStatus = 'ok'
          nextNotes = `Source page live (HTTP ${res.status}), no cancellation detected.`
        }
      } else {
        // Transient 5xx/403 — don't falsely alarm; just record check timestamp
        nextStatus = (ev.freshness_status as any) || 'ok'
        nextNotes = `Source returned HTTP ${res.status} (will retry on next tier check).`
      }
    } catch {
      nextStatus = (ev.freshness_status as any) || 'ok'
      nextNotes = 'Source check timed out (will retry on next tier check).'
    }

    await db
      .prepare(
        `UPDATE events
            SET last_freshness_check_at = datetime('now'),
                freshness_status = ?,
                freshness_notes = ?,
                updated_at = datetime('now')
          WHERE id = ?`
      )
      .bind(nextStatus, nextNotes, ev.id)
      .run()
      .catch(() => {})

    if (nextStatus === 'ok') {
      summary.okCount++
    } else {
      summary.flaggedCount++
      // Only include newly-flagged items (or always include when forceAll) so we don't spam repeat alerts
      if (opts.forceAll || ev.freshness_status !== nextStatus) {
        summary.flaggedItems.push({
          id: ev.id,
          title: ev.title,
          startDate: ev.start_date,
          status: nextStatus,
          notes: nextNotes,
        })
      }
    }
  }

  return summary
}
