/**
 * The Independence Sentinel — First-Party Interest Telemetry (Zero Third-Party Pixels)
 *
 * Collects anonymous first-party engagement signals (event views, category/city
 * filters, bookmarks, outbound venue clicks, and sponsor clicks) directly to
 * /api/track so editorial picks & advertiser audience metrics reflect real local demand.
 *
 * Respects Do Not Track, Global Privacy Control, and the user's opt-out toggle in /preferences.
 */
(function () {
  'use strict'

  var VID_KEY = 'sentinel_fp_vid_v1'
  var OPT_OUT_KEY = 'sentinel_tracking_opt_out'
  var SUB_TOKEN_KEY = 'sentinel_sub_token_v1'

  function isOptedOut() {
    try {
      if (navigator.doNotTrack === '1' || window.doNotTrack === '1') return true
      if (navigator.globalPrivacyControl === true) return true
      if (localStorage.getItem(OPT_OUT_KEY) === '1') return true
    } catch (_e) {}
    return false
  }

  function getVisitorId() {
    try {
      var existing = localStorage.getItem(VID_KEY)
      if (existing && existing.length >= 8) return existing
      var id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : 'v_' + Math.random().toString(36).slice(2) + Date.now().toString(36)
      localStorage.setItem(VID_KEY, id)
      return id
    } catch (_e) {
      return 'v_ephemeral_' + Date.now().toString(36)
    }
  }

  function getSubToken() {
    try {
      return localStorage.getItem(SUB_TOKEN_KEY) || ''
    } catch (_e) {
      return ''
    }
  }

  function detectCityFromText(text) {
    var hay = String(text || '').toLowerCase()
    if (/blue springs/.test(hay)) return 'blue-springs'
    if (/lee'?s summit/.test(hay)) return 'lees-summit'
    if (/sugar creek/.test(hay)) return 'sugar-creek'
    if (/grain valley/.test(hay)) return 'grain-valley'
    if (/raytown/.test(hay)) return 'raytown'
    if (/oak grove/.test(hay)) return 'oak-grove'
    return 'independence'
  }

  function send(eventType, payload) {
    if (isOptedOut()) return
    var data = Object.assign(
      {
        eventType: eventType,
        visitorId: getVisitorId(),
        subToken: getSubToken() || undefined,
      },
      payload || {}
    )
    var body = JSON.stringify(data)
    try {
      if (navigator.sendBeacon) {
        var blob = new Blob([body], { type: 'application/json' })
        navigator.sendBeacon('/api/track', blob)
        return
      }
    } catch (_e) {}
    try {
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        keepalive: true,
      }).catch(function () {})
    } catch (_e) {}
  }

  // Capture subscriber token if arriving on /preferences?token=... so preferences stay linked
  try {
    var qs = new URLSearchParams(window.location.search)
    var tok = (qs.get('token') || '').trim()
    if (tok && tok.length >= 16 && !isOptedOut()) {
      localStorage.setItem(SUB_TOKEN_KEY, tok.slice(0, 120))
    }
  } catch (_e) {}

  // Auto-track Event Detail page views via data-fp-* attributes on <main>
  function initAutoTrack() {
    var mainEl = document.querySelector('[data-fp-event]')
    if (mainEl) {
      send('event_view', {
        entitySlug: mainEl.getAttribute('data-fp-event') || '',
        category: mainEl.getAttribute('data-fp-category') || '',
        city: mainEl.getAttribute('data-fp-city') || 'independence',
        ageRestricted: mainEl.getAttribute('data-fp-age21') === '1',
      })
    }

    // Delegate click tracking for sponsor links and outbound venue/ticket links
    document.addEventListener(
      'click',
      function (ev) {
        var link = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null
        if (!link) return

        var sponsorLabel = link.getAttribute('data-fp-sponsor')
        if (sponsorLabel) {
          send('sponsor_click', {
            entitySlug: sponsorLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80),
            category: 'sponsor',
            label: sponsorLabel,
          })
          return
        }

        var outboundSlug = link.getAttribute('data-fp-outbound')
        if (outboundSlug) {
          send('outbound_click', {
            entitySlug: outboundSlug,
            category: link.getAttribute('data-fp-category') || '',
            city: link.getAttribute('data-fp-city') || 'independence',
            ageRestricted: link.getAttribute('data-fp-age21') === '1',
          })
          return
        }

        // Catch sponsor links inside the homepage sponsor box automatically
        if (link.closest && link.closest('.sponsor-box')) {
          var hrefHost = ''
          try {
            hrefHost = new URL(link.href).hostname
          } catch (_e) {}
          send('sponsor_click', {
            entitySlug: hrefHost || 'homepage-sponsor',
            category: 'sponsor',
            label: (link.textContent || hrefHost || 'Sponsor').trim().slice(0, 80),
          })
        }
      },
      { passive: true }
    )
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAutoTrack)
  } else {
    initAutoTrack()
  }

  window.SentinelTrack = {
    send: send,
    detectCityFromText: detectCityFromText,
    setOptOut: function (optedOut) {
      try {
        if (optedOut) {
          localStorage.setItem(OPT_OUT_KEY, '1')
          localStorage.removeItem(SUB_TOKEN_KEY)
        } else {
          localStorage.removeItem(OPT_OUT_KEY)
        }
      } catch (_e) {}
    },
    isOptedOut: isOptedOut,
  }
})()
