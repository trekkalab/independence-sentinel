/**
 * Native Cloudflare Workers Web Push sender (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
 * Uses only Web Crypto API (crypto.subtle) with zero Node.js polyfill dependencies.
 */

export interface PushPayload {
  title: string
  body: string
  url?: string
  tag?: string
}

export interface PushEnv {
  DB: D1Database
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  SITE_URL?: string
}

interface StoredSub {
  id: number
  endpoint: string
  p256dh: string
  auth: string
}

const enc = new TextEncoder()

function b64uEncode(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64uDecode(str: string): Uint8Array {
  const pad = '='.repeat((4 - (str.length % 4)) % 4)
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const a of arrays) {
    out.set(a, offset)
    offset += a.length
  }
  return out
}

async function hmacSha256(keyBytes: Uint8Array, msg: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, msg)
  return new Uint8Array(sig)
}

async function buildVapidJwt(
  audience: string,
  subject: string,
  publicKeyB64u: string,
  privateKeyB64u: string
): Promise<string> {
  const pubBytes = b64uDecode(publicKeyB64u)
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID public key format')
  }
  const x = b64uEncode(pubBytes.slice(1, 33))
  const y = b64uEncode(pubBytes.slice(33, 65))

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d: privateKeyB64u, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )

  const header = b64uEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60
  const claims = b64uEncode(enc.encode(JSON.stringify({ aud: audience, exp, sub: subject })))
  const unsigned = `${header}.${claims}`

  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    enc.encode(unsigned)
  )
  const sig = b64uEncode(new Uint8Array(sigBuf))
  return `${unsigned}.${sig}`
}

async function encryptAes128GcmPayload(
  plaintext: Uint8Array,
  uaPublicB64u: string,
  authSecretB64u: string
): Promise<Uint8Array> {
  const uaPublicBytes = b64uDecode(uaPublicB64u)
  const authSecret = b64uDecode(authSecretB64u)

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )

  const localKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair

  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', localKeyPair.publicKey)
  )
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      localKeyPair.privateKey,
      256
    )
  )

  // RFC 8291 Section 3.3 key schedule
  const prkKey = await hmacSha256(authSecret, ecdhSecret)
  const keyInfo = concatBytes(
    enc.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes,
    new Uint8Array([0x01])
  )
  const ikm = await hmacSha256(prkKey, keyInfo)

  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)

  const prk = await hmacSha256(salt, ikm)
  const cekFull = await hmacSha256(
    prk,
    concatBytes(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01]))
  )
  const cek = cekFull.slice(0, 16)

  const nonceFull = await hmacSha256(
    prk,
    concatBytes(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01]))
  )
  const nonce = nonceFull.slice(0, 12)

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt'])
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([0x02]))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, paddedPlaintext)
  )

  // RFC 8188 aes128gcm header: salt(16) || rs(4) || idlen(1) || keyid(65)
  const rsBytes = new Uint8Array(4)
  new DataView(rsBytes.buffer).setUint32(0, 4096, false)
  const header = concatBytes(salt, rsBytes, new Uint8Array([asPublicBytes.length]), asPublicBytes)
  return concatBytes(header, ciphertext)
}

export async function sendWebPush(
  sub: StoredSub,
  payload: PushPayload,
  vapidPublicKey: string,
  vapidPrivateKey: string
): Promise<{ ok: boolean; status: number; gone?: boolean }> {
  const endpointUrl = new URL(sub.endpoint)
  const jwt = await buildVapidJwt(
    endpointUrl.origin,
    'mailto:events@independencesentinel.com',
    vapidPublicKey,
    vapidPrivateKey
  )
  const bodyBytes = await encryptAes128GcmPayload(
    enc.encode(JSON.stringify(payload)),
    sub.p256dh,
    sub.auth
  )

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${vapidPublicKey}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    body: bodyBytes,
  })

  if (res.status === 404 || res.status === 410) {
    return { ok: false, status: res.status, gone: true }
  }
  return { ok: res.ok, status: res.status }
}

function getChicagoTimeParts(now = new Date()): { hour: number; minute: number; label: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
  const hour = hourRaw === 24 ? 0 : hourRaw
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
  return {
    hour,
    minute,
    label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} America/Chicago`,
  }
}

export function checkPushQuietHours(
  role: 'reader' | 'editor',
  now = new Date()
): { blocked: boolean; reason?: string; localTime: string } {
  const { hour, minute, label } = getChicagoTimeParts(now)
  // Hard global rule: NEVER send any push notification before 8:00 AM Central
  if (hour < 8) {
    return {
      blocked: true,
      reason: 'Quiet hours active: push notifications are never sent before 8:00 AM Central.',
      localTime: label,
    }
  }
  // Reader quiet hours: never send reader pushes after 8:30 PM Central
  if (role === 'reader' && (hour > 20 || (hour === 20 && minute >= 30))) {
    return {
      blocked: true,
      reason: 'Reader quiet hours active: reader pushes are only sent between 8:00 AM and 8:30 PM Central.',
      localTime: label,
    }
  }
  return { blocked: false, localTime: label }
}

export async function sendPushToRole(
  env: PushEnv,
  role: 'reader' | 'editor',
  payload: PushPayload
): Promise<{
  attempted: number
  sent: number
  removed: number
  suppressedByQuietHours?: boolean
  quietHoursReason?: string
  localTime?: string
}> {
  if (!env.DB || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return { attempted: 0, sent: 0, removed: 0 }
  }

  const quiet = checkPushQuietHours(role)
  if (quiet.blocked) {
    console.log(`Push suppressed (${role}) at ${quiet.localTime}: ${quiet.reason}`)
    return {
      attempted: 0,
      sent: 0,
      removed: 0,
      suppressedByQuietHours: true,
      quietHoursReason: quiet.reason,
      localTime: quiet.localTime,
    }
  }

  const rows = await env.DB.prepare(
    `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE role = ?`
  )
    .bind(role)
    .all<StoredSub>()

  const subs = rows.results || []
  let sent = 0
  let removed = 0

  for (const sub of subs) {
    try {
      const r = await sendWebPush(sub, payload, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY)
      if (r.ok) {
        sent++
      } else if (r.gone) {
        await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).bind(sub.id).run()
        removed++
      }
    } catch (err) {
      console.error('Web Push delivery error:', err)
    }
  }

  return { attempted: subs.length, sent, removed, localTime: quiet.localTime }
}
