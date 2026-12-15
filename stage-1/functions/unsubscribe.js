/**
 * Cloudflare Pages Function: GET & POST /unsubscribe?token=...
 *
 * RFC 8058 one-click unsubscribe handler backed by D1 (env.DB).
 * Works directly on https://independencesentinel.com/unsubscribe?token=...
 */

import { escapeHtml as esc } from './lib/sanitize.js'

async function processUnsubscribe(request, env) {
  const url = new URL(request.url)
  const token = (url.searchParams.get('token') || '').trim().slice(0, 120)

  if (!token) {
    if (request.method === 'POST') {
      return new Response(JSON.stringify({ error: 'Missing unsubscribe token' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
    }
    return htmlPage(
      'Invalid unsubscribe link',
      'This unsubscribe link is missing a token. You can also manage or stop emails anytime at our preference center.',
      400
    )
  }

  let updated = 0
  if (env.DB) {
    try {
      const result = await env.DB.prepare(
        `UPDATE subscribers
            SET status = 'unsubscribed',
                unsubscribed_at = datetime('now'),
                updated_at = datetime('now')
          WHERE unsubscribe_token = ?`
      )
        .bind(token)
        .run()
      updated = result?.meta?.changes || 0
    } catch (err) {
      console.error('Unsubscribe D1 error:', err)
    }
  }

  // RFC 8058 one-click POST from Gmail / Apple Mail expects a simple 200 OK
  if (request.method === 'POST') {
    return new Response(JSON.stringify({ ok: true, updated }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  }

  return htmlPage(
    'You are unsubscribed',
    'You have been removed from The Independence Sentinel Thursday edition. No hard feelings — you can re-subscribe anytime if you change your mind.',
    200
  )
}

export async function onRequestGet({ request, env }) {
  return processUnsubscribe(request, env)
}

export async function onRequestPost({ request, env }) {
  return processUnsubscribe(request, env)
}

function htmlPage(title, message, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>${esc(title)} — The Independence Sentinel</title>
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
</head>
<body style="margin:0;padding:48px 16px;background:#e9dfcd;color:#181512;font-family:Georgia,serif;">
  <main style="max-width:560px;margin:0 auto;background:#faf6ee;border:1px solid #d6cab5;border-top:3px solid #181512;padding:34px 28px;text-align:center;">
    <div style="font-family:-apple-system,sans-serif;font-size:12px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;color:#5f4718;">The Independence Sentinel</div>
    <h1 style="margin:10px 0 12px;font-size:26px;">${esc(title)}</h1>
    <p style="margin:0 0 22px;font-size:16px;line-height:1.65;color:#2a241d;">${esc(message)}</p>
    <p style="margin:0;font-family:-apple-system,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;">
      <a href="/preferences" style="color:#5f4718;">Event Preferences</a> &middot; <a href="/" style="color:#5f4718;">Home</a>
    </p>
  </main>
</body>
</html>`
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  })
}
