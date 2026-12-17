/**
 * Shared Site Settings & Feature Publish Switches (D1-backed)
 *
 * Controls public visibility of gated sections (/groups, /directory, /advertise),
 * Facebook auto-publishing toggle, and Stripe published pricing.
 */

export const DEFAULT_SETTINGS = {
  publish_groups_directory: '0',
  publish_business_directory: '0',
  publish_advertise: '1',
  facebook_auto_publish: '0',
  instagram_auto_publish: '0',
  threads_auto_publish: '0',
  x_auto_publish: '0',
  bluesky_auto_publish: '0',
  pinterest_auto_publish: '0',
  gbp_auto_publish: '0',
  facebook_skip_alcohol: '1',
  facebook_featured_only: '1',
  auto_verify_publish: '0',
  auto_freshness_check: '1',
  auto_send_newsletter: '1',
  auto_send_newsletter_push: '1',
  last_auto_newsletter_date: '',
  social_auto_drip: '1',
  social_drip_last_slot: '',
  social_drip_last_cat: '',
  social_drip_last_roundup_date: '',
  issue_sponsor_price_cents: '15000',
  featured_event_price_cents: '3500',
}

export const ALLOWED_SETTING_KEYS = new Set(Object.keys(DEFAULT_SETTINGS))

export async function getSiteSettings(env) {
  const settings = { ...DEFAULT_SETTINGS }
  if (!env || !env.DB) return settings
  try {
    const res = await env.DB.prepare(`SELECT key, value FROM site_settings`).all()
    for (const row of res.results || []) {
      if (row && row.key && ALLOWED_SETTING_KEYS.has(row.key)) {
        settings[row.key] = String(row.value)
      }
    }
  } catch (err) {
    // Graceful fallback before migration is applied
    console.error('getSiteSettings D1 error:', err)
  }
  return settings
}

export function isSettingEnabled(settings, key) {
  return String((settings && settings[key]) || '0') === '1'
}

export async function updateSiteSetting(env, key, value) {
  if (!ALLOWED_SETTING_KEYS.has(key)) {
    throw new Error(`Unsupported setting key: ${key}`)
  }
  const strVal = String(value)
  await env.DB.prepare(
    `INSERT INTO site_settings (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  )
    .bind(key, strVal)
    .run()
  return { key, value: strVal }
}
