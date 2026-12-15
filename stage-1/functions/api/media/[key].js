/**
 * Cloudflare Pages Function: GET /api/media/:key
 *
 * Serves mirrored event photos directly from the Cloudflare R2 bucket (env.MEDIA)
 * with immutable 1-year edge caching and ETag support — immune to third-party
 * hotlink blocks, expired venue URLs, or slow upstream image hosts.
 */

const SAFE_KEY_RE = /^[a-z0-9][a-z0-9._-]{1,120}\.(jpg|jpeg|png|webp|gif|avif)$/i

export async function onRequestGet({ params, env, request }) {
  const key = String(params.key || '').trim()
  if (!SAFE_KEY_RE.test(key) || !env.MEDIA) {
    return new Response('Not found', { status: 404 })
  }

  const object = await env.MEDIA.get(`events/${key}`)
  if (!object) {
    return new Response('Not found', { status: 404 })
  }

  const headers = new Headers()
  object.writeHttpMetadata(headers)
  if (!headers.get('Content-Type')) {
    headers.set('Content-Type', guessContentType(key))
  }
  headers.set('ETag', object.httpEtag)
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  headers.set('X-Content-Type-Options', 'nosniff')

  const ifNoneMatch = request.headers.get('If-None-Match')
  if (ifNoneMatch && ifNoneMatch === object.httpEtag) {
    return new Response(null, { status: 304, headers })
  }

  return new Response(object.body, { status: 200, headers })
}

function guessContentType(filename) {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.avif')) return 'image/avif'
  return 'image/jpeg'
}
