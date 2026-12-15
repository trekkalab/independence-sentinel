/**
 * Mirror validated external event photos into Cloudflare R2 (env.MEDIA)
 * so approved event images are served directly from independencesentinel.com/api/media/...
 * with zero hotlink failures or expired third-party URLs.
 */

const ALLOWED_MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}

const MAX_IMAGE_BYTES = 4 * 1024 * 1024 // 4 MB

function isPublicHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    if (u.username || u.password) return false
    const host = u.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    ) {
      return false
    }
    return true
  } catch {
    return false
  }
}

function cleanSlugPart(str) {
  return String(str || 'event')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'event'
}

export async function mirrorImageToR2(rawUrl, slugHint, env) {
  const url = String(rawUrl || '').trim()
  if (!url) return null

  // Already hosted locally on Pages or R2
  if (url.startsWith('/images/') || url.startsWith('/api/media/')) {
    return url
  }

  if (!env || !env.MEDIA || !isPublicHttpUrl(url)) {
    return url
  }

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(7000),
    })

    if (!res.ok) return url

    const contentTypeRaw = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
    const ext = ALLOWED_MIME_TO_EXT[contentTypeRaw]
    if (!ext) return url

    const contentLength = Number(res.headers.get('Content-Length') || 0)
    if (contentLength > MAX_IMAGE_BYTES) return url

    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength < 256 || bytes.byteLength > MAX_IMAGE_BYTES) return url

    const hashBuf = await crypto.subtle.digest('SHA-256', bytes)
    const hashHex = Array.from(new Uint8Array(hashBuf).slice(0, 5))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')

    const fileName = `${cleanSlugPart(slugHint)}-${hashHex}.${ext}`
    const r2Key = `events/${fileName}`

    await env.MEDIA.put(r2Key, bytes, {
      httpMetadata: {
        contentType: contentTypeRaw,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: {
        sourceUrl: url.slice(0, 400),
      },
    })

    return `/api/media/${fileName}`
  } catch (err) {
    console.error('mirrorImageToR2 fallback (keeping original URL):', err)
    return url
  }
}
