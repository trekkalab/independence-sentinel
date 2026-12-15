/**
 * The Independence Sentinel — One-Tap Native Share & Clipboard Copy Helper
 * Uses navigator.share() on mobile devices and clipboard copy on desktop.
 * Works via delegated clicks on any [data-share-btn] element (CSP-safe, zero inline JS).
 */
(function () {
  'use strict'

  async function shareUrl(btn, url, title, text) {
    var originalLabel = btn.getAttribute('data-orig-label') || btn.textContent
    btn.setAttribute('data-orig-label', originalLabel)

    if (typeof window.sentinelTrack === 'function') {
      window.sentinelTrack('event_share', { url: url })
    }

    if (navigator.share) {
      try {
        await navigator.share({ title: title || document.title, text: text || '', url: url })
        flashLabel(btn, 'Shared!', originalLabel)
        return
      } catch (err) {
        // User dismissed share sheet — do not fall through to error state
        if (err && err.name === 'AbortError') return
      }
    }

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url)
        flashLabel(btn, 'Link Copied!', originalLabel)
        return
      }
    } catch (_e) {}

    // Last-resort fallback for restricted contexts
    var tmp = document.createElement('input')
    tmp.value = url
    tmp.style.position = 'fixed'
    tmp.style.opacity = '0'
    document.body.appendChild(tmp)
    tmp.select()
    try {
      document.execCommand('copy')
      flashLabel(btn, 'Link Copied!', originalLabel)
    } catch (_err) {
      window.prompt('Copy this event link:', url)
    }
    document.body.removeChild(tmp)
  }

  function flashLabel(btn, nextText, restoreText) {
    btn.textContent = nextText
    window.setTimeout(function () {
      btn.textContent = restoreText
    }, 2000)
  }

  window.sentinelShare = shareUrl

  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-share-btn]') : null
    if (!btn) return
    e.preventDefault()
    var url = btn.getAttribute('data-share-url') || window.location.href
    var title = btn.getAttribute('data-share-title') || document.title
    var text = btn.getAttribute('data-share-text') || ''
    shareUrl(btn, url, title, text)
  })
})()
