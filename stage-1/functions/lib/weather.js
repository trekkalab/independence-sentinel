/**
 * Independence, Missouri Weekend Weather Forecast Helper
 *
 * Uses the free, official National Weather Service API (api.weather.gov)
 * for Independence, MO (39.0911, -94.4155) — zero API keys, zero tracking.
 * Returns a crisp 1-line newspaper forecast strip (e.g. "Fri 44° Sunny · Sat 48° Partly Sunny · Sun 41° Cloudy").
 */

const NWS_POINTS_URL = 'https://api.weather.gov/points/39.0911,-94.4155'
const NWS_HEADERS = {
  'User-Agent': '(The Independence Sentinel, https://independencesentinel.com, events@independencesentinel.com)',
  Accept: 'application/geo+json',
}

function shortenForecast(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  // Take first clause before "then" for concise broadsheet line
  const first = s.split(/\bthen\b/i)[0].trim().replace(/[.,;]+$/, '')
  return first.length > 26 ? first.slice(0, 25).trim() + '…' : first
}

function shortDayName(name) {
  const lower = String(name || '').toLowerCase()
  if (lower.startsWith('friday')) return 'Fri'
  if (lower.startsWith('saturday')) return 'Sat'
  if (lower.startsWith('sunday')) return 'Sun'
  if (lower.startsWith('thursday')) return 'Thu'
  return String(name || '').slice(0, 3)
}

export async function fetchIndependenceWeekendWeather() {
  try {
    const ptRes = await fetch(NWS_POINTS_URL, {
      headers: NWS_HEADERS,
      signal: AbortSignal.timeout(3000),
    })
    if (!ptRes.ok) return ''
    const ptData = await ptRes.json()
    const forecastUrl = ptData && ptData.properties && ptData.properties.forecast
    if (!forecastUrl) return ''

    const fcRes = await fetch(forecastUrl, {
      headers: NWS_HEADERS,
      signal: AbortSignal.timeout(3000),
    })
    if (!fcRes.ok) return ''
    const fcData = await fcRes.json()
    const periods = (fcData && fcData.properties && fcData.properties.periods) || []
    if (!Array.isArray(periods) || periods.length === 0) return ''

    const wantedDays = ['friday', 'saturday', 'sunday']
    const picked = []
    for (const day of wantedDays) {
      const match = periods.find(
        (p) => p && p.isDaytime && String(p.name || '').toLowerCase() === day
      )
      if (match) {
        picked.push(
          `${shortDayName(match.name)} ${match.temperature}°${match.temperatureUnit || 'F'} ${shortenForecast(
            match.shortForecast
          )}`
        )
      }
    }

    // Fallback to next 3 daytime periods if we're already mid-weekend
    if (picked.length === 0) {
      for (const p of periods.filter((x) => x && x.isDaytime).slice(0, 3)) {
        picked.push(
          `${shortDayName(p.name)} ${p.temperature}°${p.temperatureUnit || 'F'} ${shortenForecast(
            p.shortForecast
          )}`
        )
      }
    }

    return picked.join(' · ')
  } catch (err) {
    console.error('NWS weekend weather fetch failed (non-fatal):', err)
    return ''
  }
}
