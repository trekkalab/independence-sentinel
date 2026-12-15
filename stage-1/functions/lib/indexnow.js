/**
 * IndexNow Instant Indexing Helper (Trekka Summit Steps 69 & 101)
 *
 * Notifies Bing, DuckDuckGo, Yandex, Seznam, Naver — and indirectly ChatGPT Search —
 * immediately when events are approved, updated, or published on independencesentinel.com.
 *
 * Note: The IndexNow key is public by protocol design and verified via
 * https://independencesentinel.com/<INDEXNOW_KEY>.txt
 */

export const INDEXNOW_HOST = 'independencesentinel.com'
export const INDEXNOW_ORIGIN = `https://${INDEXNOW_HOST}`
export const INDEXNOW_KEY = '25ff4b3211dae2de5539ada0b15b5bee'
export const INDEXNOW_KEY_LOCATION = `${INDEXNOW_ORIGIN}/${INDEXNOW_KEY}.txt`
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'

function normalizeIndexNowUrl(input) {
  if (!input) return null
  const raw = String(input).trim()
  if (!raw) return null
  try {
    const u = raw.startsWith('http://') || raw.startsWith('https://')
      ? new URL(raw)
      : new URL(raw.startsWith('/') ? raw : `/${raw}`, INDEXNOW_ORIGIN)
    if (u.hostname !== INDEXNOW_HOST) return null
    return u.toString()
  } catch {
    return null
  }
}

/**
 * Submit one or more URLs to IndexNow (non-throwing, 4s timeout).
 * @param {string[]} urls Relative paths or full https://independencesentinel.com/... URLs
 * @returns {Promise<{ok: boolean, status: number, submitted: number, error?: string}>}
 */
export async function submitIndexNow(urls) {
  const unique = []
  const seen = new Set()
  for (const raw of Array.isArray(urls) ? urls : [urls]) {
    const normalized = normalizeIndexNowUrl(raw)
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized)
      unique.push(normalized)
    }
    if (unique.length >= 10000) break
  }

  if (unique.length === 0) {
    return { ok: true, status: 204, submitted: 0 }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4500)
  try {
    const res = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: INDEXNOW_HOST,
        key: INDEXNOW_KEY,
        keyLocation: INDEXNOW_KEY_LOCATION,
        urlList: unique,
      }),
      signal: controller.signal,
    })
    return {
      ok: res.status === 200 || res.status === 202,
      status: res.status,
      submitted: unique.length,
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      submitted: unique.length,
      error: String(err?.message || 'IndexNow request failed'),
    }
  } finally {
    clearTimeout(timer)
  }
}
