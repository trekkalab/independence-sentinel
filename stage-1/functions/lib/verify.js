/**
 * Shared 6-digit Email (Postmark) + SMS (Twilio) verification code helpers
 * and HMAC-signed verification tokens for /submit.
 */

export function normalizeUsPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '')
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  return null
}

export function isTwilioConfigured(env) {
  return Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER)
}

export function generateSixDigitCode() {
  const arr = new Uint32Array(1)
  crypto.getRandomValues(arr)
  return String(arr[0] % 1000000).padStart(6, '0')
}

export async function hashCode(challengeId, code) {
  const data = new TextEncoder().encode(`${challengeId}:${String(code).trim()}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function getSigningSecret(env) {
  return String(
    env.VERIFY_SIGNING_SECRET || env.ADMIN_API_KEY || env.POSTMARK_SERVER_TOKEN || ''
  )
}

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

export async function signVerificationToken(payload, env) {
  const secret = getSigningSecret(env)
  if (!secret) throw new Error('Missing signing secret')
  const bodyBytes = new TextEncoder().encode(JSON.stringify(payload))
  const bodyPart = toBase64Url(bodyBytes)

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(bodyPart))
  return `${bodyPart}.${toBase64Url(new Uint8Array(sig))}`
}

export async function verifyVerificationToken(token, env) {
  const secret = getSigningSecret(env)
  if (!secret || !token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null

  const [bodyPart, sigPart] = parts
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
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
    if (!ok) return null
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(bodyPart)))
    if (!payload.exp || Date.now() > payload.exp) return null
    return payload
  } catch {
    return null
  }
}

export async function sendTwilioSms(toE164, bodyText, env) {
  const sid = env.TWILIO_ACCOUNT_SID
  const auth = env.TWILIO_AUTH_TOKEN
  const from = env.TWILIO_FROM_NUMBER
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`
  const form = new URLSearchParams()
  form.set('To', toE164)
  form.set('From', from)
  form.set('Body', bodyText)

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${sid}:${auth}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form,
  })
  if (!res.ok) {
    const detail = await res.text()
    throw new Error(`Twilio SMS failed (${res.status}): ${detail}`)
  }
  return res.json()
}
