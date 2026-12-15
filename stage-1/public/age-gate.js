/**
 * The Independence Sentinel — 21+ Age Verification Gate (Trekka Summit Step 126)
 * Protects alcohol-related event listings across /events and /events/<slug>.
 * Stores verification in sessionStorage ('sentinel_age_21_ok') so readers confirm once per session.
 */
(function () {
  'use strict'

  var STORAGE_KEY = 'sentinel_age_21_ok'

  function isVerified() {
    try {
      return sessionStorage.getItem(STORAGE_KEY) === '1'
    } catch (_e) {
      return false
    }
  }

  function markVerified() {
    try {
      sessionStorage.setItem(STORAGE_KEY, '1')
    } catch (_e) {}
    if (typeof window.sentinelTrack === 'function') {
      window.sentinelTrack('age_21_verified', { gate: '21_plus' })
    }
  }

  function unlockPageAndCards() {
    var modal = document.getElementById('age-gate-modal')
    if (modal) modal.hidden = true
    var gatedBody = document.getElementById('age-gated-body')
    if (gatedBody) gatedBody.classList.remove('is-age-locked')
    var lockedCards = document.querySelectorAll('.event-card.is-age-locked')
    Array.prototype.forEach.call(lockedCards, function (card) {
      card.classList.remove('is-age-locked')
      var overlay = card.querySelector('.age-lock-overlay')
      if (overlay) overlay.hidden = true
    })
  }

  window.sentinelAgeGate = {
    isVerified: isVerified,
    openModal: function (pendingHref) {
      var modal = document.getElementById('age-gate-modal')
      if (!modal) {
        if (pendingHref) window.location.href = pendingHref
        return
      }
      modal.setAttribute('data-pending-href', pendingHref || '')
      modal.hidden = false
      var confirmBtn = document.getElementById('age-gate-confirm')
      if (confirmBtn) confirmBtn.focus()
    },
  }

  function init() {
    var modal = document.getElementById('age-gate-modal')
    var gatedBody = document.getElementById('age-gated-body')
    var confirmBtn = document.getElementById('age-gate-confirm')
    var cancelBtn = document.getElementById('age-gate-cancel')

    if (isVerified()) {
      unlockPageAndCards()
    } else if (gatedBody && modal) {
      gatedBody.classList.add('is-age-locked')
      modal.hidden = false
    }

    if (confirmBtn) {
      confirmBtn.addEventListener('click', function () {
        markVerified()
        var pendingHref = modal ? modal.getAttribute('data-pending-href') || '' : ''
        unlockPageAndCards()
        if (pendingHref) {
          modal.setAttribute('data-pending-href', '')
          window.location.href = pendingHref
        }
      })
    }

    if (cancelBtn && !gatedBody) {
      cancelBtn.addEventListener('click', function (e) {
        e.preventDefault()
        if (modal) {
          modal.setAttribute('data-pending-href', '')
          modal.hidden = true
        }
      })
    }

    // Intercept clicks on locked 21+ event cards on /events
    document.addEventListener('click', function (e) {
      if (isVerified()) return
      var unlockBtn =
        e.target && e.target.closest ? e.target.closest('[data-age-unlock-btn]') : null
      if (unlockBtn) {
        e.preventDefault()
        window.sentinelAgeGate.openModal(unlockBtn.getAttribute('data-target-href') || '')
        return
      }
      var card =
        e.target && e.target.closest ? e.target.closest('.event-card.is-age-locked') : null
      if (!card) return
      var link = e.target.closest('a, button')
      if (!link) return
      e.preventDefault()
      var href = link.tagName === 'A' ? link.getAttribute('href') || '' : ''
      window.sentinelAgeGate.openModal(href)
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
