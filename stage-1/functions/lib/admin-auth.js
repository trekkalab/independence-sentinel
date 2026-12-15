/**
 * Signed 30-day HttpOnly session cookie auth for /admin
 * Uses __Host-sentinel_admin (Secure, HttpOnly, SameSite=Strict, Path=/)
 * signed with HMAC-SHA256 via Web Crypto API.
 */

export const SESSION_COOKIE_NAME = '__Host-sentinel_admin'
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60 // 30 days

function toBase64Url(bytes) {
  let str = ''
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i])
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64Url(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export async function verifyAdminApiKey(provided, env) {
  const expected = String(env.ADMIN_API_KEY || '').trim()
  const candidate = String(provided || '').trim()
  if (!expected || !candidate || candidate.length !== expected.length) return false

  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(candidate)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ])
  const va = new Uint8Array(a)
  const vb = new Uint8Array(b)
  let diff = 0
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i]
  return diff === 0
}

export async function createAdminSessionToken(env) {
  const secret = String(env.ADMIN_API_KEY || '').trim()
  if (!secret) throw new Error('Missing ADMIN_API_KEY')

  const now = Date.now()
  const payload = {
    sub: 'admin',
    iat: now,
    exp: now + SESSION_TTL_SECONDS * 1000,
  }
  const bodyPart = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)))

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`sentinel-admin-session:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(bodyPart))
  return `${bodyPart}.${toBase64Url(new Uint8Array(sig))}`
}

export async function verifyAdminSessionToken(token, env) {
  const secret = String(env.ADMIN_API_KEY || '').trim()
  if (!secret || !token || typeof token !== 'string') return false

  const parts = token.split('.')
  if (parts.length !== 2) return false
  const [bodyPart, sigPart] = parts

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(`sentinel-admin-session:${secret}`),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    )
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64Url(sigPart),
      new TextEncoder().encode(bodyPart)
    )
    if (!ok) return false
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(bodyPart)))
    return payload.sub === 'admin' && typeof payload.exp === 'number' && Date.now() < payload.exp
  } catch {
    return false
  }
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || ''
  if (!header) return null
  const parts = header.split(';')
  for (const part of parts) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim())
  }
  return null
}

function isSameOriginPost(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return true
  const origin = request.headers.get('Origin')
  if (!origin) return false
  try {
    const reqUrl = new URL(request.url)
    return origin === reqUrl.origin
  } catch {
    return false
  }
}

export async function isAdminRequestAuthorized(request, env) {
  // 1. Bearer API key auth (CLI / server-to-server)
  const auth = request.headers.get('Authorization') || ''
  if (auth.startsWith('Bearer ')) {
    if (await verifyAdminApiKey(auth.slice(7), env)) return true
  }

  // 2. Signed HttpOnly 30-day session cookie (browser)
  const cookieToken = readCookie(request, SESSION_COOKIE_NAME)
  if (cookieToken && (await verifyAdminSessionToken(cookieToken, env))) {
    // Enforce same-origin Origin header on state-changing cookie requests (defense-in-depth CSRF check)
    return isSameOriginPost(request)
  }

  return false
}

export function buildSessionCookieHeader(token) {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}`
}

export function buildClearSessionCookieHeader() {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`
}
