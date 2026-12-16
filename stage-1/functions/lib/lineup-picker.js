/**
 * The Independence Sentinel — 1-Click Weekly Thursday Lineup Auto-Picker
 *
 * Scores approved website events for this coming weekend (Thu–Mon in America/Chicago)
 * using Independence-first editorial priorities, category/day diversity, first-party
 * 30-day reader click demand, poll ratings, freshness status, and editorial readiness.
 *
 * Returns:
 *   - featured (default 8 full picks, always including paid Sponsored Events)
 *   - quickHits (3–5 honorable mentions for compact "Also Worth Knowing" links)
 */

function getUpcomingWeekendBounds(now = new Date()) {
  const chicagoIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const [y, m, d] = chicagoIso.split('-').map(Number)
  const base = new Date(Date.UTC(y, m - 1, d, 18, 0, 0))
  const dow = base.getUTCDay() // 0=Sun..6=Sat
  const daysToThu = dow === 0 ? -3 : dow === 6 ? -2 : dow === 5 ? -1 : 4 - dow
  const thu = new Date(base.getTime() + daysToThu * 86400000)
  const mon = new Date(thu.getTime() + 4 * 86400000)
  const nextWeek = new Date(thu.getTime() + 10 * 86400000)
  const fmt = (dt) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt)
  return {
    todayIso: chicagoIso,
    startIso: fmt(thu),
    endIso: fmt(mon),
    fallbackEndIso: fmt(nextWeek),
  }
}

function detectCitySlug(ev) {
  const hay = `${ev.venue || ''} ${ev.source_name || ''} ${ev.title || ''}`.toLowerCase()
  if (/blue springs/.test(hay)) return 'blue-springs'
  if (/lee'?s summit/.test(hay)) return 'lees-summit'
  if (/sugar creek/.test(hay)) return 'sugar-creek'
  if (/grain valley/.test(hay)) return 'grain-valley'
  if (/raytown/.test(hay)) return 'raytown'
  if (/oak grove/.test(hay)) return 'oak-grove'
  return 'independence'
}

export async function pickWeeklyNewsletterLineup(env, { targetCount = 8, apply = false } = {}) {
  const count = Math.max(4, Math.min(12, parseInt(String(targetCount || 8), 10) || 8))
  const bounds = getUpcomingWeekendBounds()

  const [evRes, fpRes, evEngRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
              image_url, sentinel_take, description, source_name, age_restricted,
              featured_in_newsletter, is_paid_featured, verification_status, freshness_status
         FROM events
        WHERE status = 'approved'
          AND publish_to_site = 1
          AND start_date >= ?
          AND start_date <= ?
        ORDER BY start_date ASC, title ASC
        LIMIT 80`
    )
      .bind(bounds.todayIso, bounds.fallbackEndIso)
      .all()
      .catch(() =>
        env.DB.prepare(
          `SELECT id, slug, title, start_date, date_display, venue, price, category_slug,
                  image_url, sentinel_take, description, source_name, age_restricted,
                  featured_in_newsletter
             FROM events
            WHERE status = 'approved'
              AND publish_to_site = 1
              AND start_date >= ?
            ORDER BY start_date ASC, title ASC
            LIMIT 80`
        )
          .bind(bounds.todayIso)
          .all()
      ),
    env.DB.prepare(
      `SELECT category_slug, COUNT(*) AS cnt
         FROM first_party_events
        WHERE category_slug IS NOT NULL AND category_slug != 'sponsor'
          AND created_at >= datetime('now', '-30 days')
        GROUP BY category_slug`
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT entity_slug, SUM(weight) AS eng_score, COUNT(*) AS hits
         FROM first_party_events
        WHERE entity_slug IS NOT NULL
          AND event_type IN ('event_view', 'event_save', 'outbound_click')
          AND created_at >= datetime('now', '-14 days')
        GROUP BY entity_slug`
    )
      .all()
      .catch(() => ({ results: [] })),
  ])

  const allCandidates = (evRes.results || []).filter(
    (ev) => ev.freshness_status !== 'canceled' && ev.freshness_status !== 'broken_link'
  )

  // Prefer strictly this coming weekend (Thu–Mon), falling back to 10-day window if < targetCount
  const weekendCandidates = allCandidates.filter(
    (ev) => ev.start_date >= bounds.startIso && ev.start_date <= bounds.endIso
  )
  const pool = weekendCandidates.length >= Math.min(6, count) ? weekendCandidates : allCandidates

  // Normalize 30-day first-party category click demand into 0..18 boost points
  const clickMap = {}
  let maxClicks = 1
  for (const r of fpRes.results || []) {
    const n = Number(r.cnt) || 0
    clickMap[r.category_slug] = n
    if (n > maxClicks) maxClicks = n
  }

  // Normalize 14-day per-event engagement (saves + outbound clicks + views) into 0..22 trending boost points
  const eventEngMap = {}
  let maxEventEng = 1
  for (const r of evEngRes.results || []) {
    const scoreVal = Number(r.eng_score) || 0
    if (r.entity_slug && scoreVal > 0) {
      eventEngMap[r.entity_slug] = scoreVal
      if (scoreVal > maxEventEng) maxEventEng = scoreVal
    }
  }

  // Compute base score for each candidate
  const scored = pool.map((ev) => {
    const city = detectCitySlug(ev)
    const cat = ev.category_slug || 'community'
    const reasons = []
    let score = 0

    if (Number(ev.is_paid_featured) === 1) {
      score += 1000
      reasons.push('Paid Sponsored Event')
    }
    if (ev.start_date >= bounds.startIso && ev.start_date <= bounds.endIso) {
      score += 25
      reasons.push('This Weekend')
    }
    if (city === 'independence') {
      score += 30
      reasons.push('Independence Priority')
    } else {
      score += 12
      reasons.push('Eastern Jackson County')
    }
    if (ev.image_url) {
      score += 16
      reasons.push('Has Photo (High Social Reach)')
    }
    if (ev.sentinel_take && String(ev.sentinel_take).trim().length >= 20) {
      score += 10
      reasons.push("Has Sentinel's Take")
    }
    if (ev.verification_status === 'verified') {
      score += 10
      reasons.push('Claude Verified')
    }
    if (/\bfree\b/i.test(String(ev.price || ''))) {
      score += 8
      reasons.push('Free Admission')
    }
    if (ev.freshness_status === 'sold_out') {
      score -= 40
      reasons.push('Sold Out')
    }

    const catClicks = clickMap[cat] || 0
    if (catClicks > 0) {
      const demandBoost = Math.round((catClicks / maxClicks) * 18)
      score += demandBoost
      reasons.push(`High Reader Demand (+${demandBoost})`)
    }

    const evEng = eventEngMap[ev.slug] || 0
    if (evEng > 0) {
      const trendBoost = Math.max(4, Math.round((evEng / maxEventEng) * 22))
      score += trendBoost
      reasons.push(`Trending on Site (+${trendBoost})`)
    }

    return { ev, city, cat, baseScore: score, reasons }
  })

  // Greedy diversity-aware selection:
  //   - Guarantee paid events first
  //   - Cap any single category at 2 (unless pool is small)
  //   - Cap 21+ alcohol events at 2 so the main issue stays broadly welcoming
  //   - Target ~65-75% Independence + ~25-35% standout Eastern Jackson County
  const remaining = [...scored]
  const chosen = []
  const catCounts = {}
  const dayCounts = {}
  let age21Count = 0
  let regionalCount = 0
  const maxRegional = Math.max(2, Math.floor(count * 0.35))

  while (chosen.length < count && remaining.length > 0) {
    let bestIdx = 0
    let bestEff = -Infinity
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i]
      let eff = item.baseScore
      const isPaid = Number(item.ev.is_paid_featured) === 1
      if (!isPaid) {
        const cCnt = catCounts[item.cat] || 0
        if (cCnt >= 2) eff -= 45
        else if (cCnt === 1) eff -= 12

        const dCnt = dayCounts[item.ev.start_date] || 0
        if (dCnt >= 3) eff -= 14

        if (Number(item.ev.age_restricted) === 1 && age21Count >= 2) {
          eff -= 50
        }
        if (item.city !== 'independence' && regionalCount >= maxRegional) {
          eff -= 28
        }
      }
      if (eff > bestEff) {
        bestEff = eff
        bestIdx = i
      }
    }

    const pick = remaining.splice(bestIdx, 1)[0]
    chosen.push(pick)
    catCounts[pick.cat] = (catCounts[pick.cat] || 0) + 1
    dayCounts[pick.ev.start_date] = (dayCounts[pick.ev.start_date] || 0) + 1
    if (Number(pick.ev.age_restricted) === 1) age21Count++
    if (pick.city !== 'independence') regionalCount++
  }

  // Sort final featured picks chronologically (with paid featured cleanly near top if same day)
  chosen.sort((a, b) => {
    if (a.ev.start_date !== b.ev.start_date) return a.ev.start_date.localeCompare(b.ev.start_date)
    return (Number(b.ev.is_paid_featured) || 0) - (Number(a.ev.is_paid_featured) || 0)
  })

  // Pick 3–5 remaining top events as "Also Worth Knowing" quick hits
  const quickHits = remaining
    .sort((a, b) => b.baseScore - a.baseScore)
    .slice(0, 5)
    .map((item) => ({
      id: item.ev.id,
      slug: item.ev.slug,
      title: item.ev.title,
      start_date: item.ev.start_date,
      date_display: item.ev.date_display,
      venue: item.ev.venue,
      price: item.ev.price,
      category_slug: item.cat,
      city: item.city,
    }))

  if (apply && chosen.length > 0) {
    // Clear previous non-paid newsletter stars, then star the newly picked lineup
    await env.DB.prepare(
      `UPDATE events
          SET featured_in_newsletter = 0, updated_at = datetime('now')
        WHERE featured_in_newsletter = 1 AND COALESCE(is_paid_featured, 0) = 0`
    )
      .run()
      .catch(() =>
        env.DB.prepare(`UPDATE events SET featured_in_newsletter = 0 WHERE featured_in_newsletter = 1`).run()
      )

    for (const item of chosen) {
      await env.DB.prepare(
        `UPDATE events SET featured_in_newsletter = 1, updated_at = datetime('now') WHERE id = ?`
      )
        .bind(item.ev.id)
        .run()
    }
  }

  return {
    window: { startIso: bounds.startIso, endIso: bounds.endIso },
    applied: Boolean(apply),
    targetCount: count,
    featuredCount: chosen.length,
    featured: chosen.map((item) => ({
      id: item.ev.id,
      slug: item.ev.slug,
      title: item.ev.title,
      start_date: item.ev.start_date,
      date_display: item.ev.date_display,
      venue: item.ev.venue,
      price: item.ev.price,
      category_slug: item.cat,
      city: item.city,
      score: item.baseScore,
      reasons: item.reasons,
    })),
    quickHits,
  }
}
