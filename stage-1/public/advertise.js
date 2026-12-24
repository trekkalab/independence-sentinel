/**
 * The Independence Sentinel | Self-Serve Sponsorship & Featured Event Checkout Client (CSP-Safe)
 */
(function () {
  'use strict'

  var sponsorForm = document.getElementById('sponsor-checkout-form')
  var featuredForm = document.getElementById('featured-checkout-form')
  var sponsorMsg = document.getElementById('sponsor-msg')
  var featuredMsg = document.getElementById('featured-msg')
  var tabBtns = Array.prototype.slice.call(document.querySelectorAll('[data-adv-tab]'))
  var panels = {
    sponsorship: document.getElementById('panel-sponsorship'),
    featured: document.getElementById('panel-featured'),
  }

  function showBox(el, type, text) {
    if (!el) return
    el.className = 'adv-status ' + (type === 'error' ? 'is-error' : 'is-ok')
    el.textContent = text
    el.hidden = !text
  }

  tabBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var target = btn.getAttribute('data-adv-tab')
      tabBtns.forEach(function (b) {
        var active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-selected', active ? 'true' : 'false')
      })
      Object.keys(panels).forEach(function (k) {
        if (panels[k]) panels[k].hidden = k !== target
      })
    })
  })

  async function submitCheckout(form, msgEl, payload, submitBtn) {
    var origText = submitBtn.textContent
    submitBtn.disabled = true
    submitBtn.textContent = 'Starting Secure Checkout...'
    showBox(msgEl, 'ok', '')
    msgEl.hidden = true

    try {
      var res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      var data = await res.json().catch(function () {
        return {}
      })
      if (!res.ok) {
        showBox(msgEl, 'error', data.error || 'Could not process your request. Please check your details.')
        if (window.turnstile) window.turnstile.reset()
        submitBtn.disabled = false
        submitBtn.textContent = origText
        return
      }
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl
        return
      }
      showBox(
        msgEl,
        'ok',
        data.message || 'Saved! Our editorial desk will follow up with your invoice link shortly.'
      )
      form.reset()
      if (window.turnstile) window.turnstile.reset()
    } catch (_err) {
      showBox(msgEl, 'error', 'Network error contacting checkout. Please try again.')
    } finally {
      submitBtn.disabled = false
      submitBtn.textContent = origText
    }
  }

  if (sponsorForm) {
    sponsorForm.addEventListener('submit', function (e) {
      e.preventDefault()
      var fd = new FormData(sponsorForm)
      var btn = sponsorForm.querySelector('button[type="submit"]')
      submitCheckout(
        sponsorForm,
        sponsorMsg,
        {
          orderType: 'issue_sponsorship',
          issueDate: fd.get('issueDate'),
          businessName: fd.get('businessName'),
          contactName: fd.get('contactName'),
          contactEmail: fd.get('contactEmail'),
          contactPhone: fd.get('contactPhone'),
          website: fd.get('website'),
          address: fd.get('address'),
          imageUrl: fd.get('imageUrl'),
          offerCopy: fd.get('offerCopy'),
          isAlcoholBusiness: fd.get('isAlcoholBusiness') === 'on',
          companyWebsiteTrap: fd.get('companyWebsiteTrap'),
          'cf-turnstile-response': fd.get('cf-turnstile-response') || '',
        },
        btn
      )
    })
  }

  if (featuredForm) {
    featuredForm.addEventListener('submit', function (e) {
      e.preventDefault()
      var fd = new FormData(featuredForm)
      var btn = featuredForm.querySelector('button[type="submit"]')
      submitCheckout(
        featuredForm,
        featuredMsg,
        {
          orderType: 'featured_event',
          title: fd.get('title'),
          startDate: fd.get('startDate'),
          dateDisplay: fd.get('dateDisplay'),
          venue: fd.get('venue'),
          price: fd.get('price'),
          categorySlug: fd.get('categorySlug'),
          verifyUrl: fd.get('verifyUrl'),
          imageUrl: fd.get('imageUrl'),
          description: fd.get('description'),
          purchaserName: fd.get('purchaserName'),
          purchaserEmail: fd.get('purchaserEmail'),
          purchaserPhone: fd.get('purchaserPhone'),
          ageRestricted: fd.get('ageRestricted') === 'on',
          companyWebsiteTrap: fd.get('companyWebsiteTrap'),
          'cf-turnstile-response': fd.get('cf-turnstile-response') || '',
        },
        btn
      )
    })
  }
})()
