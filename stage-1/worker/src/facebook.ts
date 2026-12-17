/**
 * Facebook Page Auto-Publisher (Meta Graph API v21.0)
 *
 * Publishes approved Independence Sentinel events to the Sentinel's Facebook Page.
 * Required Worker secrets:
 *   - FACEBOOK_PAGE_ID
 *   - FACEBOOK_PAGE_ACCESS_TOKEN (long-lived Page Access Token with pages_manage_posts)
 */

export interface FacebookEnv {
  DB: D1Database
  SITE_URL: string
  FACEBOOK_PAGE_ID?: string
  FACEBOOK_PAGE_ACCESS_TOKEN?: string
}

export interface EventForFacebook {
  id: string
  slug: string
  title: string
  start_date: string
  date_display: string
  venue: string
  price?: string | null
  category_slug?: string | null
  image_url?: string | null
  description?: string | null
  sentinel_take?: string | null
  age_restricted?: number | null
  featured_in_newsletter?: number | null
  fb_post_id?: string | null
}

const CATEGORY_HASHTAGS: Record<string, string> = {
  'arts-culture': '#IndependenceMO #Arts #EasternJacksonCounty',
  'food-markets': '#IndependenceMO #LocalFood #EasternJacksonCounty',
  family: '#IndependenceMO #FamilyFun #EasternJacksonCounty',
  outdoors: '#IndependenceMO #MissouriParks #EasternJacksonCounty',
  community: '#IndependenceMO #Community #EasternJacksonCounty',
  music: '#IndependenceMO #LiveMusic #EasternJacksonCounty',
  history: '#IndependenceMO #LocalHistory #HistoricIndependence',
  schools: '#IndependenceMO #LocalSchools #EasternJacksonCounty',
}

const CATEGORY_ENGAGEMENT_PROMPTS: Record<string, string> = {
  music: 'Tag the friend who owes you a live music night out — who is going?',
  'food-markets': 'Who are you bringing with you? Tag a friend who never misses good local food.',
  family: 'Know a local family looking for weekend plans? Share this with them!',
  outdoors: 'Who is getting outside this weekend? Tag your walking or park buddy below.',
  'arts-culture': 'Tag someone who loves local art and a real night out in the community.',
  history: 'Have you visited this spot before? Tell us your favorite part in the comments!',
  schools: 'Tag a parent, neighbor, or alum to cheer our local students on!',
  community: 'Who are you bringing with you? Tag a neighbor who needs a reason to get out of the house.',
}

function detectCityLabel(ev: EventForFacebook): string {
  const hay = `${ev.venue || ''} ${ev.title || ''}`.toLowerCase()
  if (/blue springs/.test(hay)) return 'Blue Springs'
  if (/lee'?s summit/.test(hay)) return "Lee's Summit"
  if (/sugar creek/.test(hay)) return 'Sugar Creek'
  if (/grain valley/.test(hay)) return 'Grain Valley'
  if (/raytown/.test(hay)) return 'Raytown'
  if (/oak grove/.test(hay)) return 'Oak Grove'
  return 'Independence'
}

export function isFacebookConfigured(env: FacebookEnv): boolean {
  return Boolean(
    env.FACEBOOK_PAGE_ID &&
      env.FACEBOOK_PAGE_ID.trim() &&
      env.FACEBOOK_PAGE_ACCESS_TOKEN &&
      env.FACEBOOK_PAGE_ACCESS_TOKEN.trim()
  )
}

function toAbsolutePublicImageUrl(raw: string | null | undefined, baseUrl: string): string | null {
  const s = String(raw || '').trim()
  if (!s) return null
  if (s.startsWith('/')) return `${baseUrl}${s}`
  if (/^https:\/\//i.test(s)) return s
  return null
}

async function resolvePageAccessToken(pageId: string, rawToken: string): Promise<string> {
  try {
    const ptRes = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}?fields=access_token&access_token=${encodeURIComponent(rawToken)}`
    )
    if (ptRes.ok) {
      const ptData = (await ptRes.json().catch(() => ({}))) as { access_token?: string }
      if (ptData && typeof ptData.access_token === 'string' && ptData.access_token.trim()) {
        return ptData.access_token.trim()
      }
    }
  } catch {
    // Fallback to rawToken directly if already a Page token
  }
  return rawToken
}

export function buildFacebookPostMessage(
  ev: EventForFacebook,
  baseUrl = 'https://independencesentinel.com',
  includeLinks = false
): string {
  const cleanBase = baseUrl.replace(/\/$/, '')
  const city = detectCityLabel(ev)
  const isFree = /\bfree\b/i.test(String(ev.price || ''))
  const isThursdayPick = Number(ev.featured_in_newsletter) === 1
  const cat = ev.category_slug || 'community'

  // Scroll-stopping hook above Facebook's "See more" fold
  const hookPrefix = isThursdayPick
    ? `★ THURSDAY PICK${isFree ? ' · FREE' : ''} IN ${city.toUpperCase()}`
    : `${isFree ? 'FREE ' : ''}LOCAL EVENT · ${city.toUpperCase()}`

  const lines: string[] = []
  lines.push(`${hookPrefix}: ${ev.title}${ev.age_restricted ? ' (21+)' : ''}`)

  const take = String(ev.sentinel_take || '').trim()
  const desc = String(ev.description || '').trim()
  if (take) {
    lines.push('')
    lines.push(`“${take}” — The Sentinel`)
  } else if (desc) {
    lines.push('')
    lines.push(desc.slice(0, 240))
  }

  lines.push('')
  lines.push(`📅 ${ev.date_display || ev.start_date}`)
  lines.push(`📍 ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`)
  lines.push('')
  lines.push(CATEGORY_ENGAGEMENT_PROMPTS[cat] || CATEGORY_ENGAGEMENT_PROMPTS.community)

  if (includeLinks) {
    const campaign = isThursdayPick ? 'thursday_pick' : 'event_post'
    const trackedEventUrl = `${cleanBase}/events/${encodeURIComponent(ev.slug)}?utm_source=facebook&utm_medium=social&utm_campaign=${campaign}`
    const trackedJoinUrl = `${cleanBase}/join?utm_source=facebook&utm_medium=social&utm_campaign=${campaign}`
    lines.push('')
    lines.push(`👉 Full details, map & 1-tap calendar save:\n${trackedEventUrl}`)
    lines.push(`📰 Free Thursday weekend short list:\n${trackedJoinUrl}`)
  }

  lines.push('')
  lines.push(CATEGORY_HASHTAGS[cat] || '#IndependenceMO #EasternJacksonCounty')
  return lines.join('\n')
}

export async function publishEventToFacebook(
  env: FacebookEnv,
  ev: EventForFacebook,
  opts?: { customMessage?: string; force?: boolean; logEventId?: string }
): Promise<{
  ok: boolean
  configured: boolean
  skipped?: boolean
  postId?: string
  postType?: 'photo' | 'link'
  error?: string
}> {
  if (!isFacebookConfigured(env)) {
    return {
      ok: false,
      configured: false,
      error:
        'Facebook Page credentials (FACEBOOK_PAGE_ID and FACEBOOK_PAGE_ACCESS_TOKEN) are not configured on the Worker yet.',
    }
  }

  const dedupeEventId = opts?.logEventId || ev.id
  if (ev.fb_post_id && !opts?.force) {
    return {
      ok: true,
      configured: true,
      skipped: true,
      postId: ev.fb_post_id,
    }
  }

  const baseUrl = (env.SITE_URL || 'https://independencesentinel.com').replace(/\/$/, '')
  const isThursdayPick = Number(ev.featured_in_newsletter) === 1
  const campaign = opts?.logEventId?.endsWith(':wave2')
    ? 'wave2_weekend'
    : isThursdayPick
      ? 'thursday_pick'
      : 'wave1_spotlight'
  const linkUrl = `${baseUrl}/events/${encodeURIComponent(ev.slug)}?utm_source=facebook&utm_medium=social&utm_campaign=${campaign}`
  const custom = (opts?.customMessage || '').trim()
  const photoCaption = custom
    ? `${custom}\n\n👉 Full details, map & 1-tap calendar save:\n${linkUrl}`
    : buildFacebookPostMessage(ev, baseUrl, true)
  const linkMessage = custom || buildFacebookPostMessage(ev, baseUrl, false)
  const photoUrl = toAbsolutePublicImageUrl(ev.image_url, baseUrl)
  const pageId = env.FACEBOOK_PAGE_ID!.trim()
  const rawToken = env.FACEBOOK_PAGE_ACCESS_TOKEN!.trim()

  const logId = crypto.randomUUID()

  try {
    const token = await resolvePageAccessToken(pageId, rawToken)

    let postedId: string | undefined
    let postType: 'photo' | 'link' = 'link'
    let lastErrMsg = ''

    // Prefer native Photo Post (2-3x higher organic reach on Facebook) whenever the event has an image
    if (photoUrl) {
      const photoParams = new URLSearchParams({
        url: photoUrl,
        caption: photoCaption,
        access_token: token,
      })
      const pRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: photoParams.toString(),
      })
      const pData = (await pRes.json().catch(() => ({}))) as {
        id?: string
        post_id?: string
        error?: { message?: string; code?: number }
      }
      if (pRes.ok && (pData.post_id || pData.id)) {
        postedId = pData.post_id || pData.id
        postType = 'photo'
      } else {
        lastErrMsg = pData?.error?.message || `Photo post HTTP ${pRes.status}`
        console.warn('Facebook native photo post failed, falling back to link post:', lastErrMsg)
      }
    }

    // Fallback to standard /feed link post if no image or photo upload rejected
    if (!postedId) {
      const feedParams = new URLSearchParams({
        message: linkMessage,
        link: linkUrl,
        access_token: token,
      })
      const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: feedParams.toString(),
      })
      const data = (await res.json().catch(() => ({}))) as {
        id?: string
        error?: { message?: string; code?: number }
      }
      if (!res.ok || !data.id) {
        const errMsg = data?.error?.message || lastErrMsg || `Facebook Graph API HTTP ${res.status}`
        await env.DB.prepare(
          `INSERT INTO social_posts (id, platform, event_id, message, link_url, status, error_message)
           VALUES (?, 'facebook', ?, ?, ?, 'failed', ?)`
        )
          .bind(logId, dedupeEventId, photoCaption.slice(0, 1000), linkUrl, errMsg.slice(0, 300))
          .run()
          .catch(() => {})
        return { ok: false, configured: true, error: errMsg }
      }
      postedId = data.id
      postType = 'link'
    }

    await env.DB.prepare(
      `UPDATE events
          SET fb_post_id = ?, fb_posted_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?`
    )
      .bind(postedId, ev.id)
      .run()

    await env.DB.prepare(
      `INSERT INTO social_posts (id, platform, event_id, external_post_id, message, link_url, status)
       VALUES (?, 'facebook', ?, ?, ?, ?, 'posted')`
    )
      .bind(logId, dedupeEventId, postedId, photoCaption.slice(0, 1000), linkUrl)
      .run()
      .catch(() => {})

    return { ok: true, configured: true, postId: postedId, postType }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Network error calling Facebook Graph API')
    await env.DB.prepare(
      `INSERT INTO social_posts (id, platform, event_id, message, link_url, status, error_message)
       VALUES (?, 'facebook', ?, ?, ?, 'failed', ?)`
    )
      .bind(logId, dedupeEventId, photoCaption.slice(0, 1000), linkUrl, errMsg.slice(0, 300))
      .run()
      .catch(() => {})
    return { ok: false, configured: true, error: errMsg }
  }
}

export async function publishWeeklyRoundupToFacebook(
  env: FacebookEnv,
  opts?: { customMessage?: string; skipAlcohol?: boolean }
): Promise<{
  ok: boolean
  configured: boolean
  postId?: string
  postType?: 'photo' | 'link'
  eventCount?: number
  error?: string
}> {
  if (!isFacebookConfigured(env)) {
    return {
      ok: false,
      configured: false,
      error: 'Facebook Page credentials are not configured on the Worker yet.',
    }
  }

  const baseUrl = (env.SITE_URL || 'https://independencesentinel.com').replace(/\/$/, '')
  const todayIso = new Date().toISOString().slice(0, 10)
  const skipAlcohol = opts?.skipAlcohol !== false

  const rows = await env.DB.prepare(
    `SELECT id, slug, title, start_date, date_display, venue, price, age_restricted
       FROM events
      WHERE status = 'approved'
        AND publish_to_site = 1
        AND featured_in_newsletter = 1
        AND COALESCE(freshness_status, 'ok') NOT IN ('canceled', 'broken_link', 'sold_out', 'changed')
        AND start_date >= ?
        ${skipAlcohol ? 'AND COALESCE(age_restricted, 0) = 0' : ''}
      ORDER BY start_date ASC, title ASC
      LIMIT 10`
  )
    .bind(todayIso)
    .all<EventForFacebook>()

  const picks = rows.results || []
  if (picks.length === 0 && !opts?.customMessage) {
    return {
      ok: false,
      configured: true,
      error: 'No upcoming Thursday Picks are starred yet. Star events (or run the 1-Click Auto-Picker) first.',
    }
  }

  const trackedEventsUrl = `${baseUrl}/events?utm_source=facebook&utm_medium=social&utm_campaign=weekend_roundup`
  const trackedJoinUrl = `${baseUrl}/join?utm_source=facebook&utm_medium=social&utm_campaign=weekend_roundup`

  const defaultLines = [
    `★ THIS WEEKEND IN INDEPENDENCE & EASTERN JACKSON COUNTY — ${picks.length} things actually worth leaving the house for:`,
    '',
    ...picks.map((ev) => {
      const isFree = /\bfree\b/i.test(String(ev.price || ''))
      return `• ${isFree ? '[FREE] ' : ''}${ev.title} — ${ev.date_display || ev.start_date} @ ${ev.venue}`
    }),
    '',
    `Which one is on your weekend plan? Drop it in the comments — or tag someone who needs a night out!`,
    '',
    `👉 Full weekend calendar, maps & 1-tap saves:\n${trackedEventsUrl}`,
    `📰 Get Thursday's free short list in your inbox:\n${trackedJoinUrl}`,
    '',
    `#IndependenceMO #EasternJacksonCounty #LocalEvents #IndependenceSentinel`,
  ]
  const message = (opts?.customMessage || '').trim() || defaultLines.join('\n')
  const roundupPhoto = `${baseUrl}/images/social/instagram-welcome-post-1080x1350.jpg`
  const pageId = env.FACEBOOK_PAGE_ID!.trim()
  const rawToken = env.FACEBOOK_PAGE_ACCESS_TOKEN!.trim()
  const logId = crypto.randomUUID()

  try {
    const token = await resolvePageAccessToken(pageId, rawToken)

    let postedId: string | undefined
    let postType: 'photo' | 'link' = 'photo'

    const photoParams = new URLSearchParams({
      url: roundupPhoto,
      caption: message,
      access_token: token,
    })
    const pRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/photos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: photoParams.toString(),
    })
    const pData = (await pRes.json().catch(() => ({}))) as {
      id?: string
      post_id?: string
      error?: { message?: string }
    }

    if (pRes.ok && (pData.post_id || pData.id)) {
      postedId = pData.post_id || pData.id
      postType = 'photo'
    } else {
      const feedParams = new URLSearchParams({
        message,
        link: trackedEventsUrl,
        access_token: token,
      })
      const fRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: feedParams.toString(),
      })
      const fData = (await fRes.json().catch(() => ({}))) as {
        id?: string
        error?: { message?: string }
      }
      if (!fRes.ok || !fData.id) {
        const errMsg = fData?.error?.message || pData?.error?.message || `Facebook Graph API HTTP ${fRes.status}`
        await env.DB.prepare(
          `INSERT INTO social_posts (id, platform, message, link_url, status, error_message)
           VALUES (?, 'facebook', ?, ?, 'failed', ?)`
        )
          .bind(logId, message.slice(0, 1000), `${baseUrl}/events`, errMsg.slice(0, 300))
          .run()
          .catch(() => {})
        return { ok: false, configured: true, error: errMsg }
      }
      postedId = fData.id
      postType = 'link'
    }

    await env.DB.prepare(
      `INSERT INTO social_posts (id, platform, external_post_id, message, link_url, status)
       VALUES (?, 'facebook', ?, ?, ?, 'posted')`
    )
      .bind(logId, postedId, message.slice(0, 1000), `${baseUrl}/events`)
      .run()
      .catch(() => {})

    return { ok: true, configured: true, postId: postedId, postType, eventCount: picks.length }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Network error calling Facebook Graph API')
    return { ok: false, configured: true, error: errMsg }
  }
}
