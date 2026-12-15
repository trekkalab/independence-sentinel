/**
 * Safe Event Image Extractor for The Independence Sentinel
 *
 * Imports an event's primary photograph from its verified public source page:
 *   1. JSON-LD Event/Article `image`
 *   2. Open Graph (`og:image`) or Twitter (`twitter:image`) meta tag
 *   3. First non-logo content `<img>` on the page
 *
 * Security:
 * - Only fetches public http(s) URLs validated by `validatePublicUrl` (SSRF-safe)
 * - Caps HTML read to 180KB and enforces a 6s timeout
 * - Validates returned image URL (accepts safe local `/images/...` or public `https://` URLs)
 */

import { validatePublicUrl } from './sanitize.js'
import { safeFetchPublicUrl } from './security.js'

const SKIP_IMAGE_RE =
  /(?:^|[/_.-])(logo|icon|favicon|sprite|spinner|loading|placeholder|avatar|emoji|pixel|spacer|badge|blank|transparent|btn|button)(?:[/_.-]|$)|\.svg(?:\?|$)|\.gif(?:\?|$)|^data:/i

export function validateEventImageUrl(raw) {
  if (raw === null || raw === undefined) return null
  const s = String(raw).trim()
  if (!s) return null
  if (s.startsWith('/images/')) {
    return /^\/images\/[a-z0-9/_-]+\.(?:webp|jpe?g|png|avif)$/i.test(s) ? s.slice(0, 300) : null
  }
  const normalized = s.startsWith('//') ? `https:${s}` : s
  const valid = validatePublicUrl(normalized, 600)
  if (!valid) return null
  // Prefer https for mixed-content & CSP safety
  return valid.startsWith('http://') ? `https://${valid.slice(7)}` : valid
}

export async function extractEventImageFromUrl(sourceUrl) {
  const safeUrl = validatePublicUrl(sourceUrl, 500)
  if (!safeUrl) return null

  try {
    const res = await safeFetchPublicUrl(
      safeUrl,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; IndependenceSentinelBot/1.0; +https://independencesentinel.com)',
          Accept: 'text/html,application/xhtml+xml,application/json',
        },
      },
      { maxHops: 3, timeoutMs: 6000 }
    )
    if (!res.ok) return null

    const ct = (res.headers.get('content-type') || '').toLowerCase()
    const raw = (await res.text()).slice(0, 180000)

    if (ct.includes('application/json')) {
      try {
        const obj = JSON.parse(raw)
        const candidate =
          obj?.item?.assetUrl ||
          obj?.upcoming?.[0]?.assetUrl ||
          obj?.items?.[0]?.assetUrl ||
          obj?.assetUrl
        return resolveImageCandidate(candidate, safeUrl)
      } catch {
        return null
      }
    }

    return extractImageFromHtml(raw, res.url || safeUrl)
  } catch {
    return null
  }
}

export function extractImageFromHtml(html, baseUrl) {
  if (!html) return null

  // 1. JSON-LD Event / NewsArticle / WebPage image
  const ldMatches = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  )
  for (const m of ldMatches) {
    try {
      const parsed = JSON.parse(m[1].trim())
      const nodes = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.['@graph'])
          ? parsed['@graph']
          : [parsed]
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue
        const t = String(node['@type'] || '').toLowerCase()
        if (!t.includes('event') && !t.includes('article')) continue
        const img = pickJsonLdImage(node.image)
        const resolved = resolveImageCandidate(img, baseUrl)
        if (resolved) return resolved
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  // 2. og:image / twitter:image meta tags
  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image(?::secure_url)?["']/gi,
    /<meta[^>]+(?:property|name)=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']twitter:image(?::src)?["']/gi,
  ]
  for (const re of metaPatterns) {
    for (const m of html.matchAll(re)) {
      const resolved = resolveImageCandidate(m[1], baseUrl)
      if (resolved) return resolved
    }
  }

  // 3. Content <img> inside <main> or <article>, then full body
  const mainMatch = html.match(/<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i)
  const regions = mainMatch ? [mainMatch[1], html] : [html]
  for (const region of regions) {
    const imgMatches = region.matchAll(/<img\b[^>]+(?:data-src|data-image|src)=["']([^"']+)["'][^>]*>/gi)
    for (const m of imgMatches) {
      const resolved = resolveImageCandidate(m[1], baseUrl)
      if (resolved) return resolved
    }
  }

  return null
}

function pickJsonLdImage(img) {
  if (!img) return null
  if (typeof img === 'string') return img
  if (Array.isArray(img)) {
    for (const entry of img) {
      const found = pickJsonLdImage(entry)
      if (found) return found
    }
    return null
  }
  if (typeof img === 'object') {
    return img.url || img.contentUrl || null
  }
  return null
}

function resolveImageCandidate(raw, baseUrl) {
  if (!raw || typeof raw !== 'string') return null
  const decoded = raw
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/&#x2F;/gi, '/')
  if (!decoded || SKIP_IMAGE_RE.test(decoded)) return null

  try {
    const resolved = new URL(decoded, baseUrl).toString()
    if (SKIP_IMAGE_RE.test(resolved)) return null
    return validateEventImageUrl(resolved)
  } catch {
    return null
  }
}
