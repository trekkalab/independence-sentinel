/**
 * Cloudflare Pages Functions Middleware (Trekka Summit Steps 38, 66, 125)
 * - Redirects www.independencesentinel.com -> https://independencesentinel.com (301)
 * - Enforces all 6 security headers (with Turnstile CSP allowlist) on both static & Function responses
 * - Applies X-Robots-Tag: noindex ONLY to /api/* and *.pages.dev (never public canonical pages)
 */
import { getSiteSettings, isSettingEnabled } from './lib/site-settings.js'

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
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://www.clarity.ms https://scripts.clarity.ms https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' https://challenges.cloudflare.com https://*.clarity.ms https://c.bing.com https://cloudflareinsights.com; frame-src 'self' https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests"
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
  } else if (url.pathname !== '/groups' && url.pathname !== '/directory' && url.pathname !== '/advertise') {
    headers.delete('X-Robots-Tag')
  }

  let finalResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })

  const contentType = (headers.get('Content-Type') || '').toLowerCase()
  const isHtml = contentType.includes('text/html') && typeof HTMLRewriter !== 'undefined'
  const isHome = url.pathname === '/' || url.pathname === '/index.html'
  const isEditorPage = url.pathname.startsWith('/editor') || url.pathname.startsWith('/admin')

  if (isHtml && !isEditorPage) {
    const settings = await getSiteSettings(context.env)
    const showGroups = isSettingEnabled(settings, 'publish_groups_directory')
    const showDirectory = isSettingEnabled(settings, 'publish_business_directory')
    const showAdvertise = isSettingEnabled(settings, 'publish_advertise')

    const extraNavLinks = [
      showGroups
        ? `<a href="/groups"${url.pathname === '/groups' ? ' aria-current="page"' : ''}>Groups</a>`
        : '',
      showDirectory
        ? `<a href="/directory"${url.pathname === '/directory' ? ' aria-current="page"' : ''}>Directory</a>`
        : '',
      showAdvertise
        ? `<a href="/advertise"${url.pathname === '/advertise' ? ' aria-current="page"' : ''}>Sponsor</a>`
        : '',
    ]
      .filter(Boolean)
      .join('')

    let rewriter = new HTMLRewriter()
    let needsTransform = false

    if (extraNavLinks) {
      needsTransform = true
      rewriter = rewriter.on('.site-nav-links a[href="/events"]', {
        element(el) {
          el.after(extraNavLinks, { html: true })
        },
      })
    }

    // Render today's live Independence, MO (America/Chicago) date and D1-backed Volume / Issue No.
    // into the masthead on the edge (zero JS flash, CLS = 0, always fresh in served HTML)
    if (isHome) {
      needsTransform = true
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
      const volLabel = await resolveMastheadVolume(context.env)

      headers.set('Cache-Control', 'public, max-age=300')
      rewriter = rewriter
        .on('#masthead-date', {
          element(el) {
            el.setAttribute('datetime', isoParts)
            el.setInnerContent(displayDate)
          },
        })
        .on('#masthead-vol', {
          element(el) {
            el.setInnerContent(volLabel)
          },
        })
    }

    if (needsTransform) {
      finalResponse = rewriter.transform(
        new Response(finalResponse.body, {
          status: finalResponse.status,
          statusText: finalResponse.statusText,
          headers,
        })
      )
    }
  }

  return finalResponse
}

async function resolveMastheadVolume(env) {
  let totalIssues = 1
  try {
    if (env && env.DB) {
      const row = await env.DB.prepare(
        `SELECT COUNT(*) AS sent_count, MAX(issue_slug) AS latest_slug
           FROM issue_sends
          WHERE recipient_count > 0`
      ).first()
      const sentCount = Number(row && row.sent_count) || 0
      const slugMatch = String((row && row.latest_slug) || '').match(/(\d+)\s*$/)
      const slugNum = slugMatch ? parseInt(slugMatch[1], 10) : 0
      totalIssues = Math.max(1, sentCount, slugNum)
    }
  } catch (err) {
    console.error('Masthead volume D1 lookup error:', err)
  }

  const volumeNum = Math.floor((totalIssues - 1) / 52) + 1
  const issueInVolume = ((totalIssues - 1) % 52) + 1
  return `VOL. ${toRoman(volumeNum)}. \u00b7 NO. ${issueInVolume}.`
}

function toRoman(num) {
  const table = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ]
  let n = Math.max(1, Math.floor(num))
  let out = ''
  for (const [val, sym] of table) {
    while (n >= val) {
      out += sym
      n -= val
    }
  }
  return out
}
