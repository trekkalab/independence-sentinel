/**
 * The Independence Sentinel | Shared Security Hardening Utilities (Pages Functions)
 *
 * Provides:
 *  - D1-backed per-IP/identifier rate limiting (privacy-preserving SHA-256 IP hashes)
 *  - Strict fail-closed Cloudflare Turnstile verification in production
 *  - Same-origin request validation
 *  - Strict IPv4 + IPv6 SSRF host blocking + per-hop `redirect: 'manual'` safe fetcher
 *  - Constant-time Web Crypto HMAC-SHA256 signing & verification
 */

export async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input || '')))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function getClientIpHash(request) {
  const ip =
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  return (await sha256Hex(`sentinel-ip:${ip}`)).slice(0, 24)
}

export async function checkRateLimit(env, scope, identifier, { maxHits = 10, windowSeconds = 900 } = {}) {
  if (!env || !env.DB) {
    return { allowed: true, remaining: maxHits, retryAfterSeconds: 0 }
  }
  const nowSec = Math.floor(Date.now() / 1000)
  const key = `${scope}:${String(identifier || 'anon').slice(0, 64)}`

  try {
    const existing = await env.DB.prepare(
      `SELECT hits, window_start FROM rate_limits WHERE bucket_key = ? LIMIT 1`
    )
      .bind(key)
      .first()

    if (!existing || nowSec - Number(existing.window_start) >= windowSeconds) {
      await env.DB.prepare(
        `INSERT INTO rate_limits (bucket_key, hits, window_start, updated_at)
         VALUES (?, 1, ?, datetime('now'))
         ON CONFLICT(bucket_key) DO UPDATE SET
           hits = 1,
           window_start = excluded.window_start,
           updated_at = datetime('now')`
      )
        .bind(key, nowSec)
        .run()
      return { allowed: true, remaining: Math.max(0, maxHits - 1), retryAfterSeconds: 0 }
    }

    const currentHits = Number(existing.hits) || 0
    if (currentHits >= maxHits) {
      const retryAfter = Math.max(1, windowSeconds - (nowSec - Number(existing.window_start)))
      return { allowed: false, remaining: 0, retryAfterSeconds: retryAfter }
    }

    await env.DB.prepare(
      `UPDATE rate_limits SET hits = hits + 1, updated_at = datetime('now') WHERE bucket_key = ?`
    )
      .bind(key)
      .run()

    return {
      allowed: true,
      remaining: Math.max(0, maxHits - (currentHits + 1)),
      retryAfterSeconds: 0,
    }
  } catch (err) {
    // Do not block legitimate traffic if migration hasn't run yet
    console.error('Rate limit D1 error:', err)
    return { allowed: true, remaining: maxHits, retryAfterSeconds: 0 }
  }
}

export async function clearRateLimit(env, scope, identifier) {
  if (!env || !env.DB) return
  const key = `${scope}:${String(identifier || 'anon').slice(0, 64)}`
  await env.DB.prepare(`DELETE FROM rate_limits WHERE bucket_key = ?`).bind(key).run().catch(() => {})
}

export function isSameOriginRequest(request) {
  const origin = request.headers.get('Origin') || ''
  if (!origin) return false
  try {
    const reqUrl = new URL(request.url)
    return origin === reqUrl.origin
  } catch {
    return false
  }
}

export async function verifyTurnstileStrict(token, request, env) {
  const secret = String((env && env.TURNSTILE_SECRET_KEY) || '').trim()
  let isProdHost = false
  try {
    const host = new URL(request.url).hostname.toLowerCase()
    isProdHost = host === 'independencesentinel.com' || host.endsWith('.independencesentinel.com')
  } catch {}

  if (!secret) {
    // Fail closed on production domain; allow local dev without Turnstile secret
    return !isProdHost
  }

  const cleanToken = String(token || '').trim()
  if (!cleanToken) return false

  const ip = request.headers.get('CF-Connecting-IP') || ''
  const formData = new URLSearchParams()
  formData.set('secret', secret)
  formData.set('response', cleanToken)
  if (ip) formData.set('remoteip', ip)

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(5000),
    })
    const outcome = await res.json()
    return Boolean(outcome && outcome.success)
  } catch (err) {
    console.error('Turnstile verify error:', err)
    return false
  }
}

/**
 * Strict SSRF host validator blocking IPv4 + IPv6 private, loopback, link-local,
 * CGNAT, ULA, unspecified, numeric/hex IP tricks, and internal hostnames.
 */
export function isPublicHttpUrlStrict(raw) {
  try {
    const u = new URL(String(raw || '').trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    if (u.username || u.password) return false

    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (!host) return false

    // Local & internal hostnames
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal' ||
      host === 'metadata'
    ) {
      return false
    }

    // Reject raw decimal/hex/octal single-token IPv4 tricks (e.g. http://2130706433 or 0x7f000001)
    if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
      return false
    }

    // IPv4 private & reserved ranges
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      const octets = host.split('.').map(Number)
      if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
      const [a, b] = octets
      if (
        a === 0 ||                               // 0.0.0.0/8
        a === 10 ||                              // 10.0.0.0/8
        a === 127 ||                             // 127.0.0.0/8 loopback
        (a === 169 && b === 254) ||              // 169.254.0.0/16 link-local / cloud metadata
        (a === 172 && b >= 16 && b <= 31) ||     // 172.16.0.0/12
        (a === 192 && b === 168) ||              // 192.168.0.0/16
        (a === 100 && b >= 64 && b <= 127) ||    // 100.64.0.0/10 CGNAT
        a >= 224                                 // multicast / reserved
      ) {
        return false
      }
      return true
    }

    // IPv6 literals (contains colon): block loopback, unspecified, ULA, link-local, mapped IPv4
    if (host.includes(':')) {
      if (
        host === '::' ||
        host === '::1' ||
        host.startsWith('fc') ||
        host.startsWith('fd') ||
        host.startsWith('fe8') ||
        host.startsWith('fe9') ||
        host.startsWith('fea') ||
        host.startsWith('feb') ||
        host.startsWith('::ffff:') ||
        host.startsWith('0:')
      ) {
        return false
      }
      return true
    }

    // Require at least one dot for public DNS hostnames
    return host.includes('.')
  } catch {
    return false
  }
}

/**
 * SSRF-safe fetch that uses `redirect: 'manual'` and validates every redirect hop
 * against `isPublicHttpUrlStrict` (max 3 hops).
 */
export async function safeFetchPublicUrl(rawUrl, init = {}, { maxHops = 3, timeoutMs = 7000 } = {}) {
  let currentUrl = String(rawUrl || '').trim()
  if (!isPublicHttpUrlStrict(currentUrl)) {
    throw new Error('Blocked non-public URL')
  }

  for (let hop = 0; hop <= maxHops; hop++) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: 'manual',
      signal: init.signal || AbortSignal.timeout(timeoutMs),
    })

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('Location')
      if (!loc || hop === maxHops) {
        return res
      }
      const nextUrl = new URL(loc, currentUrl).toString()
      if (!isPublicHttpUrlStrict(nextUrl)) {
        throw new Error('Blocked redirect to non-public host')
      }
      currentUrl = nextUrl
      continue
    }

    return res
  }

  throw new Error('Too many redirects')
}

function toBase64Url(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function hmacSignShort(secret, message) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(String(message)))
  return toBase64Url(new Uint8Array(mac)).slice(0, 32)
}

export async function hmacVerifyShort(secret, message, providedSig) {
  if (!secret || !providedSig || typeof providedSig !== 'string') return false
  const expected = await hmacSignShort(secret, message)
  if (expected.length !== providedSig.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ providedSig.charCodeAt(i)
  }
  return diff === 0
}
