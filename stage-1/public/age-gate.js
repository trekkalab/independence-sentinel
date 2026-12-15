/**
 * The Independence Sentinel — 21+ Age Verification Gate
 *
 * Blocking centered popup modal shown BEFORE a 21+ event details page loads:
 * - Intercepts clicks on 21+ event cards on /events before navigating.
 * - Blocks direct visits to /events/<slug> server-side until the user clicks "Yes".
 * - Sets first-party cookie (sentinel_age_21=1) so readers aren't prompted repeatedly.
 * - Full keyboard focus trapping, scroll lock, and ARIA dialog semantics.
 */
(function () {
  'use strict'

  var COOKIE_NAME = 'sentinel_age_21'
  var STORAGE_KEY = 'sentinel_age_21_ok'
  var THIRTY_DAYS_SEC = 60 * 60 * 24 * 30
  var lastTriggerEl = null

  function hasVerifiedCookie() {
    return /(?:^|;\s*)sentinel_age_21=1(?:;|$)/.test(document.cookie || '')
  }

  function isVerified() {
    if (hasVerifiedCookie()) return true
    try {
      return sessionStorage.getItem(STORAGE_KEY) === '1'
    } catch (_e) {
      return false
    }
  }

  function setVerified() {
    var secureAttr = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie =
      COOKIE_NAME + '=1; Path=/; SameSite=Lax; Max-Age=' + THIRTY_DAYS_SEC + secureAttr
    try {
      sessionStorage.setItem(STORAGE_KEY, '1')
    } catch (_e) {}
    if (typeof window.sentinelTrack === 'function') {
      window.sentinelTrack('age_21_verified', { gate: '21_plus_yes_no' })
    }
  }

  function unlockCardsInPlace() {
    var lockedCards = document.querySelectorAll('.event-card.is-age-locked')
    Array.prototype.forEach.call(lockedCards, function (card) {
      card.classList.remove('is-age-locked')
      var overlay = card.querySelector('.age-lock-overlay')
      if (overlay) overlay.hidden = true
    })
  }

  function getFocusable(container) {
    return Array.prototype.slice.call(
      container.querySelectorAll(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    )
  }

  function init() {
    var modal = document.getElementById('age-gate-modal')
    if (!modal) return

    var isBlockingGatePage = modal.getAttribute('data-gate-mode') === 'page'
    var confirmBtn = document.getElementById('age-gate-confirm')
    var cancelBtn = document.getElementById('age-gate-cancel')

    function openModal(pendingHref, triggerEl) {
      lastTriggerEl = triggerEl || document.activeElement || null
      modal.setAttribute('data-pending-href', pendingHref || '')
      modal.hidden = false
      document.body.classList.add('age-gate-open')
      if (confirmBtn) confirmBtn.focus()
    }

    function closeModal() {
      if (isBlockingGatePage) return
      modal.setAttribute('data-pending-href', '')
      modal.hidden = true
      document.body.classList.remove('age-gate-open')
      if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
        lastTriggerEl.focus()
      }
    }

    window.sentinelAgeGate = {
      isVerified: isVerified,
      openModal: openModal,
      closeModal: closeModal,
    }

    if (isBlockingGatePage) {
      if (isVerified()) {
        if (!hasVerifiedCookie()) setVerified()
        window.location.reload()
        return
      }
      document.body.classList.add('age-gate-open')
      modal.hidden = false
      if (confirmBtn) confirmBtn.focus()
    } else if (isVerified()) {
      modal.hidden = true
      unlockCardsInPlace()
    }

    if (confirmBtn) {
      confirmBtn.addEventListener('click', function () {
        setVerified()
        if (isBlockingGatePage) {
          confirmBtn.disabled = true
          confirmBtn.textContent = 'Loading Event...'
          window.location.reload()
          return
        }
        var pendingHref = modal.getAttribute('data-pending-href') || ''
        closeModal()
        unlockCardsInPlace()
        document.dispatchEvent(new CustomEvent('sentinel:age-verified'))
        if (pendingHref) {
          window.location.href = pendingHref
        }
      })
    }

    if (cancelBtn) {
      cancelBtn.addEventListener('click', function (e) {
        if (typeof window.sentinelTrack === 'function') {
          window.sentinelTrack('age_21_denied', { gate: '21_plus_yes_no' })
        }
        if (!isBlockingGatePage) {
          e.preventDefault()
          closeModal()
        }
      })
    }

    if (!isBlockingGatePage) {
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeModal()
      })
    }

    document.addEventListener('keydown', function (e) {
      if (modal.hidden) return
      if (e.key === 'Escape' && !isBlockingGatePage) {
        e.preventDefault()
        closeModal()
        return
      }
      if (e.key === 'Tab') {
        var focusables = getFocusable(modal)
        if (!focusables.length) return
        var first = focusables[0]
        var last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    })

    // Intercept clicks on any 21+ event card on /events BEFORE navigating to /events/<slug>
    document.addEventListener('click', function (e) {
      if (isVerified()) return
      var unlockBtn =
        e.target && e.target.closest ? e.target.closest('[data-age-unlock-btn]') : null
      if (unlockBtn) {
        e.preventDefault()
        openModal(unlockBtn.getAttribute('data-target-href') || '', unlockBtn)
        return
      }
      var card =
        e.target && e.target.closest ? e.target.closest('.event-card[data-age-restricted="1"]') : null
      if (!card) return
      var link = e.target.closest('a, button')
      if (!link) return
      e.preventDefault()
      var href = link.tagName === 'A' ? link.getAttribute('href') || '' : ''
      openModal(href, link)
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
