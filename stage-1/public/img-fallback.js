/**
 * The Independence Sentinel — Universal CSP-Safe Image Fallback Handler
 *
 * Catches any failed event image (hotlink block, expired venue CDN link, 404)
 * across /, /events, and /events/<slug> and swaps in the matching branded
 * 1891 Sentinel broadsheet category fallback SVG so no broken icon ever renders.
 */
(function () {
  'use strict'

  var VALID_CATS = {
    'arts-culture': true,
    'food-markets': true,
    family: true,
    outdoors: true,
    community: true,
    music: true,
    history: true,
    schools: true,
  }

  function fallbackUrlFor(cat) {
    var key = VALID_CATS[cat] ? cat : 'default'
    return '/images/fallbacks/' + key + '.svg'
  }

  function applyFallback(img) {
    if (!img || img.tagName !== 'IMG') return
    if (img.getAttribute('data-fallback-skip') === '1') return
    if (img.getAttribute('data-fallback-applied') === '1') return
    var cat = img.getAttribute('data-fallback-cat') || 'default'
    img.setAttribute('data-fallback-applied', '1')
    img.src = fallbackUrlFor(cat)
  }

  window.sentinelFallbackImgUrl = fallbackUrlFor

  // Capture-phase listener catches image load errors globally (error events don't bubble)
  document.addEventListener(
    'error',
    function (e) {
      var target = e.target
      if (target && target.tagName === 'IMG' && target.hasAttribute('data-fallback-cat')) {
        applyFallback(target)
      }
    },
    true
  )

  function sweepBrokenImages() {
    var imgs = document.querySelectorAll('img[data-fallback-cat]')
    Array.prototype.forEach.call(imgs, function (img) {
      if (img.complete && img.naturalWidth === 0) {
        applyFallback(img)
      }
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sweepBrokenImages)
  } else {
    sweepBrokenImages()
  }
})()
