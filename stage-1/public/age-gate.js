/**
 * The Independence Sentinel — 21+ Age Verification Gate (DISCUS / FTC / WCAG 2.1 AA / Step 126)
 *
 * Best practices enforced:
 * - Blocking popup modal BEFORE any 21+ event details page loads (both on /events clicks
 *   and on direct visits to /events/<slug> via server-side cookie check).
 * - Neutral Date of Birth entry (MM / DD / YYYY) with exact 21st-birthday calculation.
 * - Optional "Remember me on this device (30 days)" checkbox, unchecked by default
 *   (session-only cookie when unchecked, 30-day first-party cookie when checked).
 * - Explicit under-21 denial handling without exposing event content.
 * - Full keyboard focus trapping, scroll lock, and screen-reader dialog semantics.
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

  function setVerified(rememberDevice) {
    var secureAttr = window.location.protocol === 'https:' ? '; Secure' : ''
    var maxAgeAttr = rememberDevice ? '; Max-Age=' + THIRTY_DAYS_SEC : ''
    document.cookie = COOKIE_NAME + '=1; Path=/; SameSite=Lax' + secureAttr + maxAgeAttr
    try {
      sessionStorage.setItem(STORAGE_KEY, '1')
    } catch (_e) {}
    if (typeof window.sentinelTrack === 'function') {
      window.sentinelTrack('age_21_verified', {
        gate: '21_plus_dob',
        remember: Boolean(rememberDevice),
      })
    }
  }

  function validateDob(monthStr, dayStr, yearStr) {
    var m = parseInt(monthStr, 10)
    var d = parseInt(dayStr, 10)
    var y = parseInt(yearStr, 10)
    var now = new Date()
    var currentYear = now.getFullYear()

    if (!monthStr || !dayStr || !yearStr || yearStr.length < 4 || isNaN(m) || isNaN(d) || isNaN(y)) {
      return { ok: false, reason: 'invalid', message: 'Please enter your full birth month, day, and 4-digit year.' }
    }
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > currentYear) {
      return { ok: false, reason: 'invalid', message: 'Please enter a valid date of birth (MM / DD / YYYY).' }
    }

    // Verify real calendar date (e.g. reject Feb 30)
    var dob = new Date(y, m - 1, d)
    if (dob.getFullYear() !== y || dob.getMonth() !== m - 1 || dob.getDate() !== d) {
      return { ok: false, reason: 'invalid', message: 'That calendar date does not exist. Please check your date of birth.' }
    }
    if (dob > now) {
      return { ok: false, reason: 'invalid', message: 'Birth date cannot be in the future.' }
    }

    // Exact 21st birthday check
    var age = currentYear - y
    var monthDiff = now.getMonth() - (m - 1)
    if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < d)) {
      age -= 1
    }

    if (age < 21) {
      return {
        ok: false,
        reason: 'underage',
        message: 'Sorry — you must be 21 or older to view alcohol-related events in Missouri.',
      }
    }

    return { ok: true }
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
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    )
  }

  function init() {
    var modal = document.getElementById('age-gate-modal')
    if (!modal) return

    var isBlockingGatePage = modal.getAttribute('data-gate-mode') === 'page'
    var form = document.getElementById('age-gate-form')
    var monthInput = document.getElementById('age-dob-month')
    var dayInput = document.getElementById('age-dob-day')
    var yearInput = document.getElementById('age-dob-year')
    var rememberInput = document.getElementById('age-remember')
    var errorEl = document.getElementById('age-gate-error')
    var cancelBtn = document.getElementById('age-gate-cancel')
    var submitBtn = document.getElementById('age-gate-confirm')

    function setError(msg) {
      if (!errorEl) return
      errorEl.textContent = msg || ''
      errorEl.hidden = !msg
    }

    function openModal(pendingHref, triggerEl) {
      lastTriggerEl = triggerEl || document.activeElement || null
      modal.setAttribute('data-pending-href', pendingHref || '')
      setError('')
      modal.hidden = false
      document.body.classList.add('age-gate-open')
      if (monthInput) {
        monthInput.focus()
      } else if (submitBtn) {
        submitBtn.focus()
      }
    }

    function closeModal() {
      if (isBlockingGatePage) return
      modal.setAttribute('data-pending-href', '')
      modal.hidden = true
      document.body.classList.remove('age-gate-open')
      setError('')
      if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
        lastTriggerEl.focus()
      }
    }

    window.sentinelAgeGate = {
      isVerified: isVerified,
      openModal: openModal,
      closeModal: closeModal,
    }

    // If user already verified via sessionStorage on a direct gate page, sync cookie and reload
    if (isBlockingGatePage) {
      if (isVerified()) {
        if (!hasVerifiedCookie()) {
          setVerified(false)
        }
        window.location.reload()
        return
      }
      document.body.classList.add('age-gate-open')
      modal.hidden = false
      if (monthInput) monthInput.focus()
    } else if (isVerified()) {
      modal.hidden = true
      unlockCardsInPlace()
    }

    // Numeric-only filtering + smooth auto-advance MM -> DD -> YYYY
    function bindSegment(input, maxLen, nextEl) {
      if (!input) return
      input.addEventListener('input', function () {
        var digits = input.value.replace(/\D/g, '').slice(0, maxLen)
        if (input.value !== digits) input.value = digits
        setError('')
        if (digits.length === maxLen && nextEl) {
          nextEl.focus()
        }
      })
    }
    bindSegment(monthInput, 2, dayInput)
    bindSegment(dayInput, 2, yearInput)
    bindSegment(yearInput, 4, null)

    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault()
        var m = monthInput ? monthInput.value.trim() : ''
        var d = dayInput ? dayInput.value.trim() : ''
        var y = yearInput ? yearInput.value.trim() : ''
        var check = validateDob(m, d, y)

        if (!check.ok) {
          setError(check.message)
          if (check.reason === 'underage' && typeof window.sentinelTrack === 'function') {
            window.sentinelTrack('age_21_denied', { gate: '21_plus_dob' })
          }
          if (monthInput && check.reason === 'invalid') monthInput.focus()
          return
        }

        var remember = Boolean(rememberInput && rememberInput.checked)
        setVerified(remember)

        if (isBlockingGatePage) {
          if (submitBtn) {
            submitBtn.disabled = true
            submitBtn.textContent = 'Loading Event Details...'
          }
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

    if (cancelBtn && !isBlockingGatePage) {
      cancelBtn.addEventListener('click', function (e) {
        e.preventDefault()
        closeModal()
      })
    }

    // Close on backdrop click only when on /events list page (never on blocking gate page)
    if (!isBlockingGatePage) {
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeModal()
      })
    }

    // Keyboard accessibility: focus trap + Escape (on /events only)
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
