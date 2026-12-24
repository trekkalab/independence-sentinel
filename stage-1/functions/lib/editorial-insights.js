/**
 * The Independence Sentinel | Editorial & Sponsorship Intelligence Engine
 *
 * Combines:
 *   1. 1-Click Thursday Reader Poll ratings & comments (`issue_feedback`)
 *   2. Subscriber city & category demand (`subscribers.cities_json`, `preferences_json`)
 *   3. Postmark email opens & clicks (`issue_sends`, `postmark_events`)
 *   4. Imported Google Search Console (GSC), Google Analytics 4 (GA4), & Microsoft Clarity snapshots
 *
 * Produces actionable editorial tuning guidance (automatically fed to the AI Gatherer
 * once threshold is met) and factual Sponsor Proof metrics for /advertise pitches.
 */

export const LEARNING_VOTE_THRESHOLD = 10

const CATEGORY_LABELS = {
  'arts-culture': 'Arts & Performances',
  'food-markets': 'Dining, Coffee & Markets',
  family: 'Family & Kids',
  outdoors: 'Parks & Outdoors',
  community: 'Civic & Community',
  music: 'Live Music & Evenings',
  history: 'Historic Sites & Tours',
  schools: 'High School Events',
}

const CITY_LABELS = {
  independence: 'Independence',
  'blue-springs': 'Blue Springs',
  'lees-summit': "Lee's Summit",
  'sugar-creek': 'Sugar Creek',
  'grain-valley': 'Grain Valley',
  raytown: 'Raytown',
  'oak-grove': 'Oak Grove',
}

function safeJson(raw, fallback) {
  if (!raw) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

/**
 * Simple RFC 4180 CSV parser supporting quoted fields with commas.
 */
export function parseCsvRows(csvText) {
  const lines = String(csvText || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length < 2) return []

  function splitLine(line) {
    const cols = []
    let cur = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = !inQuotes
        }
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim())
        cur = ''
      } else {
        cur += ch
      }
    }
    cols.push(cur.trim())
    return cols
  }

  const headers = splitLine(lines[0]).map((h) => h.toLowerCase())
  const rows = []
  for (let i = 1; i < lines.length && rows.length < 500; i++) {
    const vals = splitLine(lines[i])
    const obj = {}
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? ''
    })
    rows.push(obj)
  }
  return rows
}

function parseNum(v) {
  const cleaned = String(v || '').replace(/[%,$\s]/g, '')
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : 0
}

/**
 * Parse uploaded/pasted CSV from Google Search Console, GA4, or Clarity into a normalized snapshot.
 */
export function parseAnalyticsImport({ source, periodLabel, csvText, summaryOverrides, notes }) {
  const rows = csvText ? parseCsvRows(csvText) : []
  let summary = Object.assign({}, summaryOverrides || {})
  let topQueries = []
  let topPages = []

  if (source === 'gsc' && rows.length > 0) {
    let totalClicks = 0
    let totalImpressions = 0
    let weightedPos = 0

    for (const r of rows) {
      const query = r['top queries'] || r['query'] || r['queries'] || ''
      const page = r['top pages'] || r['page'] || r['pages'] || r['url'] || ''
      const clicks = parseNum(r['clicks'])
      const impressions = parseNum(r['impressions'])
      const ctr = parseNum(r['ctr'])
      const pos = parseNum(r['position'])
      totalClicks += clicks
      totalImpressions += impressions
      weightedPos += pos * Math.max(1, impressions)

      if (query) {
        topQueries.push({ query, clicks, impressions, ctr, position: pos })
      } else if (page) {
        topPages.push({ page, clicks, impressions, ctr, position: pos })
      }
    }

    topQueries.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    topPages.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    topQueries = topQueries.slice(0, 25)
    topPages = topPages.slice(0, 25)

    summary = Object.assign(
      {
        clicks: totalClicks,
        impressions: totalImpressions,
        ctrPct: totalImpressions > 0 ? Number(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0,
        avgPosition:
          totalImpressions > 0 ? Number((weightedPos / totalImpressions).toFixed(1)) : 0,
        rowCount: rows.length,
      },
      summaryOverrides || {}
    )
  } else if (source === 'ga4' && rows.length > 0) {
    let totalViews = 0
    let totalUsers = 0
    let totalSessions = 0

    for (const r of rows) {
      const page =
        r['page path and screen class'] ||
        r['page path'] ||
        r['landing page'] ||
        r['page title'] ||
        Object.values(r)[0] ||
        ''
      const views = parseNum(r['views'] || r['screen page views'] || r['pageviews'])
      const users = parseNum(r['active users'] || r['users'] || r['total users'])
      const sessions = parseNum(r['sessions'] || r['engaged sessions'])
      totalViews += views
      totalUsers += users
      totalSessions += sessions
      if (page) {
        topPages.push({ page, views, users, sessions })
      }
    }

    topPages.sort((a, b) => b.views - a.views || b.users - a.users)
    topPages = topPages.slice(0, 25)
    summary = Object.assign(
      {
        views: totalViews,
        users: totalUsers,
        sessions: totalSessions,
        rowCount: rows.length,
      },
      summaryOverrides || {}
    )
  } else if (source === 'clarity') {
    summary = Object.assign(
      {
        sessions: parseNum(summaryOverrides && summaryOverrides.sessions),
        scrollDepthPct: parseNum(summaryOverrides && summaryOverrides.scrollDepthPct),
        rageClicks: parseNum(summaryOverrides && summaryOverrides.rageClicks),
        deadClicks: parseNum(summaryOverrides && summaryOverrides.deadClicks),
      },
      summaryOverrides || {}
    )
  }

  return {
    source,
    periodLabel: periodLabel || `Snapshot ${new Date().toISOString().slice(0, 10)}`,
    summary,
    topQueries,
    topPages,
    notes: notes || '',
  }
}

export async function buildEditorialInsights(env) {
  if (!env || !env.DB) {
    return null
  }

  const ADVERTISER_VERTICALS = {
    'food-markets': 'Restaurants, coffee shops, bakeries, breweries, grocery & local markets',
    family: 'Family dining, pediatricians, dentists, youth sports, camps & attractions',
    music: 'Live music venues, bars, date-night dining, ticketed concerts & sound',
    'arts-culture': 'Galleries, theaters, boutiques, wineries, interior & creative services',
    outdoors: 'Outdoor gear, lawn/garden, home improvement, fitness & pet services',
    history: 'Heritage tourism, boutique lodging (Three Trails Lofts), museums & tours',
    community: 'Local retail, real estate, insurance, credit unions & civic sponsors',
    schools: 'Tutoring, orthodontics, family auto, sporting goods & local clinics',
    '21_plus': 'Cocktail lounges (The Sentinel Room), wineries, distilleries & date-night dining',
    free_events: 'High-volume family retail, casual dining, grocery & community sponsors',
  }

  const [
    feedbackRows,
    issueRows,
    subRows,
    snapshotRows,
    activeSubCountRow,
    fpEventsRows,
    fpInterestsRows,
    optOutCountRow,
  ] = await Promise.all([
    env.DB.prepare(
      `SELECT issue_slug, rating, cities_json, categories_json, comment, created_at
         FROM issue_feedback
        ORDER BY created_at DESC
        LIMIT 500`
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT slug, issue_number, subject, events_json, recipient_count, sent_at
         FROM published_issues
        ORDER BY issue_number DESC
        LIMIT 30`
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT preferences_json, cities_json FROM subscribers WHERE status = 'active' LIMIT 2000`
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT id, source, period_label, summary_json, top_queries_json, top_pages_json, notes, created_at
         FROM analytics_snapshots
        ORDER BY created_at DESC
        LIMIT 30`
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM subscribers WHERE status = 'active'`
    )
      .first()
      .catch(() => ({ cnt: 0 })),
    env.DB.prepare(
      `SELECT visitor_id, event_type, entity_slug, category_slug, city, age_restricted, meta_json, created_at
         FROM first_party_events
        WHERE created_at >= datetime('now', '-30 days')
        ORDER BY created_at DESC
        LIMIT 3000`
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT dimension, value, COUNT(DISTINCT subscriber_id) AS subs, SUM(score) AS total_score, SUM(clicks) AS total_clicks
         FROM subscriber_interests
        GROUP BY dimension, value`
    )
      .all()
      .catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM subscribers WHERE status = 'active' AND tracking_opt_out = 1`
    )
      .first()
      .catch(() => ({ cnt: 0 })),
  ])

  const feedbacks = feedbackRows.results || []
  const issues = issueRows.results || []
  const subs = subRows.results || []
  const fpEvents = fpEventsRows.results || []
  const fpInterests = fpInterestsRows.results || []
  const optedOutCount = Number((optOutCountRow && optOutCountRow.cnt) || 0)
  const snapshots = (snapshotRows.results || []).map((s) => ({
    id: s.id,
    source: s.source,
    periodLabel: s.period_label,
    summary: safeJson(s.summary_json, {}),
    topQueries: safeJson(s.top_queries_json, []),
    topPages: safeJson(s.top_pages_json, []),
    notes: s.notes || '',
    createdAt: s.created_at,
  }))

  // 1. Reader Poll totals & per-category satisfaction
  let spotOn = 0
  let good = 0
  let tooQuiet = 0
  const recentComments = []
  const issueEventsMap = {}
  for (const iss of issues) {
    issueEventsMap[iss.slug] = safeJson(iss.events_json, [])
  }

  const categoryScores = {}
  for (const fb of feedbacks) {
    if (fb.rating === 'spot_on') spotOn++
    else if (fb.rating === 'good') good++
    else if (fb.rating === 'too_quiet') tooQuiet++

    if (fb.comment && recentComments.length < 15) {
      recentComments.push({
        issueSlug: fb.issue_slug,
        rating: fb.rating,
        comment: fb.comment,
        createdAt: fb.created_at,
      })
    }

    const weight = fb.rating === 'spot_on' ? 2 : fb.rating === 'good' ? 1 : -1
    const issEvents = issueEventsMap[fb.issue_slug] || []
    for (const ev of issEvents) {
      const cat = ev.category_slug || 'community'
      if (!categoryScores[cat]) categoryScores[cat] = { slug: cat, label: CATEGORY_LABELS[cat] || cat, score: 0, votes: 0 }
      categoryScores[cat].score += weight
      categoryScores[cat].votes += 1
    }
  }

  // 2. Subscriber City & Category demand
  const cityDemand = {}
  const catDemand = {}
  for (const s of subs) {
    const cArr = safeJson(s.cities_json, [])
    if (Array.isArray(cArr)) {
      for (const c of cArr) {
        cityDemand[c] = (cityDemand[c] || 0) + 1
      }
    }
    const pArr = safeJson(s.preferences_json, [])
    if (Array.isArray(pArr)) {
      for (const p of pArr) {
        catDemand[p] = (catDemand[p] || 0) + 1
      }
    }
  }

  // 3. First-Party Interest Telemetry & Advertiser Audience Breakdown (30d)
  const uniqueVisitors = new Set()
  const fpCatCounts = {}
  const fpCityCounts = {}
  const sponsorPerfMap = {}
  let emailClicks30d = 0
  let sponsorClicks30d = 0
  let age21Signals30d = 0
  let freeSignals30d = 0

  for (const e of fpEvents) {
    if (e.visitor_id) uniqueVisitors.add(e.visitor_id)
    const meta = safeJson(e.meta_json, {})
    if (e.event_type === 'email_click' || e.event_type === 'email_sponsor_click') {
      emailClicks30d++
    }
    if (e.event_type === 'sponsor_click' || e.event_type === 'email_sponsor_click') {
      sponsorClicks30d++
      const spKey = e.entity_slug || meta.label || 'sponsor'
      if (!sponsorPerfMap[spKey]) {
        sponsorPerfMap[spKey] = {
          slug: spKey,
          label: meta.label || spKey,
          siteClicks: 0,
          emailClicks: 0,
          totalClicks: 0,
        }
      }
      if (e.event_type === 'email_sponsor_click') sponsorPerfMap[spKey].emailClicks++
      else sponsorPerfMap[spKey].siteClicks++
      sponsorPerfMap[spKey].totalClicks++
    } else if (e.category_slug && e.category_slug !== 'sponsor') {
      fpCatCounts[e.category_slug] = (fpCatCounts[e.category_slug] || 0) + 1
    }
    if (e.city) {
      fpCityCounts[e.city] = (fpCityCounts[e.city] || 0) + 1
    }
    if (Number(e.age_restricted) === 1) {
      age21Signals30d++
    }
    if (meta.freeOnly) {
      freeSignals30d++
    }
  }

  const subInterestByKey = {}
  for (const row of fpInterests) {
    subInterestByKey[`${row.dimension}:${row.value}`] = {
      subs: Number(row.subs) || 0,
      score: Number(row.total_score) || 0,
      clicks: Number(row.total_clicks) || 0,
    }
  }

  const activeSubscribers = Number((activeSubCountRow && activeSubCountRow.cnt) || 0)
  const totalCatSignals = Object.values(fpCatCounts).reduce((a, b) => a + b, 0)

  const segmentKeys = [
    ...Object.keys(CATEGORY_LABELS),
    '21_plus',
    'free_events',
  ]
  const advertiserSegments = segmentKeys
    .map((key) => {
      const isSpecial = key === '21_plus' || key === 'free_events'
      const label =
        key === '21_plus'
          ? '21+ Spirits, Craft Cocktails & Nightlife'
          : key === 'free_events'
            ? 'Free & Budget-Friendly Local Events'
            : CATEGORY_LABELS[key] || key
      const signals30d =
        key === '21_plus'
          ? age21Signals30d
          : key === 'free_events'
            ? freeSignals30d
            : fpCatCounts[key] || 0
      const prefSubs = isSpecial ? 0 : catDemand[key] || 0
      const dim = isSpecial ? 'segment' : 'category'
      const clickedSubs = (subInterestByKey[`${dim}:${key}`] && subInterestByKey[`${dim}:${key}`].subs) || 0
      const addressableSubs = Math.max(prefSubs, clickedSubs)
      const sharePct =
        totalCatSignals > 0 && signals30d > 0
          ? Number(((signals30d / Math.max(totalCatSignals, 1)) * 100).toFixed(1))
          : activeSubscribers > 0 && addressableSubs > 0
            ? Number(((addressableSubs / activeSubscribers) * 100).toFixed(1))
            : 0
      return {
        key,
        label,
        signals30d,
        clickedSubs,
        addressableSubs,
        sharePct,
        advertiserFit: ADVERTISER_VERTICALS[key] || 'Local Independence & Eastern Jackson County businesses',
      }
    })
    .sort((a, b) => b.signals30d - a.signals30d || b.addressableSubs - a.addressableSubs)

  const cityEngagement = Object.keys(CITY_LABELS)
    .map((slug) => ({
      slug,
      label: CITY_LABELS[slug],
      signals30d: fpCityCounts[slug] || 0,
      subscriberCount: cityDemand[slug] || 0,
      clickedSubs: (subInterestByKey[`city:${slug}`] && subInterestByKey[`city:${slug}`].subs) || 0,
    }))
    .sort((a, b) => b.signals30d - a.signals30d || b.subscriberCount - a.subscriberCount)

  const sponsorPerformance = Object.values(sponsorPerfMap).sort((a, b) => b.totalClicks - a.totalClicks)

  // 4. Latest GSC, GA4, Clarity snapshots
  const latestGsc = snapshots.find((s) => s.source === 'gsc') || null
  const latestGa4 = snapshots.find((s) => s.source === 'ga4') || null
  const latestClarity = snapshots.find((s) => s.source === 'clarity') || null

  const totalVotes = feedbacks.length
  const learningActive =
    totalVotes >= LEARNING_VOTE_THRESHOLD ||
    Boolean(latestGsc || latestGa4) ||
    fpEvents.length >= 25

  const rankedCategories = Object.values(categoryScores)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
  const rankedCities = Object.entries(cityDemand)
    .map(([slug, count]) => ({ slug, label: CITY_LABELS[slug] || slug, count }))
    .sort((a, b) => b.count - a.count)

  const trendingQueries = ((latestGsc && latestGsc.topQueries) || []).slice(0, 10)
  const topPages =
    ((latestGa4 && latestGa4.topPages) || []).length > 0
      ? latestGa4.topPages.slice(0, 10)
      : ((latestGsc && latestGsc.topPages) || []).slice(0, 10)

  // Build concise prompt guidance string for automatic gatherer
  const hintParts = []
  const topFpCats = advertiserSegments.filter((s) => s.signals30d > 0 && s.key !== '21_plus' && s.key !== 'free_events').slice(0, 3)
  if (topFpCats.length > 0) {
    hintParts.push(
      `Most-clicked first-party categories (30d): ${topFpCats.map((c) => `${c.label} (${c.signals30d})`).join(', ')}.`
    )
  }
  if (rankedCategories.length > 0) {
    hintParts.push(
      `Highest-rated reader poll categories: ${rankedCategories.slice(0, 3).map((c) => c.label).join(', ')}.`
    )
  }
  if (trendingQueries.length > 0) {
    hintParts.push(
      `Top Google Search Console local queries readers search for: ${trendingQueries
        .slice(0, 5)
        .map((q) => q.query)
        .join(', ')}.`
    )
  }
  if (rankedCities.length > 0) {
    hintParts.push(
      `Strongest subscriber city demand: ${rankedCities.slice(0, 3).map((c) => c.label).join(', ')}.`
    )
  }

  const spotOnPct = totalVotes > 0 ? Number(((spotOn / totalVotes) * 100).toFixed(1)) : 0
  const positivePct = totalVotes > 0 ? Number((((spotOn + good) / totalVotes) * 100).toFixed(1)) : 0

  const topPitchSegments = advertiserSegments.filter((s) => s.signals30d > 0 || s.addressableSubs > 0).slice(0, 4)
  const sponsorPitchLines = [
    `The Independence Sentinel | First-Party Local Audience Proof (${new Date().toISOString().slice(0, 10)})`,
    `• Active Thursday Email Subscribers: ${activeSubscribers}`,
    fpEvents.length > 0
      ? `• First-Party Reader Signals (30d): ${fpEvents.length} local interactions across ${uniqueVisitors.size} readers (${emailClicks30d} email clicks · ${sponsorClicks30d} verified sponsor clicks)`
      : null,
    topPitchSegments.length > 0
      ? `• Top Reader Interest Segments: ${topPitchSegments
          .map((s) => `${s.label} (${s.signals30d > 0 ? `${s.sharePct}% of clicks` : `${s.addressableSubs} opted-in readers`})`)
          .join(' · ')}`
      : null,
    totalVotes > 0 ? `• Reader Poll Satisfaction: ${positivePct}% positive (${spotOnPct}% "Spot On" across ${totalVotes} votes)` : null,
    latestGsc
      ? `• Google Search (${latestGsc.periodLabel}): ${latestGsc.summary.clicks || 0} organic clicks · ${latestGsc.summary.impressions || 0} impressions · ${latestGsc.summary.ctrPct || 0}% CTR`
      : null,
    latestGa4
      ? `• Website Traffic (${latestGa4.periodLabel}): ${latestGa4.summary.views || 0} pageviews · ${latestGa4.summary.users || 0} active local readers`
      : null,
    latestClarity
      ? `• Reader UX (${latestClarity.periodLabel}): ${latestClarity.summary.scrollDepthPct || 0}% avg scroll depth`
      : null,
    rankedCities.length > 0
      ? `• Top Reader Cities: ${rankedCities.slice(0, 4).map((c) => `${c.label} (${c.count})`).join(', ')}`
      : '• Core Audience: Independence & Eastern Jackson County, Missouri',
  ].filter(Boolean)

  return {
    learningActive,
    learningThreshold: LEARNING_VOTE_THRESHOLD,
    firstParty: {
      totalSignals30d: fpEvents.length,
      uniqueVisitors30d: uniqueVisitors.size,
      emailClicks30d,
      sponsorClicks30d,
      optedOutCount,
      segments: advertiserSegments,
      cityEngagement,
      sponsorPerformance,
    },
    poll: {
      totalVotes,
      spotOn,
      good,
      tooQuiet,
      spotOnPct,
      positivePct,
      recentComments,
      rankedCategories,
    },
    audience: {
      activeSubscribers,
      rankedCities,
      catDemand,
    },
    analytics: {
      latestGsc,
      latestGa4,
      latestClarity,
      recentSnapshots: snapshots.slice(0, 12),
      trendingQueries,
      topPages,
    },
    gathererHint: hintParts.join(' '),
    sponsorPitchText: sponsorPitchLines.join('\n'),
  }
}
