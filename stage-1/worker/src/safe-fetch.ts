/**
 * The Independence Sentinel | Worker Security Helpers
 *
 * - Constant-time SHA-256 secret comparison (no length-leak or string === timing oracle)
 * - Strict IPv4 + IPv6 SSRF host validator
 * - Per-hop `redirect: 'manual'` safe fetcher (prevents 302 redirect into internal/metadata IPs)
 */

export async function constantTimeSecretEqual(provided: string, expected: string): Promise<boolean> {
  const aStr = String(provided || '').trim()
  const bStr = String(expected || '').trim()
  if (!aStr || !bStr) return false

  const enc = new TextEncoder()
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(aStr)),
    crypto.subtle.digest('SHA-256', enc.encode(bStr)),
  ])
  const va = new Uint8Array(ha)
  const vb = new Uint8Array(hb)
  let diff = 0
  for (let i = 0; i < va.length; i++) {
    diff |= va[i] ^ vb[i]
  }
  return diff === 0
}

export function isPublicHttpUrlStrict(raw: string): boolean {
  try {
    const u = new URL(String(raw || '').trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    if (u.username || u.password) return false

    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (!host) return false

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

    if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
      return false
    }

    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      const octets = host.split('.').map(Number)
      if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
      const [a, b] = octets
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127) ||
        a >= 224
      ) {
        return false
      }
      return true
    }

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

    return host.includes('.')
  } catch {
    return false
  }
}

export async function safeFetchPublicUrl(
  rawUrl: string,
  init: RequestInit = {},
  opts: { maxHops?: number; timeoutMs?: number } = {}
): Promise<Response> {
  const maxHops = opts.maxHops ?? 3
  const timeoutMs = opts.timeoutMs ?? 7000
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
