/**
 * Cloudflare Pages Function: GET & POST /api/push
 *
 * - GET: returns the VAPID public key so browsers can create PushSubscriptions
 * - POST { action: 'subscribe', role: 'reader' | 'editor', subscription }: saves PushSubscription in D1
 *   ('editor' role requires an authenticated 30-day editor session cookie or Bearer key)
 * - POST { action: 'unsubscribe', endpoint }: removes PushSubscription from D1
 */
import { isAdminRequestAuthorized } from '../lib/admin-auth.js'

const DEFAULT_VAPID_PUBLIC_KEY =
  'BCY7WVJn03t8G6M_JepeX4CLX6nZ1qMThBODDXSEtpx4TO9NH-XN3Srj2xHBNkd845G0SPzjCKAj9eaJJjffUWE'

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

export async function onRequestGet({ env }) {
  const publicKey = String(env.VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC_KEY).trim()
  return json({ ok: true, publicKey })
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) {
    return json({ error: 'Database unavailable.' }, 503)
  }

  let body
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400)
  }

  const action = String(body.action || 'subscribe')

  if (action === 'unsubscribe') {
    const endpoint = String(body.endpoint || '').trim()
    if (!endpoint) return json({ error: 'Missing endpoint.' }, 400)
    await env.DB.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).bind(endpoint).run()
    return json({ ok: true, unsubscribed: true })
  }

  if (action === 'subscribe') {
    const sub = body.subscription || {}
    const endpoint = String(sub.endpoint || '').trim()
    const p256dh = String(sub.keys && sub.keys.p256dh ? sub.keys.p256dh : '').trim()
    const auth = String(sub.keys && sub.keys.auth ? sub.keys.auth : '').trim()

    if (!endpoint.startsWith('https://') || endpoint.length > 1000 || !p256dh || !auth) {
      return json({ error: 'Invalid push subscription payload.' }, 400)
    }

    let role = body.role === 'editor' ? 'editor' : 'reader'
    if (role === 'editor') {
      const authed = await isAdminRequestAuthorized(request, env)
      if (!authed) {
        return json({ error: 'Editor authentication required for editor push alerts.' }, 401)
      }
    }

    const ua = String(request.headers.get('User-Agent') || '').slice(0, 220)
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, role, user_agent)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         role = excluded.role,
         user_agent = excluded.user_agent,
         updated_at = datetime('now')`
    )
      .bind(endpoint, p256dh, auth, role, ua)
      .run()

    return json({ ok: true, subscribed: true, role })
  }

  return json({ error: 'Unknown push action.' }, 400)
}
