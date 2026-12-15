/* Microsoft Clarity (Project ID: zt8yjwy2i6) + UX Smart Event & Scroll Instrumentation
   Loaded via external script for strict CSP compliance (excluded from /admin). */
(function (c, l, a, r, i, t, y) {
  c[a] =
    c[a] ||
    function () {
      ;(c[a].q = c[a].q || []).push(arguments)
    }
  t = l.createElement(r)
  t.async = 1
  t.src = 'https://www.clarity.ms/tag/' + i
  y = l.getElementsByTagName(r)[0]
  y.parentNode.insertBefore(t, y)
})(window, document, 'clarity', 'script', 'zt8yjwy2i6')

;(function () {
  'use strict'

  function inferPageType() {
    var attr = document.body && document.body.getAttribute('data-page-type')
    if (attr) return attr
    var p = (window.location.pathname || '/').replace(/\/+$/, '') || '/'
    if (p === '/') return 'home'
    if (p === '/events') return 'events_board'
    if (p.indexOf('/events/') === 0) return 'event_detail'
    if (p === '/join') return 'join'
    if (p === '/submit') return 'submit'
    if (p === '/preferences') return 'preferences'
    if (p === '/privacy' || p === '/terms' || p === '/sms-terms') return 'legal'
    return 'other'
  }

  function sentinelTrack(eventName, meta) {
    if (typeof window.clarity !== 'function') return
    try {
      if (meta && typeof meta === 'object') {
        Object.keys(meta).forEach(function (k) {
          if (meta[k] !== undefined && meta[k] !== null && meta[k] !== '') {
            window.clarity('set', k, String(meta[k]).slice(0, 80))
          }
        })
      }
      window.clarity('event', String(eventName))
    } catch (_e) {}
  }

  window.sentinelTrack = sentinelTrack

  function init() {
    if (typeof window.clarity === 'function') {
      try {
        window.clarity('set', 'page_type', inferPageType())
      } catch (_e) {}
    }

    // Delegated smart event tracking for key UX interactions
    document.addEventListener('click', function (e) {
      var el = e.target && e.target.closest ? e.target.closest('[data-track-event]') : null
      if (!el) return
      var evName = el.getAttribute('data-track-event')
      if (evName) sentinelTrack(evName, { page_type: inferPageType() })
    })

    // Scroll depth milestones (25%, 50%, 75%, 100%) — Trekka Summit Step 3
    var fired = {}
    var checkScroll = function () {
      var doc = document.documentElement
      var scrollable = Math.max(1, doc.scrollHeight - window.innerHeight)
      var pct = Math.min(100, Math.round((window.scrollY / scrollable) * 100))
      ;[25, 50, 75, 100].forEach(function (mark) {
        if (pct >= mark && !fired[mark]) {
          fired[mark] = true
          sentinelTrack('scroll_' + mark, { scroll_depth: mark + '%' })
        }
      })
    }

    var ticking = false
    window.addEventListener(
      'scroll',
      function () {
        if (ticking) return
        ticking = true
        window.requestAnimationFrame(function () {
          ticking = false
          checkScroll()
        })
      },
      { passive: true }
    )
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
