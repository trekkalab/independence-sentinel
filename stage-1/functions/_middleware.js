/**
 * Cloudflare Pages Functions Middleware (Trekka Summit Steps 38, 66, 125)
 * - Redirects www.independencesentinel.com -> https://independencesentinel.com (301)
 * - Enforces all 6 security headers (with Turnstile CSP allowlist) on both static & Function responses
 * - Applies X-Robots-Tag: noindex ONLY to /api/* and *.pages.dev (never public canonical pages)
 */
export async function onRequest(context) {
  const url = new URL(context.request.url)

  // Step 38 & Step 125: Canonical host redirect (www -> apex)
  if (url.hostname === 'www.independencesentinel.com') {
    url.hostname = 'independencesentinel.com'
    return Response.redirect(url.toString(), 301)
  }

  const response = await context.next()
  const headers = new Headers(response.headers)

  headers.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://www.clarity.ms https://scripts.clarity.ms; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' https://challenges.cloudflare.com https://*.clarity.ms https://c.bing.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests"
  )
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')

  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/admin') ||
    url.pathname.startsWith('/editor') ||
    url.pathname.startsWith('/unsubscribe') ||
    url.hostname.endsWith('.pages.dev')
  ) {
    headers.set('X-Robots-Tag', 'noindex, nofollow')
  } else {
    headers.delete('X-Robots-Tag')
  }

  let finalResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })

  // Render today's live Independence, MO (America/Chicago) date into the masthead on the edge
  // (zero JS flash, CLS = 0, always fresh in served HTML for crawlers & readers)
  const contentType = (headers.get('Content-Type') || '').toLowerCase()
  if (
    (url.pathname === '/' || url.pathname === '/index.html') &&
    contentType.includes('text/html') &&
    typeof HTMLRewriter !== 'undefined'
  ) {
    const now = new Date()
    const displayDate = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(now)
    const isoParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)

    headers.set('Cache-Control', 'public, max-age=300')
    finalResponse = new HTMLRewriter()
      .on('#masthead-date', {
        element(el) {
          el.setAttribute('datetime', isoParts)
          el.setInnerContent(displayDate)
        },
      })
      .transform(
        new Response(finalResponse.body, {
          status: finalResponse.status,
          statusText: finalResponse.statusText,
          headers,
        })
      )
  }

  return finalResponse
}
