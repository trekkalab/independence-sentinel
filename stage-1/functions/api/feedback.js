/**
 * Cloudflare Pages Function: GET & POST /api/feedback
 *
 * 1-Click Thursday Newsletter Reader Poll ("Spot On" / "Good" / "Too Quiet").
 * - Deduplicates votes per (issue_slug, voter_hash)
 * - Captures subscriber's chosen cities & categories (when token matches D1 subscribers)
 *   so our editorial intelligence loop learns what readers in each city rate highest!
 * - Allows an optional short comment on the thank-you page (zero login required).
 */

import { sanitizeText } from '../lib/sanitize.js'
import {
  getClientIpHash,
  checkRateLimit,
  isSameOriginRequest,
  hmacSignShort,
  hmacVerifyShort,
} from '../lib/security.js'

const VALID_RATINGS = new Set(['spot_on', 'good', 'too_quiet'])
const RATING_LABELS = {
  spot_on: 'Spot On',
  good: 'Good',
  too_quiet: 'Too Quiet',
}

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input)))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function renderFeedbackPage({ issueSlug, rating, voterHash, voterSig, commentSaved, errorMsg }) {
  const label = RATING_LABELS[rating] || 'Recorded'
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Thanks for Your Feedback — The Independence Sentinel</title>
  <meta name="robots" content="noindex, nofollow" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="/tokens.css?v=20261215h" />
  <link rel="stylesheet" href="/site.css?v=20261215h" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin:0; background:var(--sentinel-paper-canvas); color:var(--sentinel-ink-primary); font-family:var(--sentinel-font-serif); line-height:1.65; }
    .shell { width:100%; max-width:640px; margin:0 auto; padding:28px 14px 60px; }
    .sheet { background:var(--sentinel-paper-email); border:1px solid var(--sentinel-rule-soft); border-top:3px solid var(--sentinel-ink-black); padding:30px 24px; }
    .kicker { font-family:var(--sentinel-font-sans); font-size:11.5px; font-weight:800; letter-spacing:0.2em; text-transform:uppercase; color:var(--sentinel-brass-deep); }
    h1 { margin:8px 0 10px; font-size:clamp(1.5rem,3.6vw,2.1rem); font-weight:800; color:var(--sentinel-ink-black); line-height:1.15; }
    .badge { display:inline-block; background:#e7f3eb; color:#1f5c35; border:1px solid #b9dec5; padding:4px 10px; font-family:var(--sentinel-font-sans); font-size:12px; font-weight:800; letter-spacing:0.1em; text-transform:uppercase; margin-bottom:12px; }
    textarea { width:100%; padding:12px; border:1.5px solid var(--sentinel-rule-medium); background:#fff; font-family:var(--sentinel-font-sans); font-size:14px; color:var(--sentinel-ink-primary); margin-top:8px; }
    .btn { display:inline-block; background:var(--sentinel-ink-black); color:var(--sentinel-paper-warm); border:none; padding:11px 18px; font-family:var(--sentinel-font-sans); font-size:12px; font-weight:700; letter-spacing:0.14em; text-transform:uppercase; text-decoration:none; cursor:pointer; margin-top:10px; }
    .btn.secondary { background:var(--sentinel-paper-warm); color:var(--sentinel-ink-black); border:1px solid var(--sentinel-rule-medium); }
    .actions { display:flex; flex-wrap:wrap; gap:10px; margin-top:18px; }
    .ok-msg { padding:10px 14px; background:#e7f3eb; border:1px solid #2e6f40; color:#184a28; font-family:var(--sentinel-font-sans); font-size:13.5px; font-weight:700; margin:12px 0; }
    .err-msg { padding:10px 14px; background:#fdf2f2; border:1px solid #b91c1c; color:#7f1d1d; font-family:var(--sentinel-font-sans); font-size:13.5px; font-weight:700; margin:12px 0; }
  </style>
</head>
<body>
  <nav class="site-nav" aria-label="Site navigation">
    <div class="site-nav-inner">
      <a class="site-nav-brand" href="/"><img class="site-nav-logo" src="/favicon.svg" alt="" width="28" height="28" decoding="async" /><span>The Independence Sentinel</span></a>
      <div class="site-nav-links">
        <a href="/events">Events</a>
        <a href="/issues">Past Editions</a>
        <a href="/preferences">Preferences</a>
      </div>
    </div>
  </nav>
  <div class="shell">
    <main class="sheet">
      <div class="kicker">Reader Poll Recorded</div>
      <h1>Thank you &mdash; your vote is in.</h1>
      <div class="badge">Rating: ${esc(label)}</div>
      <p style="margin:0 0 14px;color:var(--sentinel-ink-body);">
        Your feedback directly trains how we pick and prioritize local events across Independence and Eastern Jackson County for future Thursday editions.
      </p>
      ${errorMsg ? `<div class="err-msg">${esc(errorMsg)}</div>` : ''}
      ${
        commentSaved
          ? `<div class="ok-msg">Note saved! Thank you for helping make The Independence Sentinel better.</div>`
          : `<form method="POST" action="/api/feedback" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--sentinel-rule-hairline);">
              <input type="hidden" name="issue" value="${esc(issueSlug)}" />
              <input type="hidden" name="rating" value="${esc(rating)}" />
              <input type="hidden" name="voterHash" value="${esc(voterHash)}" />
              <input type="hidden" name="voterSig" value="${esc(voterSig || '')}" />
              <label for="fb-comment" style="display:block;font-family:var(--sentinel-font-sans);font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:var(--sentinel-ink-muted);">
                Optional: Want more of a certain event type or city?
              </label>
              <textarea id="fb-comment" name="comment" rows="3" maxlength="320" placeholder="e.g. More live music on the Square, or more kid-friendly Saturday mornings in Blue Springs..."></textarea>
              <button type="submit" class="btn">Send Quick Note</button>
            </form>`
      }
      <div class="actions">
        <a class="btn secondary" href="/events">Browse Full Calendar &rarr;</a>
        <a class="btn secondary" href="/preferences">Update City &amp; Category Preferences</a>
      </div>
    </main>
  </div>
</body>
</html>`
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url)
  const issueSlug = sanitizeText(url.searchParams.get('issue') || 'issue-001', 60)
  const rating = String(url.searchParams.get('rating') || '').trim().toLowerCase()
  const rawToken = sanitizeText(url.searchParams.get('token') || '', 120)

  if (!VALID_RATINGS.has(rating)) {
    return new Response(
      renderFeedbackPage({
        issueSlug,
        rating: 'good',
        voterHash: '',
        voterSig: '',
        commentSaved: false,
        errorMsg: 'Please choose Spot On, Good, or Too Quiet from Thursday’s email.',
      }),
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
    )
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'anon'
  const ua = request.headers.get('User-Agent') || ''
  const identityKey = rawToken && rawToken !== 'test-preview-token' ? `tok:${rawToken}` : `ip:${ip}:${ua.slice(0, 60)}`
  const voterHash = (await sha256Hex(identityKey)).slice(0, 32)
  const hmacSecret = String(env.ADMIN_API_KEY || 'sentinel-feedback-dev')
  const voterSig = await hmacSignShort(hmacSecret, `${issueSlug}|${voterHash}`)

  let citiesJson = null
  let categoriesJson = null

  if (env.DB) {
    try {
      if (rawToken && rawToken !== 'test-preview-token') {
        const sub = await env.DB.prepare(
          `SELECT preferences_json, cities_json FROM subscribers WHERE unsubscribe_token = ? LIMIT 1`
        )
          .bind(rawToken)
          .first()
          .catch(() => null)
        if (sub) {
          citiesJson = sub.cities_json || null
          categoriesJson = sub.preferences_json || null
        }
      }

      await env.DB.prepare(
        `INSERT INTO issue_feedback (id, issue_slug, voter_hash, rating, cities_json, categories_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(issue_slug, voter_hash) DO UPDATE SET
           rating = excluded.rating,
           cities_json = COALESCE(excluded.cities_json, issue_feedback.cities_json),
           categories_json = COALESCE(excluded.categories_json, issue_feedback.categories_json),
           updated_at = datetime('now')`
      )
        .bind(crypto.randomUUID(), issueSlug, voterHash, rating, citiesJson, categoriesJson)
        .run()
    } catch (err) {
      console.error('GET /api/feedback D1 error:', err)
    }
  }

  return new Response(
    renderFeedbackPage({ issueSlug, rating, voterHash, voterSig, commentSaved: false }),
    {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store',
      },
    }
  )
}

export async function onRequestPost({ request, env }) {
  if (!isSameOriginRequest(request)) {
    return new Response('Cross-origin feedback submission blocked.', { status: 403 })
  }

  const ipHash = await getClientIpHash(request)
  const rl = await checkRateLimit(env, 'feedback_post', ipHash, { maxHits: 30, windowSeconds: 900 })
  if (!rl.allowed) {
    return new Response('Too many feedback notes submitted. Please try again later.', { status: 429 })
  }

  let issueSlug = 'issue-001'
  let rating = 'good'
  let voterHash = ''
  let voterSig = ''
  let comment = ''

  try {
    const fd = await request.formData()
    issueSlug = sanitizeText(fd.get('issue') || 'issue-001', 60)
    const rawRating = String(fd.get('rating') || 'good').toLowerCase()
    rating = VALID_RATINGS.has(rawRating) ? rawRating : 'good'
    voterHash = sanitizeText(fd.get('voterHash') || '', 64)
    voterSig = sanitizeText(fd.get('voterSig') || '', 64)
    comment = sanitizeText(fd.get('comment') || '', 320)
  } catch {
    return new Response('Invalid form submission.', { status: 400 })
  }

  const hmacSecret = String(env.ADMIN_API_KEY || 'sentinel-feedback-dev')
  const sigValid = voterHash && voterSig && (await hmacVerifyShort(hmacSecret, `${issueSlug}|${voterHash}`, voterSig))
  if (!sigValid) {
    return new Response(
      renderFeedbackPage({
        issueSlug,
        rating,
        voterHash: '',
        voterSig: '',
        commentSaved: false,
        errorMsg: 'Your feedback session expired or could not be verified. Please click your rating link from Thursday’s email again.',
      }),
      { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
    )
  }

  if (env.DB && voterHash && comment) {
    try {
      await env.DB.prepare(
        `UPDATE issue_feedback
            SET comment = ?, updated_at = datetime('now')
          WHERE issue_slug = ? AND voter_hash = ?`
      )
        .bind(comment, issueSlug, voterHash)
        .run()
    } catch (err) {
      console.error('POST /api/feedback D1 error:', err)
    }
  }

  return new Response(
    renderFeedbackPage({ issueSlug, rating, voterHash, voterSig, commentSaved: true }),
    {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store',
      },
    }
  )
}
