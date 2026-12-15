#!/usr/bin/env node
/**
 * Post-Deploy IndexNow Submission Script (Trekka Summit Step 69)
 *
 * Fetches https://independencesentinel.com/sitemap.xml and submits all live
 * canonical URLs to https://api.indexnow.org/indexnow so Bing, DuckDuckGo,
 * ChatGPT Search, Yandex, Seznam, and Naver index updates immediately.
 *
 * Usage: node scripts/ping-indexnow.mjs
 */

const HOST = 'independencesentinel.com'
const ORIGIN = `https://${HOST}`
const KEY = '25ff4b3211dae2de5539ada0b15b5bee'
const KEY_LOCATION = `${ORIGIN}/${KEY}.txt`
const SITEMAP_URL = `${ORIGIN}/sitemap.xml`

async function main() {
  const smRes = await fetch(SITEMAP_URL, {
    headers: { 'User-Agent': 'IndependenceSentinel-Deploy/1.0' },
  })
  if (!smRes.ok) {
    throw new Error(`Failed to fetch sitemap (${smRes.status})`)
  }
  const xml = await smRes.text()
  const urls = Array.from(xml.matchAll(/<loc>(https:\/\/independencesentinel\.com[^<]*)<\/loc>/g))
    .map((m) => m[1].trim())
    .filter((u, idx, arr) => u && arr.indexOf(u) === idx)

  if (urls.length === 0) {
    throw new Error('No URLs found in sitemap.xml')
  }

  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: HOST,
      key: KEY,
      keyLocation: KEY_LOCATION,
      urlList: urls,
    }),
  })
  const text = await res.text().catch(() => '')
  console.log(
    JSON.stringify({
      ok: res.status === 200 || res.status === 202,
      status: res.status,
      submitted: urls.length,
      body: text.slice(0, 200),
    })
  )
  if (res.status !== 200 && res.status !== 202) {
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error('IndexNow ping failed:', err.message || err)
  process.exitCode = 1
})
