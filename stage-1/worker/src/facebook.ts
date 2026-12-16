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

export function buildFacebookPostMessage(ev: EventForFacebook): string {
  const lines: string[] = []
  lines.push(`${ev.title}${ev.age_restricted ? ' (21+)' : ''}`)
  lines.push(`When: ${ev.date_display || ev.start_date}`)
  lines.push(`Where: ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`)
  const take = String(ev.sentinel_take || '').trim()
  const desc = String(ev.description || '').trim()
  if (take) {
    lines.push('')
    lines.push(`The Sentinel's Take: ${take}`)
  } else if (desc) {
    lines.push('')
    lines.push(desc.slice(0, 260))
  }
  lines.push('')
  lines.push(CATEGORY_HASHTAGS[ev.category_slug || 'community'] || '#IndependenceMO #EasternJacksonCounty')
  return lines.join('\n')
}

export async function publishEventToFacebook(
  env: FacebookEnv,
  ev: EventForFacebook,
  opts?: { customMessage?: string; force?: boolean }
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

  if (ev.fb_post_id && !opts?.force) {
    return {
      ok: true,
      configured: true,
      skipped: true,
      postId: ev.fb_post_id,
    }
  }

  const baseUrl = (env.SITE_URL || 'https://independencesentinel.com').replace(/\/$/, '')
  const linkUrl = `${baseUrl}/events/${encodeURIComponent(ev.slug)}`
  const message = (opts?.customMessage || '').trim() || buildFacebookPostMessage(ev)
  const photoUrl = toAbsolutePublicImageUrl(ev.image_url, baseUrl)
  const pageId = env.FACEBOOK_PAGE_ID!.trim()
  const rawToken = env.FACEBOOK_PAGE_ACCESS_TOKEN!.trim()

  const logId = crypto.randomUUID()

  try {
    const token = await resolvePageAccessToken(pageId, rawToken)

    let postedId: string | undefined
    let postType: 'photo' | 'link' = 'link'
    let lastErrMsg = ''

    // Prefer native Photo Post (higher organic reach on Facebook) whenever the event has an image
    if (photoUrl) {
      const photoCaption = `${message}\n\nFull details, map & calendar link:\n${linkUrl}`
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
        message,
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
          .bind(logId, ev.id, message.slice(0, 1000), linkUrl, errMsg.slice(0, 300))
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
      .bind(logId, ev.id, postedId, message.slice(0, 1000), linkUrl)
      .run()
      .catch(() => {})

    return { ok: true, configured: true, postId: postedId, postType }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Network error calling Facebook Graph API')
    await env.DB.prepare(
      `INSERT INTO social_posts (id, platform, event_id, message, link_url, status, error_message)
       VALUES (?, 'facebook', ?, ?, ?, 'failed', ?)`
    )
      .bind(logId, ev.id, message.slice(0, 1000), linkUrl, errMsg.slice(0, 300))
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

  const defaultLines = [
    `What's worth leaving the house for in Independence & Eastern Jackson County:`,
    '',
    ...picks.map((ev) => `• ${ev.title} — ${ev.date_display || ev.start_date} @ ${ev.venue}${ev.price ? ` (${ev.price})` : ''}`),
    '',
    `Browse all upcoming local events & build your weekend plan:`,
    `${baseUrl}/events`,
    '',
    `Get the free Thursday morning short list by email:`,
    `${baseUrl}/join`,
    '',
    `#IndependenceMO #EasternJacksonCounty #LocalEvents #IndependenceSentinel`,
  ]
  const message = (opts?.customMessage || '').trim() || defaultLines.join('\n')
  const roundupPhoto = `${baseUrl}/images/social/instagram-welcome-post-1080x1350.png`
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
        link: `${baseUrl}/events`,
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
