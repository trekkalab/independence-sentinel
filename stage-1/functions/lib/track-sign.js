/**
 * The Independence Sentinel | First-Party Tracking Link Signer & Verifier
 *
 * Uses Web Crypto HMAC-SHA256 to sign /api/r redirect URLs so newsletter
 * click tracking can never be abused as an open redirect.
 */

const SITE_ORIGIN = 'https://independencesentinel.com'

function toBase64Url(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmacHex(secret, message) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return toBase64Url(new Uint8Array(sig)).slice(0, 24)
}

export function buildSignaturePayload({ u, t, s, c, city, i, a21 }) {
  return [u || '', t || '', s || '', c || '', city || '', i || '', a21 ? '1' : '0'].join('|')
}

export async function signTrackedRedirectUrl(params, secret) {
  const targetUrl = String(params.u || '').trim()
  if (!/^https?:\/\//i.test(targetUrl)) return targetUrl
  if (!secret) return targetUrl

  const payload = buildSignaturePayload(params)
  const sig = await hmacHex(secret, payload)

  const qs = new URLSearchParams()
  qs.set('u', targetUrl)
  if (params.t) qs.set('t', params.t)
  if (params.s) qs.set('s', params.s)
  if (params.c) qs.set('c', params.c)
  if (params.city) qs.set('city', params.city)
  if (params.i) qs.set('i', params.i)
  if (params.a21) qs.set('a21', '1')
  qs.set('sig', sig)
  // Leave {{UNSUBSCRIBE_TOKEN}} unencoded so Worker string-replaces per recipient
  return `${SITE_ORIGIN}/api/r?${qs.toString()}&k={{UNSUBSCRIBE_TOKEN}}`
}

export async function verifyTrackedRedirectSig(params, providedSig, secret) {
  if (!providedSig || !secret) return false
  const expected = await hmacHex(secret, buildSignaturePayload(params))
  if (expected.length !== providedSig.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ providedSig.charCodeAt(i)
  }
  return diff === 0
}
