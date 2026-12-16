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
  const pageId = env.FACEBOOK_PAGE_ID!.trim()
  const rawToken = env.FACEBOOK_PAGE_ACCESS_TOKEN!.trim()

  const logId = crypto.randomUUID()

  try {
    // If a User or System User token is stored, automatically derive the Page Access Token
    // so Graph API v21.0 publishes cleanly as the Page itself.
    let token = rawToken
    try {
      const ptRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}?fields=access_token&access_token=${encodeURIComponent(rawToken)}`
      )
      if (ptRes.ok) {
        const ptData = (await ptRes.json().catch(() => ({}))) as { access_token?: string }
        if (ptData && typeof ptData.access_token === 'string' && ptData.access_token.trim()) {
          token = ptData.access_token.trim()
        }
      }
    } catch {
      // Fallback to rawToken directly if already a Page token
    }

    const params = new URLSearchParams({
      message,
      link: linkUrl,
      access_token: token,
    })

    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })

    const data = (await res.json().catch(() => ({}))) as {
      id?: string
      error?: { message?: string; code?: number }
    }

    if (!res.ok || !data.id) {
      const errMsg = data?.error?.message || `Facebook Graph API HTTP ${res.status}`
      await env.DB.prepare(
        `INSERT INTO social_posts (id, platform, event_id, message, link_url, status, error_message)
         VALUES (?, 'facebook', ?, ?, ?, 'failed', ?)`
      )
        .bind(logId, ev.id, message.slice(0, 1000), linkUrl, errMsg.slice(0, 300))
        .run()
        .catch(() => {})
      return { ok: false, configured: true, error: errMsg }
    }

    await env.DB.prepare(
      `UPDATE events
          SET fb_post_id = ?, fb_posted_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?`
    )
      .bind(data.id, ev.id)
      .run()

    await env.DB.prepare(
      `INSERT INTO social_posts (id, platform, event_id, external_post_id, message, link_url, status)
       VALUES (?, 'facebook', ?, ?, ?, ?, 'posted')`
    )
      .bind(logId, ev.id, data.id, message.slice(0, 1000), linkUrl)
      .run()
      .catch(() => {})

    return { ok: true, configured: true, postId: data.id }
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
