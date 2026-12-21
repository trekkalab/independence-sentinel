/**
 * The Independence Sentinel — Multi-Channel Free Social Distribution Engine
 *
 * Zero-dependency Cloudflare Workers publishers (native Web Crypto + fetch) for:
 *   1. Facebook Page        (Meta Graph API v21.0 — already wired in ./facebook.ts)
 *   2. Instagram Business   (Meta Graph API v21.0 — reuses your existing Meta Page token!)
 *   3. Meta Threads         (Threads API v1.0 — clickable links + images)
 *   4. X / Twitter          (X API v2 with pure Web Crypto OAuth 1.0a HMAC-SHA1)
 *   5. Bluesky              (AT Protocol — rich external link card + uploaded thumbnail blob)
 *   6. Pinterest            (Pinterest API v5 — clickable Pins on local discovery boards)
 *   7. Google Business Prof (GBP Local Posts API v4 — Search & Maps Updates)
 *
 * Also tracks every post in D1 `social_posts` to prevent accidental double-posting
 * and tags every link with clean UTM attribution (`utm_source=<platform>&utm_medium=social`).
 */

import {
  isFacebookConfigured,
  publishEventToFacebook,
  publishWeeklyRoundupToFacebook,
  type EventForFacebook,
} from './facebook'

export type SocialPlatform =
  | 'facebook'
  | 'instagram'
  | 'threads'
  | 'x'
  | 'bluesky'
  | 'pinterest'
  | 'gbp'

export const ALL_SOCIAL_PLATFORMS: SocialPlatform[] = [
  'facebook',
  'instagram',
  'threads',
  'x',
  'bluesky',
  'pinterest',
  'gbp',
]

export interface SocialEnv {
  DB: D1Database
  SITE_URL: string
  // Facebook + Instagram (Instagram auto-discovers linked IG Business Account via Page token!)
  FACEBOOK_PAGE_ID?: string
  FACEBOOK_PAGE_ACCESS_TOKEN?: string
  INSTAGRAM_ACCOUNT_ID?: string
  // Meta Threads
  THREADS_USER_ID?: string
  THREADS_ACCESS_TOKEN?: string
  // X / Twitter (Free tier OAuth 1.0a)
  X_API_KEY?: string
  X_API_SECRET?: string
  X_ACCESS_TOKEN?: string
  X_ACCESS_TOKEN_SECRET?: string
  // Bluesky (AT Protocol)
  BLUESKY_HANDLE?: string
  BLUESKY_APP_PASSWORD?: string
  // Pinterest (API v5)
  PINTEREST_ACCESS_TOKEN?: string
  PINTEREST_BOARD_ID?: string
  // Google Business Profile (OAuth2 refresh token)
  GBP_ACCOUNT_ID?: string
  GBP_LOCATION_ID?: string
  GBP_CLIENT_ID?: string
  GBP_CLIENT_SECRET?: string
  GBP_REFRESH_TOKEN?: string
}

export interface ChannelPublishResult {
  platform: SocialPlatform
  ok: boolean
  configured: boolean
  skipped?: boolean
  postId?: string
  postType?: string
  error?: string
}

export interface ChannelStatusItem {
  platform: SocialPlatform
  label: string
  configured: boolean
  detail: string
  settingKey: string
}

const DEFAULT_SOCIAL_CARD = '/images/social/instagram-welcome-post-1080x1350.jpg'

function cleanBaseUrl(env: SocialEnv): string {
  return (env.SITE_URL || 'https://independencesentinel.com').replace(/\/$/, '')
}

function toAbsImage(raw: string | null | undefined, baseUrl: string): string {
  const s = String(raw || '').trim()
  if (s.startsWith('/')) return `${baseUrl}${s}`
  if (/^https:\/\//i.test(s)) return s
  return `${baseUrl}${DEFAULT_SOCIAL_CARD}`
}

/** Instagram Graph API strictly requires JPEG (rejects WebP/PNG) and aspect ratio between 4:5 and 1.91:1. */
function toInstagramJpegImage(absUrl: string, baseUrl: string): string {
  // Known wide logo banners (e.g. MCPL header logo) exceed Instagram's 1.91:1 max width ratio
  if (/(?:logo|mymcpl|mcpl|fa772e8ada)/i.test(absUrl)) {
    return `${baseUrl}${DEFAULT_SOCIAL_CARD}`
  }
  if (/\.jpe?g(\?|$)/i.test(absUrl)) return absUrl
  if (absUrl.startsWith(`${baseUrl}/images/events/`) && /\.webp(\?|$)/i.test(absUrl)) {
    return absUrl.replace(/\.webp(\?|$)/i, '.jpg$1')
  }
  return `${baseUrl}${DEFAULT_SOCIAL_CARD}`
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

function buildTrackedUrl(baseUrl: string, path: string, platform: SocialPlatform, campaign: string): string {
  const sep = path.includes('?') ? '&' : '?'
  return `${baseUrl}${path}${sep}utm_source=${platform}&utm_medium=social&utm_campaign=${campaign}`
}

async function resolveFbPageToken(pageId: string, rawToken: string): Promise<string> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}?fields=access_token&access_token=${encodeURIComponent(rawToken)}`
    )
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { access_token?: string }
      if (data?.access_token && data.access_token.trim()) return data.access_token.trim()
    }
  } catch {}
  return rawToken
}

async function resolveInstagramAccountId(env: SocialEnv): Promise<{ igId: string | null; pageToken: string | null }> {
  const rawToken = (env.FACEBOOK_PAGE_ACCESS_TOKEN || '').trim()
  const pageId = (env.FACEBOOK_PAGE_ID || '').trim()
  if (!rawToken) return { igId: null, pageToken: null }
  const pageToken = pageId ? await resolveFbPageToken(pageId, rawToken) : rawToken

  const explicit = (env.INSTAGRAM_ACCOUNT_ID || '').trim()
  if (explicit) return { igId: explicit, pageToken }
  if (!pageId) return { igId: null, pageToken }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}?fields=instagram_business_account&access_token=${encodeURIComponent(pageToken)}`
    )
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        instagram_business_account?: { id?: string }
      }
      const igId = data?.instagram_business_account?.id || null
      return { igId, pageToken }
    }
  } catch {}
  return { igId: null, pageToken }
}

export async function getAllSocialStatuses(env: SocialEnv): Promise<ChannelStatusItem[]> {
  const fbOk = isFacebookConfigured(env)
  const pageId = (env.FACEBOOK_PAGE_ID || '').trim()
  const fbMask = pageId ? `${pageId.slice(0, 4)}…${pageId.slice(-4)}` : 'Not set'

  const igResolved = fbOk ? await resolveInstagramAccountId(env) : { igId: null, pageToken: null }
  const igOk = Boolean(igResolved.igId && igResolved.pageToken)

  const threadsOk = Boolean((env.THREADS_USER_ID || '').trim() && (env.THREADS_ACCESS_TOKEN || '').trim())
  const xOk = Boolean(
    (env.X_API_KEY || '').trim() &&
      (env.X_API_SECRET || '').trim() &&
      (env.X_ACCESS_TOKEN || '').trim() &&
      (env.X_ACCESS_TOKEN_SECRET || '').trim()
  )
  const bskyOk = Boolean((env.BLUESKY_HANDLE || '').trim() && (env.BLUESKY_APP_PASSWORD || '').trim())
  const pinOk = Boolean((env.PINTEREST_ACCESS_TOKEN || '').trim() && (env.PINTEREST_BOARD_ID || '').trim())
  const gbpOk = Boolean(
    (env.GBP_ACCOUNT_ID || '').trim() &&
      (env.GBP_LOCATION_ID || '').trim() &&
      (env.GBP_CLIENT_ID || '').trim() &&
      (env.GBP_CLIENT_SECRET || '').trim() &&
      (env.GBP_REFRESH_TOKEN || '').trim()
  )

  return [
    {
      platform: 'facebook',
      label: 'Facebook Page',
      configured: fbOk,
      detail: fbOk ? `Connected (${fbMask}) · Native Photo Posts` : 'Needs FACEBOOK_PAGE_ID & FACEBOOK_PAGE_ACCESS_TOKEN',
      settingKey: 'facebook_auto_publish',
    },
    {
      platform: 'instagram',
      label: 'Instagram Business',
      configured: igOk,
      detail: igOk
        ? `Linked IG Business (${igResolved.igId!.slice(0, 4)}…${igResolved.igId!.slice(-4)}) · Uses Meta Token`
        : fbOk
          ? 'Link an Instagram Business account to your Facebook Page (or set INSTAGRAM_ACCOUNT_ID)'
          : 'Needs Facebook Page token + linked Instagram Business account',
      settingKey: 'instagram_auto_publish',
    },
    {
      platform: 'threads',
      label: 'Meta Threads',
      configured: threadsOk,
      detail: threadsOk ? 'Connected · Clickable links + event images' : 'Needs THREADS_USER_ID & THREADS_ACCESS_TOKEN',
      settingKey: 'threads_auto_publish',
    },
    {
      platform: 'x',
      label: 'X (Twitter)',
      configured: xOk,
      detail: xOk ? 'Connected (Free Tier · 500 posts/mo) · Large OG cards' : 'Needs X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET',
      settingKey: 'x_auto_publish',
    },
    {
      platform: 'bluesky',
      label: 'Bluesky',
      configured: bskyOk,
      detail: bskyOk ? `Connected (@${(env.BLUESKY_HANDLE || '').trim()}) · Rich link cards` : 'Needs BLUESKY_HANDLE & BLUESKY_APP_PASSWORD',
      settingKey: 'bluesky_auto_publish',
    },
    {
      platform: 'pinterest',
      label: 'Pinterest',
      configured: pinOk,
      detail: pinOk ? 'Connected · Evergreen visual pins linking to /events' : 'Needs PINTEREST_ACCESS_TOKEN & PINTEREST_BOARD_ID',
      settingKey: 'pinterest_auto_publish',
    },
    {
      platform: 'gbp',
      label: 'Google Business Profile',
      configured: gbpOk,
      detail: gbpOk ? 'Connected · Google Search & Maps Local Updates' : 'Needs GBP_ACCOUNT_ID, GBP_LOCATION_ID & OAuth2 refresh credentials',
      settingKey: 'gbp_auto_publish',
    },
  ]
}

async function alreadyPostedToPlatform(env: SocialEnv, platform: SocialPlatform, eventId: string): Promise<string | null> {
  const row = await env.DB.prepare(
    `SELECT external_post_id FROM social_posts
      WHERE platform = ? AND event_id = ? AND status = 'posted'
      ORDER BY created_at DESC LIMIT 1`
  )
    .bind(platform, eventId)
    .first<{ external_post_id?: string }>()
    .catch(() => null)
  return row?.external_post_id || null
}

async function logSocialPost(
  env: SocialEnv,
  platform: SocialPlatform,
  eventId: string | null,
  status: 'posted' | 'failed',
  message: string,
  linkUrl: string,
  externalPostId?: string,
  errorMessage?: string
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO social_posts (id, platform, event_id, external_post_id, message, link_url, status, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      platform,
      eventId,
      externalPostId || null,
      message.slice(0, 1000),
      linkUrl,
      status,
      errorMessage ? errorMessage.slice(0, 300) : null
    )
    .run()
    .catch(() => {})
}

// ---------------------------------------------------------------------------
// 1. Instagram Business Publisher (Meta Graph API v21.0 — 2-step container)
// ---------------------------------------------------------------------------
async function waitForIgContainerReady(creationId: string, pageToken: string): Promise<'FINISHED' | 'ERROR' | 'TIMEOUT'> {
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 2500 : 2000))
    try {
      const sRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(creationId)}?fields=status_code&access_token=${encodeURIComponent(pageToken)}`
      )
      if (!sRes.ok) continue
      const sData = (await sRes.json().catch(() => ({}))) as { status_code?: string }
      const code = String(sData?.status_code || '').toUpperCase()
      if (code === 'FINISHED' || code === 'PUBLISHED') return 'FINISHED'
      if (code === 'ERROR' || code === 'EXPIRED') return 'ERROR'
    } catch {}
  }
  return 'TIMEOUT'
}

async function publishToInstagram(
  env: SocialEnv,
  imageUrl: string,
  caption: string,
  eventId: string | null,
  linkUrl: string
): Promise<ChannelPublishResult> {
  const { igId, pageToken } = await resolveInstagramAccountId(env)
  if (!igId || !pageToken) {
    return {
      platform: 'instagram',
      ok: false,
      configured: false,
      error: 'Instagram Business Account is not linked to your Facebook Page yet (or set INSTAGRAM_ACCOUNT_ID).',
    }
  }

  const baseUrl = cleanBaseUrl(env)
  const fallbackCard = `${baseUrl}${DEFAULT_SOCIAL_CARD}`

  const createContainer = async (img: string) => {
    const cParams = new URLSearchParams({
      image_url: img,
      caption: caption.slice(0, 2150),
      access_token: pageToken,
    })
    const cRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igId)}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cParams.toString(),
    })
    const cData = (await cRes.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
    return { ok: cRes.ok && Boolean(cData.id), id: cData.id, errMsg: cData?.error?.message || `IG container HTTP ${cRes.status}` }
  }

  try {
    let container = await createContainer(imageUrl)

    // Auto-fallback to guaranteed 4:5 Sentinel JPEG card if a venue image has an unsupported aspect ratio or format
    if (!container.ok && imageUrl !== fallbackCard && /aspect ratio|media type|image|format|download/i.test(container.errMsg)) {
      container = await createContainer(fallbackCard)
    }

    if (!container.ok || !container.id) {
      await logSocialPost(env, 'instagram', eventId, 'failed', caption, linkUrl, undefined, container.errMsg)
      return { platform: 'instagram', ok: false, configured: true, error: container.errMsg }
    }

    // Wait until Instagram finishes ingesting the image so media_publish never hits "Media ID is not available"
    const readyState = await waitForIgContainerReady(container.id, pageToken)
    if (readyState === 'ERROR' && imageUrl !== fallbackCard) {
      const retryContainer = await createContainer(fallbackCard)
      if (retryContainer.ok && retryContainer.id) {
        container = retryContainer
        await waitForIgContainerReady(container.id, pageToken)
      }
    }

    const pParams = new URLSearchParams({
      creation_id: container.id,
      access_token: pageToken,
    })
    const pRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igId)}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: pParams.toString(),
    })
    const pData = (await pRes.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
    if (!pRes.ok || !pData.id) {
      const errMsg = pData?.error?.message || `IG publish HTTP ${pRes.status}`
      await logSocialPost(env, 'instagram', eventId, 'failed', caption, linkUrl, undefined, errMsg)
      return { platform: 'instagram', ok: false, configured: true, error: errMsg }
    }

    await logSocialPost(env, 'instagram', eventId, 'posted', caption, linkUrl, pData.id)
    return { platform: 'instagram', ok: true, configured: true, postId: pData.id, postType: 'photo' }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Instagram network error')
    await logSocialPost(env, 'instagram', eventId, 'failed', caption, linkUrl, undefined, errMsg)
    return { platform: 'instagram', ok: false, configured: true, error: errMsg }
  }
}

// ---------------------------------------------------------------------------
// 2. Meta Threads Publisher (Threads Graph API v1.0)
// ---------------------------------------------------------------------------
async function publishToThreads(
  env: SocialEnv,
  text: string,
  imageUrl: string | null,
  eventId: string | null,
  linkUrl: string
): Promise<ChannelPublishResult> {
  const userId = (env.THREADS_USER_ID || '').trim()
  const token = (env.THREADS_ACCESS_TOKEN || '').trim()
  if (!userId || !token) {
    return {
      platform: 'threads',
      ok: false,
      configured: false,
      error: 'THREADS_USER_ID and THREADS_ACCESS_TOKEN secrets are not configured yet.',
    }
  }

  const trimmedText = text.slice(0, 495)
  try {
    const params = new URLSearchParams({
      media_type: imageUrl ? 'IMAGE' : 'TEXT',
      text: trimmedText,
      access_token: token,
    })
    if (imageUrl) params.set('image_url', imageUrl)

    const cRes = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    const cData = (await cRes.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
    if (!cRes.ok || !cData.id) {
      const errMsg = cData?.error?.message || `Threads container HTTP ${cRes.status}`
      await logSocialPost(env, 'threads', eventId, 'failed', trimmedText, linkUrl, undefined, errMsg)
      return { platform: 'threads', ok: false, configured: true, error: errMsg }
    }

    const pParams = new URLSearchParams({
      creation_id: cData.id,
      access_token: token,
    })
    const pRes = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: pParams.toString(),
    })
    const pData = (await pRes.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
    if (!pRes.ok || !pData.id) {
      const errMsg = pData?.error?.message || `Threads publish HTTP ${pRes.status}`
      await logSocialPost(env, 'threads', eventId, 'failed', trimmedText, linkUrl, undefined, errMsg)
      return { platform: 'threads', ok: false, configured: true, error: errMsg }
    }

    await logSocialPost(env, 'threads', eventId, 'posted', trimmedText, linkUrl, pData.id)
    return { platform: 'threads', ok: true, configured: true, postId: pData.id, postType: imageUrl ? 'image' : 'text' }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Threads network error')
    await logSocialPost(env, 'threads', eventId, 'failed', trimmedText, linkUrl, undefined, errMsg)
    return { platform: 'threads', ok: false, configured: true, error: errMsg }
  }
}

// ---------------------------------------------------------------------------
// 3. X / Twitter Publisher (API v2 + Pure Web Crypto OAuth 1.0a HMAC-SHA1)
// ---------------------------------------------------------------------------
function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

async function buildOAuth1Header(
  method: string,
  url: string,
  consumerKey: string,
  consumerSecret: string,
  token: string,
  tokenSecret: string
): Promise<string> {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: crypto.randomUUID().replace(/-/g, ''),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: token,
    oauth_version: '1.0',
  }

  const parsedUrl = new URL(url)
  const baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`
  const sigPairs: Array<[string, string]> = []
  for (const [k, v] of parsedUrl.searchParams.entries()) {
    sigPairs.push([rfc3986Encode(k), rfc3986Encode(v)])
  }
  for (const [k, v] of Object.entries(oauthParams)) {
    sigPairs.push([rfc3986Encode(k), rfc3986Encode(v)])
  }
  sigPairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
  const paramString = sigPairs.map(([k, v]) => `${k}=${v}`).join('&')
  const baseString = `${method.toUpperCase()}&${rfc3986Encode(baseUrl)}&${rfc3986Encode(paramString)}`
  const signingKey = `${rfc3986Encode(consumerSecret)}&${rfc3986Encode(tokenSecret)}`

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(signingKey),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  )
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(baseString))
  const bytes = new Uint8Array(sigBuf)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  oauthParams.oauth_signature = btoa(bin)

  const headerParts = Object.keys(oauthParams)
    .sort()
    .map((k) => `${rfc3986Encode(k)}="${rfc3986Encode(oauthParams[k])}"`)
  return `OAuth ${headerParts.join(', ')}`
}

async function publishToX(
  env: SocialEnv,
  tweetText: string,
  eventId: string | null,
  linkUrl: string
): Promise<ChannelPublishResult> {
  const apiKey = (env.X_API_KEY || '').trim()
  const apiSecret = (env.X_API_SECRET || '').trim()
  const accToken = (env.X_ACCESS_TOKEN || '').trim()
  const accSecret = (env.X_ACCESS_TOKEN_SECRET || '').trim()
  if (!apiKey || !apiSecret || !accToken || !accSecret) {
    return {
      platform: 'x',
      ok: false,
      configured: false,
      error: 'X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, and X_ACCESS_TOKEN_SECRET are not configured yet.',
    }
  }

  const url = 'https://api.x.com/2/tweets'
  try {
    const authHeader = await buildOAuth1Header('POST', url, apiKey, apiSecret, accToken, accSecret)
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: tweetText }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      data?: { id?: string }
      detail?: string
      title?: string
    }
    if (!res.ok || !data?.data?.id) {
      const errMsg = data?.detail || data?.title || `X API HTTP ${res.status}`
      await logSocialPost(env, 'x', eventId, 'failed', tweetText, linkUrl, undefined, errMsg)
      return { platform: 'x', ok: false, configured: true, error: errMsg }
    }
    await logSocialPost(env, 'x', eventId, 'posted', tweetText, linkUrl, data.data.id)
    return { platform: 'x', ok: true, configured: true, postId: data.data.id, postType: 'card' }
  } catch (err: any) {
    const errMsg = String(err?.message || 'X API network error')
    await logSocialPost(env, 'x', eventId, 'failed', tweetText, linkUrl, undefined, errMsg)
    return { platform: 'x', ok: false, configured: true, error: errMsg }
  }
}

// ---------------------------------------------------------------------------
// 4. Bluesky Publisher (AT Protocol — Rich External Link Card + Thumbnail)
// ---------------------------------------------------------------------------
async function publishToBluesky(
  env: SocialEnv,
  postText: string,
  cardTitle: string,
  cardDesc: string,
  linkUrl: string,
  thumbUrl: string | null,
  eventId: string | null
): Promise<ChannelPublishResult> {
  const handle = (env.BLUESKY_HANDLE || '').trim().replace(/^@/, '')
  const appPassword = (env.BLUESKY_APP_PASSWORD || '').trim()
  if (!handle || !appPassword) {
    return {
      platform: 'bluesky',
      ok: false,
      configured: false,
      error: 'BLUESKY_HANDLE and BLUESKY_APP_PASSWORD are not configured yet.',
    }
  }

  const trimmed = postText.slice(0, 295)
  try {
    const sessRes = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: handle, password: appPassword }),
    })
    const sess = (await sessRes.json().catch(() => ({}))) as {
      did?: string
      accessJwt?: string
      message?: string
    }
    if (!sessRes.ok || !sess.did || !sess.accessJwt) {
      const errMsg = sess?.message || `Bluesky auth HTTP ${sessRes.status}`
      await logSocialPost(env, 'bluesky', eventId, 'failed', trimmed, linkUrl, undefined, errMsg)
      return { platform: 'bluesky', ok: false, configured: true, error: errMsg }
    }

    // Optional thumbnail upload for rich website card preview
    let thumbBlob: any = undefined
    if (thumbUrl) {
      try {
        const imgRes = await fetch(thumbUrl)
        if (imgRes.ok) {
          const ct = imgRes.headers.get('Content-Type') || 'image/jpeg'
          const buf = await imgRes.arrayBuffer()
          if (buf.byteLength > 0 && buf.byteLength < 950_000) {
            const upRes = await fetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${sess.accessJwt}`,
                'Content-Type': ct.split(';')[0],
              },
              body: buf,
            })
            if (upRes.ok) {
              const upData = (await upRes.json().catch(() => ({}))) as { blob?: any }
              if (upData?.blob) thumbBlob = upData.blob
            }
          }
        }
      } catch {}
    }

    const record: Record<string, any> = {
      $type: 'app.bsky.feed.post',
      text: trimmed,
      createdAt: new Date().toISOString(),
      langs: ['en'],
      embed: {
        $type: 'app.bsky.embed.external',
        external: {
          uri: linkUrl,
          title: cardTitle.slice(0, 120),
          description: cardDesc.slice(0, 260),
          ...(thumbBlob ? { thumb: thumbBlob } : {}),
        },
      },
    }

    const recRes = await fetch('https://bsky.social/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sess.accessJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        repo: sess.did,
        collection: 'app.bsky.feed.post',
        record,
      }),
    })
    const recData = (await recRes.json().catch(() => ({}))) as { uri?: string; message?: string }
    if (!recRes.ok || !recData.uri) {
      const errMsg = recData?.message || `Bluesky post HTTP ${recRes.status}`
      await logSocialPost(env, 'bluesky', eventId, 'failed', trimmed, linkUrl, undefined, errMsg)
      return { platform: 'bluesky', ok: false, configured: true, error: errMsg }
    }

    await logSocialPost(env, 'bluesky', eventId, 'posted', trimmed, linkUrl, recData.uri)
    return { platform: 'bluesky', ok: true, configured: true, postId: recData.uri, postType: 'external_card' }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Bluesky network error')
    await logSocialPost(env, 'bluesky', eventId, 'failed', trimmed, linkUrl, undefined, errMsg)
    return { platform: 'bluesky', ok: false, configured: true, error: errMsg }
  }
}

// ---------------------------------------------------------------------------
// 5. Pinterest Publisher (API v5 — Visual Discovery Pins + Smart 3-Board Routing)
// ---------------------------------------------------------------------------
const PINTEREST_SMART_BOARDS = {
  easternJackson: '283023226522026200', // Things to Do in Eastern Jackson County
  freeFamilyIndep: '283023226522026305', // Free Family Fun in Independence, MO
  historicSquare: '283023226522026307', // Historic Independence Square
}

function selectPinterestBoardId(ev: EventForFacebook, fallbackBoardId: string): string {
  const city = detectCity(ev)
  const hay = `${ev.title || ''} ${ev.venue || ''} ${ev.description || ''}`.toLowerCase()
  const cat = String(ev.category_slug || '').toLowerCase()
  const isFree = /\bfree\b/i.test(String(ev.price || ''))

  if (
    city === 'Independence' &&
    (/\b(square|lexington|englewood|truman|vaile|bingham|courthouse|mansion|museum|historic)\b/.test(hay) ||
      cat === 'history' ||
      cat === 'arts-culture')
  ) {
    return PINTEREST_SMART_BOARDS.historicSquare
  }
  if (
    city === 'Independence' &&
    (cat === 'family' || cat === 'outdoors' || cat === 'schools' || isFree)
  ) {
    return PINTEREST_SMART_BOARDS.freeFamilyIndep
  }
  return fallbackBoardId || PINTEREST_SMART_BOARDS.easternJackson
}

async function publishToPinterest(
  env: SocialEnv,
  title: string,
  description: string,
  imageUrl: string,
  linkUrl: string,
  eventId: string | null,
  boardIdOverride?: string
): Promise<ChannelPublishResult> {
  const token = (env.PINTEREST_ACCESS_TOKEN || '').trim()
  const boardId = (boardIdOverride || env.PINTEREST_BOARD_ID || '').trim()
  if (!token || !boardId) {
    return {
      platform: 'pinterest',
      ok: false,
      configured: false,
      error: 'PINTEREST_ACCESS_TOKEN and PINTEREST_BOARD_ID are not configured yet.',
    }
  }

  try {
    const res = await fetch('https://api.pinterest.com/v5/pins', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        board_id: boardId,
        title: title.slice(0, 98),
        description: description.slice(0, 490),
        link: linkUrl,
        media_source: {
          source_type: 'image_url',
          url: imageUrl,
        },
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string }
    if (!res.ok || !data.id) {
      const errMsg = data?.message || `Pinterest HTTP ${res.status}`
      await logSocialPost(env, 'pinterest', eventId, 'failed', `${title} — ${description}`, linkUrl, undefined, errMsg)
      return { platform: 'pinterest', ok: false, configured: true, error: errMsg }
    }
    await logSocialPost(env, 'pinterest', eventId, 'posted', `${title} — ${description}`, linkUrl, data.id)
    return { platform: 'pinterest', ok: true, configured: true, postId: data.id, postType: 'pin' }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Pinterest network error')
    await logSocialPost(env, 'pinterest', eventId, 'failed', title, linkUrl, undefined, errMsg)
    return { platform: 'pinterest', ok: false, configured: true, error: errMsg }
  }
}

// ---------------------------------------------------------------------------
// 6. Google Business Profile Publisher (Search & Maps Local Posts API v4)
// ---------------------------------------------------------------------------
async function publishToGbp(
  env: SocialEnv,
  summary: string,
  imageUrl: string,
  linkUrl: string,
  eventId: string | null
): Promise<ChannelPublishResult> {
  const accountId = (env.GBP_ACCOUNT_ID || '').trim()
  const locationId = (env.GBP_LOCATION_ID || '').trim()
  const clientId = (env.GBP_CLIENT_ID || '').trim()
  const clientSecret = (env.GBP_CLIENT_SECRET || '').trim()
  const refreshToken = (env.GBP_REFRESH_TOKEN || '').trim()
  if (!accountId || !locationId || !clientId || !clientSecret || !refreshToken) {
    return {
      platform: 'gbp',
      ok: false,
      configured: false,
      error: 'Google Business Profile OAuth2 secrets are not configured yet.',
    }
  }

  try {
    const tokRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    })
    const tokData = (await tokRes.json().catch(() => ({}))) as { access_token?: string; error_description?: string }
    if (!tokRes.ok || !tokData.access_token) {
      const errMsg = tokData?.error_description || `Google OAuth HTTP ${tokRes.status}`
      await logSocialPost(env, 'gbp', eventId, 'failed', summary, linkUrl, undefined, errMsg)
      return { platform: 'gbp', ok: false, configured: true, error: errMsg }
    }

    const postBody: Record<string, any> = {
      languageCode: 'en-US',
      summary: summary.slice(0, 1450),
      topicType: 'STANDARD',
      callToAction: {
        actionType: 'LEARN_MORE',
        url: linkUrl,
      },
      media: [
        {
          mediaFormat: 'PHOTO',
          sourceUrl: imageUrl,
        },
      ],
    }

    const gbpUrl = `https://mybusiness.googleapis.com/v4/accounts/${encodeURIComponent(accountId)}/locations/${encodeURIComponent(locationId)}/localPosts`
    const res = await fetch(gbpUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokData.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(postBody),
    })
    const data = (await res.json().catch(() => ({}))) as { name?: string; error?: { message?: string } }
    if (!res.ok || !data.name) {
      const errMsg = data?.error?.message || `GBP Local Post HTTP ${res.status}`
      await logSocialPost(env, 'gbp', eventId, 'failed', summary, linkUrl, undefined, errMsg)
      return { platform: 'gbp', ok: false, configured: true, error: errMsg }
    }
    await logSocialPost(env, 'gbp', eventId, 'posted', summary, linkUrl, data.name)
    return { platform: 'gbp', ok: true, configured: true, postId: data.name, postType: 'local_post' }
  } catch (err: any) {
    const errMsg = String(err?.message || 'Google Business Profile network error')
    await logSocialPost(env, 'gbp', eventId, 'failed', summary, linkUrl, undefined, errMsg)
    return { platform: 'gbp', ok: false, configured: true, error: errMsg }
  }
}

// ---------------------------------------------------------------------------
// Unified Single-Event Dispatcher
// ---------------------------------------------------------------------------
export async function publishEventToChannel(
  env: SocialEnv,
  ev: EventForFacebook,
  platform: SocialPlatform,
  opts?: { force?: boolean; customMessage?: string; logEventId?: string }
): Promise<ChannelPublishResult> {
  if (platform === 'facebook') {
    const r = await publishEventToFacebook(env, ev, opts)
    return { platform: 'facebook', ...r }
  }

  const dedupeEventId = opts?.logEventId || ev.id
  if (!opts?.force) {
    const existingId = await alreadyPostedToPlatform(env, platform, dedupeEventId)
    if (existingId) {
      return { platform, ok: true, configured: true, skipped: true, postId: existingId }
    }
  }

  const baseUrl = cleanBaseUrl(env)
  const city = detectCity(ev)
  const isFree = /\bfree\b/i.test(String(ev.price || ''))
  const isPick = Number(ev.featured_in_newsletter) === 1
  const campaign = dedupeEventId.endsWith(':wave2')
    ? 'wave2_weekend'
    : isPick
      ? 'thursday_pick'
      : 'wave1_spotlight'
  const imageUrl = toAbsImage(ev.image_url, baseUrl)
  const igImageUrl = toInstagramJpegImage(imageUrl, baseUrl)
  const trackedUrl = buildTrackedUrl(baseUrl, `/events/${encodeURIComponent(ev.slug)}`, platform, campaign)
  const take = String(ev.sentinel_take || ev.description || '').trim()

  if (platform === 'instagram') {
    const caption =
      (opts?.customMessage || '').trim() ||
      [
        `★ ${isPick ? 'THURSDAY PICK' : 'LOCAL EVENT'}${isFree ? ' · FREE' : ''} IN ${city.toUpperCase()}: ${ev.title}`,
        '',
        take ? `“${take.slice(0, 320)}” — The Sentinel` : '',
        '',
        `📅 ${ev.date_display || ev.start_date}`,
        `📍 ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`,
        '',
        `Who are you bringing with you? Tag a friend below!`,
        `👉 Full details & free Thursday weekend guide at link in bio (independencesentinel.com/events)`,
        '',
        `#IndependenceMO #EasternJacksonCounty #KCWeekend #MissouriEvents #IndependenceSentinel`,
      ]
        .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
        .join('\n')
    return publishToInstagram(env, igImageUrl, caption, dedupeEventId, trackedUrl)
  }

  if (platform === 'threads') {
    const text =
      (opts?.customMessage || '').trim() ||
      [
        `★ ${isPick ? 'Thursday Pick' : 'Local Event'}${isFree ? ' (FREE)' : ''} in ${city}: ${ev.title}`,
        take ? `“${take.slice(0, 175)}”` : '',
        `📅 ${ev.date_display || ev.start_date} · 📍 ${ev.venue}`,
        `👉 ${trackedUrl}`,
      ]
        .filter(Boolean)
        .join('\n\n')
    return publishToThreads(env, text, igImageUrl, dedupeEventId, trackedUrl)
  }

  if (platform === 'x') {
    const prefix = `${isPick ? '★ Thursday Pick' : 'Local Event'}${isFree ? ' (FREE)' : ''} in ${city}: `
    const meta = ` · ${ev.date_display || ev.start_date} @ ${ev.venue}`
    // X t.co always counts any URL as 23 chars; keep text + link safely <= 275 chars
    const maxBody = 215
    let body = `${prefix}${ev.title}${meta}`
    if (body.length > maxBody) body = body.slice(0, maxBody - 1) + '…'
    const tweetText = (opts?.customMessage || '').trim() || `${body}\n\n${trackedUrl}\n#IndependenceMO`
    return publishToX(env, tweetText, dedupeEventId, trackedUrl)
  }

  if (platform === 'bluesky') {
    const text =
      (opts?.customMessage || '').trim() ||
      [
        `★ ${isPick ? 'Thursday Pick' : 'Local Event'}${isFree ? ' · FREE' : ''} in ${city}: ${ev.title}`,
        take ? take.slice(0, 130) : `${ev.date_display || ev.start_date} · ${ev.venue}`,
        `#IndependenceMO #EasternJacksonCounty`,
      ]
        .filter(Boolean)
        .join('\n\n')
    return publishToBluesky(
      env,
      text,
      `${ev.title} (${ev.date_display || ev.start_date})`,
      take || `${ev.venue} · ${ev.price || 'Local Event'}`,
      trackedUrl,
      igImageUrl,
      dedupeEventId
    )
  }

  if (platform === 'pinterest') {
    const title = `${ev.title} — ${city}, MO (${ev.date_display || ev.start_date})`
    const desc = `${take ? take + ' ' : ''}Happening at ${ev.venue} (${ev.price || 'Check details'}). Discover more verified weekend events across Independence & Eastern Jackson County on The Independence Sentinel.`
    const boardId = selectPinterestBoardId(ev, env.PINTEREST_BOARD_ID || '')
    return publishToPinterest(env, title, desc, igImageUrl, trackedUrl, dedupeEventId, boardId)
  }

  // Google Business Profile
  const summary =
    (opts?.customMessage || '').trim() ||
    [
      `${isPick ? 'Thursday Pick' : 'Upcoming Local Event'} in ${city}: ${ev.title}`,
      `${ev.date_display || ev.start_date} · ${ev.venue}${ev.price ? ` (${ev.price})` : ''}`,
      take ? take.slice(0, 400) : '',
      'Tap Learn More for full details, directions, and 1-tap calendar save on The Independence Sentinel.',
    ]
      .filter(Boolean)
      .join('\n\n')
  return publishToGbp(env, summary, igImageUrl, trackedUrl, dedupeEventId)
}

// ---------------------------------------------------------------------------
// Unified Weekly Weekend Roundup Dispatcher (All Configured Channels)
// ---------------------------------------------------------------------------
export async function publishRoundupToChannels(
  env: SocialEnv,
  platforms: SocialPlatform[],
  opts?: { skipAlcohol?: boolean }
): Promise<{ ok: boolean; eventCount: number; results: ChannelPublishResult[] }> {
  const baseUrl = cleanBaseUrl(env)
  const todayIso = new Date().toISOString().slice(0, 10)
  const skipAlcohol = opts?.skipAlcohol !== false

  const rows = await env.DB.prepare(
    `SELECT id, slug, title, start_date, date_display, venue, price, age_restricted, featured_in_newsletter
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
  const results: ChannelPublishResult[] = []
  const cardImg = `${baseUrl}${DEFAULT_SOCIAL_CARD}`

  for (const platform of platforms) {
    if (platform === 'facebook') {
      const r = await publishWeeklyRoundupToFacebook(env, { skipAlcohol })
      results.push({ platform: 'facebook', ...r })
      continue
    }

    if (picks.length === 0) {
      results.push({
        platform,
        ok: false,
        configured: true,
        error: 'No upcoming Thursday Picks are starred yet.',
      })
      continue
    }

    const eventsUrl = buildTrackedUrl(baseUrl, '/events', platform, 'weekend_roundup')
    const joinUrl = buildTrackedUrl(baseUrl, '/join', platform, 'weekend_roundup')
    const bulletList = picks
      .slice(0, 8)
      .map((ev) => `• ${/\bfree\b/i.test(String(ev.price || '')) ? '[FREE] ' : ''}${ev.title} (${ev.date_display || ev.start_date} @ ${ev.venue})`)
      .join('\n')

    if (platform === 'instagram') {
      const caption = [
        `★ THIS WEEKEND IN INDEPENDENCE & EASTERN JACKSON COUNTY — ${picks.length} verified picks worth leaving the house for:`,
        '',
        bulletList,
        '',
        `Which one is on your weekend plan? Drop it below or tag a friend!`,
        `👉 Full calendar & free Thursday email at link in bio (independencesentinel.com)`,
        '',
        `#IndependenceMO #EasternJacksonCounty #BlueSpringsMO #LeesSummitMO #IndependenceSentinel`,
      ].join('\n')
      results.push(await publishToInstagram(env, cardImg, caption, null, eventsUrl))
    } else if (platform === 'threads') {
      const shortList = picks.slice(0, 4).map((e) => `• ${e.title} (${e.venue})`).join('\n')
      const text = `★ This weekend in Independence & Eastern Jackson County (${picks.length} verified picks):\n\n${shortList}\n\n👉 Full list: ${eventsUrl}\n📰 Free Thursday email: ${joinUrl}`
      results.push(await publishToThreads(env, text, cardImg, null, eventsUrl))
    } else if (platform === 'x') {
      const top2 = picks.slice(0, 2).map((e) => e.title).join(', ')
      const tweet = `★ This weekend in Independence & Eastern Jackson County — ${picks.length} verified picks including ${top2.slice(0, 95)} & more.\n\nFull calendar:\n${eventsUrl}\n\n#IndependenceMO #KCMO`
      results.push(await publishToX(env, tweet, null, eventsUrl))
    } else if (platform === 'bluesky') {
      const top3 = picks.slice(0, 3).map((e) => `• ${e.title}`).join('\n')
      const text = `★ This weekend in Independence & Eastern Jackson County (${picks.length} verified picks):\n\n${top3}\n\nSee the full weekend guide below 👇 #IndependenceMO`
      results.push(
        await publishToBluesky(
          env,
          text,
          `This Weekend in Independence & Eastern Jackson County (${picks.length} Picks)`,
          'Verified local events worth leaving the house for — free every Thursday from The Independence Sentinel.',
          eventsUrl,
          cardImg,
          null
        )
      )
    } else if (platform === 'pinterest') {
      results.push(
        await publishToPinterest(
          env,
          `This Weekend in Independence & Eastern Jackson County (${picks.length} Local Picks)`,
          `Top verified things to do this weekend in Independence, Blue Springs, Lee's Summit & Eastern Jackson County:\n${bulletList}`,
          cardImg,
          eventsUrl,
          null
        )
      )
    } else if (platform === 'gbp') {
      const summary = `This Weekend in Independence & Eastern Jackson County — ${picks.length} verified local events:\n\n${bulletList}\n\nTap Learn More to browse the full calendar and subscribe free to Thursday's edition.`
      results.push(await publishToGbp(env, summary, cardImg, eventsUrl, null))
    }
  }

  return {
    ok: results.some((r) => r.ok),
    eventCount: picks.length,
    results,
  }
}

// ---------------------------------------------------------------------------
// Cancellation / Reschedule / Change Update Commenter (Facebook & Instagram)
// ---------------------------------------------------------------------------
export interface EventUpdateResult {
  ok: boolean
  eventId: string
  commentedCount: number
  standaloneFbPostId?: string
  skipped?: boolean
  details: Array<{ platform: string; targetId: string; ok: boolean; commentId?: string; error?: string }>
}

export async function postEventUpdateToSocial(
  env: SocialEnv,
  opts: {
    eventId: string
    mode: 'auto_cautious' | 'confirmed_editor'
    statusHint?: string
    customMessage?: string
    alsoPostStandaloneFb?: boolean
  }
): Promise<EventUpdateResult> {
  const ev = await env.DB.prepare(
    `SELECT id, slug, title, start_date, date_display, venue, fb_post_id, freshness_status
       FROM events WHERE id = ? LIMIT 1`
  )
    .bind(opts.eventId)
    .first<{
      id: string
      slug: string
      title: string
      start_date: string
      date_display: string
      venue: string
      fb_post_id?: string | null
      freshness_status?: string | null
    }>()

  if (!ev) {
    return { ok: false, eventId: opts.eventId, commentedCount: 0, details: [] }
  }

  const logKey = opts.mode === 'auto_cautious' ? `${ev.id}:update-auto` : `${ev.id}:update-confirmed`
  if (opts.mode === 'auto_cautious') {
    const already = await env.DB.prepare(
      `SELECT id FROM social_posts WHERE event_id = ? AND status = 'posted' LIMIT 1`
    )
      .bind(logKey)
      .first<{ id: string }>()
      .catch(() => null)
    if (already?.id) {
      return { ok: true, eventId: ev.id, commentedCount: 0, skipped: true, details: [] }
    }
  }

  const baseUrl = cleanBaseUrl(env)
  const eventUrl = `${baseUrl}/events/${encodeURIComponent(ev.slug)}`
  const statusKind = opts.statusHint || ev.freshness_status || 'changed'

  const defaultAutoMsg =
    statusKind === 'sold_out'
      ? `🎟️ HEADS-UP: The official venue page currently lists "${ev.title}" as Sold Out / At Capacity. Check live status & other local picks here: ${eventUrl}`
      : `⚠️ HEADS-UP: The official venue page appears to have updated, postponed, or canceled "${ev.title}". Please double-check the latest verified details before heading out: ${eventUrl}`

  const defaultConfirmedMsg =
    statusKind === 'canceled'
      ? `⚠️ VENUE UPDATE: "${ev.title}" has been confirmed canceled/postponed by the venue. Latest details & other weekend picks: ${eventUrl}`
      : `⚠️ SCHEDULE UPDATE for "${ev.title}": Now ${ev.date_display || ev.start_date} at ${ev.venue}. Full updated details: ${eventUrl}`

  const message =
    (opts.customMessage || '').trim() ||
    (opts.mode === 'auto_cautious' ? defaultAutoMsg : defaultConfirmedMsg)

  // Find all previously published Facebook & Instagram post IDs for this event (Wave 1 + Wave 2)
  const postedRows = await env.DB.prepare(
    `SELECT platform, external_post_id
       FROM social_posts
      WHERE platform IN ('facebook', 'instagram')
        AND status = 'posted'
        AND external_post_id IS NOT NULL
        AND event_id IN (?, ?)`
  )
    .bind(ev.id, `${ev.id}:wave2`)
    .all<{ platform: 'facebook' | 'instagram'; external_post_id: string }>()
    .catch(() => ({ results: [] }))

  const fbTargets = new Set<string>()
  const igTargets = new Set<string>()
  if (ev.fb_post_id && ev.fb_post_id.trim()) fbTargets.add(ev.fb_post_id.trim())
  for (const r of postedRows.results || []) {
    const ext = String(r.external_post_id || '').trim()
    if (!ext) continue
    if (r.platform === 'facebook') fbTargets.add(ext)
    if (r.platform === 'instagram') igTargets.add(ext)
  }

  const rawToken = (env.FACEBOOK_PAGE_ACCESS_TOKEN || '').trim()
  const pageId = (env.FACEBOOK_PAGE_ID || '').trim()
  if (!rawToken || !pageId) {
    return { ok: false, eventId: ev.id, commentedCount: 0, details: [] }
  }

  const pageToken = await resolveFbPageToken(pageId, rawToken)
  const details: EventUpdateResult['details'] = []
  let commentedCount = 0

  // 1. Comment on every existing Facebook post for this event
  for (const fbId of fbTargets) {
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(fbId)}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ message, access_token: pageToken }).toString(),
      })
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
      if (res.ok && data.id) {
        commentedCount++
        details.push({ platform: 'facebook', targetId: fbId, ok: true, commentId: data.id })
        await logSocialPost(env, 'facebook', logKey, 'posted', `[COMMENT] ${message}`, eventUrl, data.id)
      } else {
        const err = data?.error?.message || `FB comment HTTP ${res.status}`
        details.push({ platform: 'facebook', targetId: fbId, ok: false, error: err })
      }
    } catch (err: any) {
      details.push({ platform: 'facebook', targetId: fbId, ok: false, error: String(err?.message || 'FB network error') })
    }
  }

  // 2. Comment on every existing Instagram post for this event
  for (const igId of igTargets) {
    try {
      const igMsg = message.replace(eventUrl, 'link in bio (independencesentinel.com/events)')
      const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igId)}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ message: igMsg, access_token: pageToken }).toString(),
      })
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
      if (res.ok && data.id) {
        commentedCount++
        details.push({ platform: 'instagram', targetId: igId, ok: true, commentId: data.id })
        await logSocialPost(env, 'instagram', logKey, 'posted', `[COMMENT] ${igMsg}`, eventUrl, data.id)
      } else {
        const err = data?.error?.message || `IG comment HTTP ${res.status}`
        details.push({ platform: 'instagram', targetId: igId, ok: false, error: err })
      }
    } catch (err: any) {
      details.push({ platform: 'instagram', targetId: igId, ok: false, error: String(err?.message || 'IG network error') })
    }
  }

  // 3. Optional standalone Facebook Page Schedule Update post (editor-confirmed only)
  let standaloneFbPostId: string | undefined
  if (opts.mode === 'confirmed_editor' && opts.alsoPostStandaloneFb) {
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          message,
          link: eventUrl,
          access_token: pageToken,
        }).toString(),
      })
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
      if (res.ok && data.id) {
        standaloneFbPostId = data.id
        details.push({ platform: 'facebook_feed', targetId: pageId, ok: true, commentId: data.id })
        await logSocialPost(env, 'facebook', logKey, 'posted', `[ALERT POST] ${message}`, eventUrl, data.id)
      } else {
        details.push({
          platform: 'facebook_feed',
          targetId: pageId,
          ok: false,
          error: data?.error?.message || `FB feed HTTP ${res.status}`,
        })
      }
    } catch (err: any) {
      details.push({ platform: 'facebook_feed', targetId: pageId, ok: false, error: String(err?.message || 'FB error') })
    }
  }

  return {
    ok: commentedCount > 0 || Boolean(standaloneFbPostId) || (fbTargets.size === 0 && igTargets.size === 0),
    eventId: ev.id,
    commentedCount,
    standaloneFbPostId,
    details,
  }
}
