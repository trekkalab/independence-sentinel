/**
 * The Independence Sentinel | Progressive Enhancement Form Script
 * Both /submit and /preferences work without JS via standard HTML POST.
 * When JS is enabled, this script adds inline aria-describedby validation,
 * instant JSON submission, and localStorage preference recall.
 */

(function () {
  'use strict';

  function setFieldError(input, errEl, message) {
    if (!input || !errEl) return;
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      errEl.textContent = message;
    } else {
      input.removeAttribute('aria-invalid');
      errEl.textContent = '';
    }
  }

  function showBanner(el, type, text) {
    if (!el) return;
    el.className = 'status-banner ' + type;
    el.textContent = text;
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* -----------------------------------------------------------------------
     1. Event Approval Form (/submit)
     ----------------------------------------------------------------------- */
  var eventForm = document.getElementById('event-form');
  if (eventForm) {
    var statusBox = document.getElementById('status-box');
    var submitBtn = document.getElementById('submit-btn');
    var step1El = document.getElementById('stepper-step-1');
    var step2El = document.getElementById('stepper-step-2');
    var descInput = document.getElementById('description');
    var descCountEl = document.getElementById('description-count');

    function setSubmitStep(stepNum) {
      if (!step1El || !step2El) return;
      step1El.classList.toggle('is-active', stepNum === 1);
      step1El.classList.toggle('is-done', stepNum > 1);
      step2El.classList.toggle('is-active', stepNum === 2);
      step2El.classList.toggle('is-done', stepNum > 2);
    }

    if (descInput && descCountEl) {
      var updateDescCount = function () {
        descCountEl.textContent = (descInput.value || '').length + ' / 500';
      };
      descInput.addEventListener('input', updateDescCount);
      updateDescCount();
    }

    eventForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      statusBox.className = 'status-banner';
      statusBox.textContent = '';

      var fields = {
        eventName: eventForm.elements.namedItem('eventName'),
        dateTime: eventForm.elements.namedItem('dateTime'),
        price: eventForm.elements.namedItem('price'),
        venue: eventForm.elements.namedItem('venue'),
        verifyUrl: eventForm.elements.namedItem('verifyUrl'),
        description: eventForm.elements.namedItem('description'),
        submitterName: eventForm.elements.namedItem('submitterName'),
        submitterEmail: eventForm.elements.namedItem('submitterEmail'),
        submitterPhone: eventForm.elements.namedItem('submitterPhone'),
        smsVerifyConsent: eventForm.elements.namedItem('smsVerifyConsent'),
        website: eventForm.elements.namedItem('website'),
      };

      var firstInvalid = null;
      var checks = [
        ['eventName', 'Enter the event name.'],
        ['dateTime', 'Enter the date and time.'],
        ['price', 'Enter a price or "Free".'],
        ['venue', 'Enter the venue and location.'],
        ['verifyUrl', 'Enter a public verification link starting with https://.'],
        ['submitterName', 'Enter your name.'],
        ['submitterEmail', 'Enter a valid email address.'],
        ['submitterPhone', 'Enter a valid 10-digit mobile phone number.'],
      ];

      checks.forEach(function (pair) {
        var key = pair[0];
        var msg = pair[1];
        var input = fields[key];
        var errEl = document.getElementById(key + '-error');
        var val = (input.value || '').trim();
        var error = '';

        if (!val) {
          error = msg;
        } else if (key === 'verifyUrl' && !/^https?:\/\/.+\..+/i.test(val)) {
          error = 'Enter a full public URL starting with https:// (for example, a venue page or city calendar).';
        } else if (key === 'submitterEmail' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
          error = 'Enter a valid email address.';
        } else if (key === 'submitterPhone' && val.replace(/\D/g, '').length < 10) {
          error = 'Enter a valid 10-digit US mobile phone number.';
        }

        setFieldError(input, errEl, error);
        if (error && !firstInvalid) firstInvalid = input;
      });

      var consentErrEl = document.getElementById('smsVerifyConsent-error');
      if (fields.smsVerifyConsent && !fields.smsVerifyConsent.checked) {
        setFieldError(
          fields.smsVerifyConsent,
          consentErrEl,
          'Check the SMS verification consent box to verify your event submission.'
        );
        if (!firstInvalid) firstInvalid = fields.smsVerifyConsent;
      } else {
        setFieldError(fields.smsVerifyConsent, consentErrEl, '');
      }

      if (firstInvalid) {
        firstInvalid.focus();
        showBanner(statusBox, 'error', 'Please fix the highlighted fields below.');
        return;
      }

      var tsInput = eventForm.querySelector('input[name="cf-turnstile-response"]');
      var turnstileToken = tsInput ? tsInput.value.trim() : '';

      var payload = {
        eventName: fields.eventName.value.trim(),
        dateTime: fields.dateTime.value.trim(),
        price: fields.price.value.trim(),
        venue: fields.venue.value.trim(),
        verifyUrl: fields.verifyUrl.value.trim(),
        description: fields.description.value.trim(),
        submitterName: fields.submitterName.value.trim(),
        submitterEmail: fields.submitterEmail.value.trim(),
        submitterPhone: fields.submitterPhone ? fields.submitterPhone.value.trim() : '',
        smsVerifyConsent: Boolean(fields.smsVerifyConsent && fields.smsVerifyConsent.checked),
        website: fields.website ? fields.website.value.trim() : '',
        'cf-turnstile-response': turnstileToken,
      };

      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending verification codes...';

      try {
        var sendRes = await fetch('/api/verify/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            submitterEmail: payload.submitterEmail,
            submitterPhone: payload.submitterPhone,
            smsVerifyConsent: payload.smsVerifyConsent,
            website: payload.website,
            'cf-turnstile-response': turnstileToken,
          }),
        });
        var sendData = await sendRes.json().catch(function () { return {}; });
        if (!sendRes.ok) {
          showBanner(statusBox, 'error', sendData.error || 'Could not send verification codes right now. Please try again.');
          if (window.turnstile) window.turnstile.reset();
          return;
        }

        // Store pending submission & challenge IDs for Step 2 confirmation
        eventForm._pendingSubmission = {
          payload: payload,
          emailChallengeId: sendData.emailChallengeId,
          smsChallengeId: sendData.smsChallengeId || '',
          smsRequired: Boolean(sendData.smsRequired),
        };

        var verifyStep = document.getElementById('verify-step');
        var smsCodeGroup = document.getElementById('sms-code-group');
        var verifyInstructions = document.getElementById('verify-instructions');
        var emailCodeInput = document.getElementById('emailCode');
        var smsCodeInput = document.getElementById('smsCode');

        if (emailCodeInput) emailCodeInput.value = '';
        if (smsCodeInput) smsCodeInput.value = '';
        if (smsCodeGroup) smsCodeGroup.hidden = !sendData.smsRequired;
        if (verifyInstructions) {
          verifyInstructions.textContent = sendData.smsRequired
            ? 'We sent a 6-digit code to ' + payload.submitterEmail + ' and a 6-digit SMS code to ' + payload.submitterPhone + '. Enter both codes below to place your event in our approval queue.'
            : 'We sent a 6-digit verification code to ' + payload.submitterEmail + '. Enter it below to place your event in our approval queue.';
        }

        eventForm.style.display = 'none';
        if (verifyStep) verifyStep.hidden = false;
        setSubmitStep(2);
        showBanner(statusBox, 'success', 'Verification code(s) sent. Check your inbox' + (sendData.smsRequired ? ' and text messages.' : '.'));
        if (emailCodeInput) emailCodeInput.focus();
      } catch (_err) {
        showBanner(statusBox, 'error', 'Network error while sending verification codes. Please try again.');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send 6-Digit Verification Codes';
      }
    });

    var verifyConfirmBtn = document.getElementById('verify-confirm-btn');
    var verifyBackBtn = document.getElementById('verify-back-btn');
    var verifyStepEl = document.getElementById('verify-step');

    if (verifyBackBtn) {
      verifyBackBtn.addEventListener('click', function () {
        if (verifyStepEl) verifyStepEl.hidden = true;
        eventForm.style.display = 'grid';
        setSubmitStep(1);
        statusBox.className = 'status-banner';
        statusBox.textContent = '';
        if (window.turnstile) window.turnstile.reset();
      });
    }

    if (verifyConfirmBtn) {
      verifyConfirmBtn.addEventListener('click', async function () {
        var pending = eventForm._pendingSubmission;
        if (!pending) return;

        var emailCodeInput = document.getElementById('emailCode');
        var smsCodeInput = document.getElementById('smsCode');
        var emailCode = ((emailCodeInput && emailCodeInput.value) || '').replace(/\D/g, '');
        var smsCode = ((smsCodeInput && smsCodeInput.value) || '').replace(/\D/g, '');

        setFieldError(emailCodeInput, document.getElementById('emailCode-error'), emailCode.length === 6 ? '' : 'Enter the 6-digit code from your email.');
        if (pending.smsRequired) {
          setFieldError(smsCodeInput, document.getElementById('smsCode-error'), smsCode.length === 6 ? '' : 'Enter the 6-digit code texted to your phone.');
        }

        if (emailCode.length !== 6 || (pending.smsRequired && smsCode.length !== 6)) {
          showBanner(statusBox, 'error', 'Please enter the 6-digit verification code(s) to continue.');
          return;
        }

        verifyConfirmBtn.disabled = true;
        verifyConfirmBtn.textContent = 'Verifying & submitting...';

        try {
          var confRes = await fetch('/api/verify/confirm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              submitterEmail: pending.payload.submitterEmail,
              submitterPhone: pending.payload.submitterPhone,
              emailChallengeId: pending.emailChallengeId,
              emailCode: emailCode,
              smsChallengeId: pending.smsChallengeId,
              smsCode: smsCode,
            }),
          });
          var confData = await confRes.json().catch(function () { return {}; });
          if (!confRes.ok || !confData.verificationToken) {
            showBanner(statusBox, 'error', confData.error || 'Could not verify code. Please check and try again.');
            return;
          }

          var submitPayload = Object.assign({}, pending.payload, {
            verificationToken: confData.verificationToken,
          });

          var res = await fetch('/api/submit-event', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(submitPayload),
          });
          var body = await res.json().catch(function () { return {}; });
          if (!res.ok) {
            showBanner(statusBox, 'error', body.error || 'Could not submit right now. Please try again.');
            return;
          }

          if (verifyStepEl) verifyStepEl.hidden = true;
          setSubmitStep(3);
          statusBox.className = 'status-banner success';
          statusBox.innerHTML = '';

          var heading = document.createElement('p');
          heading.style.cssText = 'font-family:var(--sentinel-font-serif);font-size:1.25rem;font-weight:800;margin:0 0 6px;';
          heading.textContent = 'Verified & received for approval.';
          statusBox.appendChild(heading);

          var copy = document.createElement('p');
          copy.style.margin = '0';
          copy.textContent =
            'We verified your contact info and received "' +
            pending.payload.eventName +
            '" with its verification link. A real person in Independence will review it for the events calendar and Thursday\'s edition.';
          statusBox.appendChild(copy);

          var actions = document.createElement('div');
          actions.style.cssText = 'margin-top:14px;display:flex;flex-wrap:wrap;gap:16px;font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;';

          var again = document.createElement('button');
          again.type = 'button';
          again.className = 'text-btn';
          again.textContent = 'Submit another event';
          again.addEventListener('click', function () {
            eventForm.reset();
            eventForm._pendingSubmission = null;
            eventForm.style.display = 'grid';
            setSubmitStep(1);
            if (descCountEl) descCountEl.textContent = '0 / 500';
            statusBox.className = 'status-banner';
            statusBox.textContent = '';
            if (window.turnstile) window.turnstile.reset();
          });

          var calLink = document.createElement('a');
          calLink.href = '/events';
          calLink.textContent = 'Browse Events Calendar';

          actions.appendChild(again);
          actions.appendChild(calLink);
          statusBox.appendChild(actions);
        } catch (_err) {
          showBanner(statusBox, 'error', 'Network error while verifying. Please try again.');
        } finally {
          verifyConfirmBtn.disabled = false;
          verifyConfirmBtn.textContent = 'Verify & Submit for Approval';
        }
      });
    }
  }

  /* -----------------------------------------------------------------------
     2. Reader Preference Center (/preferences)
     ----------------------------------------------------------------------- */
  var prefForm = document.getElementById('pref-form');
  if (prefForm) {
    var STORAGE_KEY = 'sentinel_reader_prefs_v1';
    var params = new URLSearchParams(window.location.search);
    var tokenInput = document.getElementById('pref-token');
    var emailInput = document.getElementById('email');
    var emailError = document.getElementById('email-error');
    var unsubToggle = document.getElementById('unsubscribe-toggle');
    var prefStatus = document.getElementById('status-box');
    var saveBtn = document.getElementById('save-btn');
    var selectedCount = document.getElementById('selected-count');
    var citySelectedCount = document.getElementById('city-selected-count');
    var checkboxes = Array.prototype.slice.call(
      prefForm.querySelectorAll('input[name="categories"]')
    );
    var cityCheckboxes = Array.prototype.slice.call(
      prefForm.querySelectorAll('input[name="cities"]')
    );

    if (tokenInput && params.get('token')) tokenInput.value = params.get('token');
    if (emailInput && params.get('email')) emailInput.value = params.get('email');

    function syncVisualState() {
      var unsub = unsubToggle.checked;
      var count = 0;
      checkboxes.forEach(function (cb) {
        var row = cb.closest('.cat-row');
        if (unsub) {
          cb.checked = false;
        }
        if (cb.checked) count++;
        if (row) row.classList.toggle('is-off', !cb.checked);
      });

      var cityCount = 0;
      cityCheckboxes.forEach(function (cb) {
        var row = cb.closest('.cat-row');
        if (unsub) {
          cb.checked = false;
        }
        if (cb.checked) cityCount++;
        if (row) row.classList.toggle('is-off', !cb.checked);
      });

      if (unsub) {
        selectedCount.textContent = 'Unsubscribed (all emails off)';
        if (citySelectedCount) citySelectedCount.textContent = 'Unsubscribed';
      } else {
        selectedCount.textContent = count + ' of ' + checkboxes.length + ' categories on';
        if (citySelectedCount) {
          citySelectedCount.textContent =
            cityCount === cityCheckboxes.length
              ? cityCount + ' of ' + cityCheckboxes.length + ' cities on (All Eastern Jackson County)'
              : cityCount + ' of ' + cityCheckboxes.length + ' cities on';
        }
      }
    }

    checkboxes.forEach(function (cb) {
      cb.addEventListener('change', function () {
        if (cb.checked) unsubToggle.checked = false;
        syncVisualState();
      });
    });

    cityCheckboxes.forEach(function (cb) {
      cb.addEventListener('change', function () {
        if (cb.checked) unsubToggle.checked = false;
        syncVisualState();
      });
    });

    unsubToggle.addEventListener('change', syncVisualState);

    var btnAllOn = document.getElementById('btn-all-on');
    var btnAllOff = document.getElementById('btn-all-off');
    if (btnAllOn) {
      btnAllOn.addEventListener('click', function () {
        unsubToggle.checked = false;
        checkboxes.forEach(function (cb) { cb.checked = true; });
        syncVisualState();
      });
    }
    if (btnAllOff) {
      btnAllOff.addEventListener('click', function () {
        unsubToggle.checked = false;
        checkboxes.forEach(function (cb) { cb.checked = false; });
        syncVisualState();
      });
    }

    var btnCitiesIndep = document.getElementById('btn-cities-indep');
    var btnCitiesAll = document.getElementById('btn-cities-all');
    if (btnCitiesIndep) {
      btnCitiesIndep.addEventListener('click', function () {
        unsubToggle.checked = false;
        cityCheckboxes.forEach(function (cb) { cb.checked = cb.value === 'independence'; });
        syncVisualState();
      });
    }
    if (btnCitiesAll) {
      btnCitiesAll.addEventListener('click', function () {
        unsubToggle.checked = false;
        cityCheckboxes.forEach(function (cb) { cb.checked = true; });
        syncVisualState();
      });
    }

    // Restore localStorage or token preferences
    var firstNameInput = document.getElementById('firstName');
    var trackingOptOutInput = document.getElementById('tracking-opt-out');

    (async function hydratePrefs() {
      try {
        var cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (cached) {
          if (!emailInput.value && cached.email) emailInput.value = cached.email;
          if (firstNameInput && !firstNameInput.value && cached.firstName) firstNameInput.value = cached.firstName;
          if (trackingOptOutInput && typeof cached.trackingOptOut === 'boolean') {
            trackingOptOutInput.checked = cached.trackingOptOut;
          }
          if (Array.isArray(cached.categories)) {
            checkboxes.forEach(function (cb) {
              cb.checked = cached.categories.indexOf(cb.value) !== -1;
            });
          }
          if (Array.isArray(cached.cities) && cached.cities.length > 0) {
            cityCheckboxes.forEach(function (cb) {
              cb.checked = cached.cities.indexOf(cb.value) !== -1;
            });
          }
          unsubToggle.checked = Boolean(cached.unsubscribed);
        }
      } catch (_e) {}

      var tok = tokenInput ? tokenInput.value.trim() : '';
      if (tok) {
        try {
          var r = await fetch('/api/preferences?token=' + encodeURIComponent(tok));
          if (r.ok) {
            var d = await r.json();
            if (d.email) emailInput.value = d.email;
            if (firstNameInput && typeof d.firstName === 'string') firstNameInput.value = d.firstName;
            if (trackingOptOutInput && typeof d.trackingOptOut === 'boolean') {
              trackingOptOutInput.checked = d.trackingOptOut;
            }
            if (Array.isArray(d.categories)) {
              checkboxes.forEach(function (cb) {
                cb.checked = d.categories.indexOf(cb.value) !== -1;
              });
            }
            if (Array.isArray(d.cities) && d.cities.length > 0) {
              cityCheckboxes.forEach(function (cb) {
                cb.checked = d.cities.indexOf(cb.value) !== -1;
              });
            }
            var smsPhoneInputEl = document.getElementById('smsPhone');
            var smsConsentEl = document.getElementById('smsNewsletterConsent');
            if (smsPhoneInputEl && d.smsPhone) smsPhoneInputEl.value = d.smsPhone;
            if (smsConsentEl && typeof d.smsNewsletterConsent === 'boolean') {
              smsConsentEl.checked = d.smsNewsletterConsent;
            }
            if (typeof d.unsubscribed === 'boolean') unsubToggle.checked = d.unsubscribed;
          }
        } catch (_e) {}
      }
      syncVisualState();
    })();

    prefForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      prefStatus.className = 'status-banner';
      prefStatus.textContent = '';

      var email = (emailInput.value || '').trim();
      var firstName = firstNameInput ? (firstNameInput.value || '').trim().slice(0, 60) : '';
      var trackingOptOut = Boolean(trackingOptOutInput && trackingOptOutInput.checked);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setFieldError(emailInput, emailError, 'Enter a valid subscriber email address.');
        emailInput.focus();
        showBanner(prefStatus, 'error', 'Please enter a valid subscriber email address.');
        return;
      }
      setFieldError(emailInput, emailError, '');

      var unsubscribed = unsubToggle.checked;
      var categories = unsubscribed
        ? []
        : checkboxes.filter(function (cb) { return cb.checked; }).map(function (cb) { return cb.value; });
      var cities = unsubscribed
        ? []
        : cityCheckboxes.filter(function (cb) { return cb.checked; }).map(function (cb) { return cb.value; });

      if (!unsubscribed && categories.length === 0) {
        showBanner(
          prefStatus,
          'error',
          'Select at least one event category, or switch on "Unsubscribe from all Thursday emails".'
        );
        return;
      }

      if (!unsubscribed && cityCheckboxes.length > 0 && cities.length === 0) {
        showBanner(
          prefStatus,
          'error',
          'Select at least one city (for example, Independence) to focus your updates.'
        );
        return;
      }

      var smsPhoneInput = document.getElementById('smsPhone');
      var smsPhoneError = document.getElementById('smsPhone-error');
      var smsConsentInput = document.getElementById('smsNewsletterConsent');
      var smsPhone = smsPhoneInput ? smsPhoneInput.value.trim() : '';
      var smsNewsletterConsent = Boolean(smsConsentInput && smsConsentInput.checked && !unsubscribed);

      if (smsNewsletterConsent && smsPhone.replace(/\D/g, '').length < 10) {
        setFieldError(smsPhoneInput, smsPhoneError, 'Enter a valid 10-digit US mobile phone number to enable weekly SMS alerts.');
        smsPhoneInput.focus();
        showBanner(prefStatus, 'error', 'Please enter a valid 10-digit mobile phone number for weekly SMS alerts.');
        return;
      }
      setFieldError(smsPhoneInput, smsPhoneError, '');

      var tsInput = prefForm.querySelector('input[name="cf-turnstile-response"]');
      var turnstileToken = tsInput ? tsInput.value.trim() : '';

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';

      try {
        var res = await fetch('/api/preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            email: email,
            firstName: firstName,
            trackingOptOut: trackingOptOut,
            token: tokenInput ? tokenInput.value.trim() : '',
            categories: categories,
            cities: cities,
            unsubscribed: unsubscribed,
            smsPhone: smsNewsletterConsent ? smsPhone : '',
            smsNewsletterConsent: smsNewsletterConsent,
            website: prefForm.elements.namedItem('website') ? prefForm.elements.namedItem('website').value.trim() : '',
            'cf-turnstile-response': turnstileToken,
          }),
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) {
          showBanner(prefStatus, 'error', data.error || 'Could not save preferences right now.');
          if (window.turnstile) window.turnstile.reset();
          return;
        }

        if (window.SentinelTrack && typeof window.SentinelTrack.setOptOut === 'function') {
          window.SentinelTrack.setOptOut(trackingOptOut);
        }

        try {
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              email: email,
              firstName: firstName,
              trackingOptOut: trackingOptOut,
              categories: categories,
              cities: cities,
              unsubscribed: unsubscribed,
            })
          );
        } catch (_e) {}

        if (data && data.magicLinkSent) {
          showBanner(
            prefStatus,
            'success',
            data.message || 'For your security, we emailed a private 1-click preferences link to ' + email + '. Open it from your inbox to save your changes.'
          );
          return;
        }

        if (unsubscribed) {
          showBanner(
            prefStatus,
            'success',
            'Saved. ' + email + ' is unsubscribed from The Independence Sentinel Thursday edition.'
          );
        } else {
          showBanner(
            prefStatus,
            'success',
            'Preferences saved for ' + (firstName ? firstName + ' (' + email + ')' : email) + ' (' + cities.length + ' ' + (cities.length === 1 ? 'city' : 'cities') + ', ' + categories.length + ' of ' + checkboxes.length + ' event types' + (smsNewsletterConsent ? ', weekly SMS ON' : '') + ').'
          );
        }
      } catch (_err) {
        showBanner(prefStatus, 'error', 'Network error while saving preferences. Please try again.');
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Preferences';
      }
    });
  }

  /* -----------------------------------------------------------------------
     3. Newsletter Subscribe Form (/join)
     ----------------------------------------------------------------------- */
  var joinForm = document.getElementById('join-form');
  if (joinForm) {
    var joinParams = new URLSearchParams(window.location.search);
    var joinSourceInput = document.getElementById('join-source');
    if (joinSourceInput && joinParams.get('src')) {
      joinSourceInput.value = joinParams.get('src').slice(0, 40);
    }

    var joinEmailInput = document.getElementById('joinEmail');
    var joinEmailError = document.getElementById('joinEmail-error');
    var joinFirstNameInput = document.getElementById('joinFirstName');
    var joinSmsPhoneInput = document.getElementById('joinSmsPhone');
    var joinSmsPhoneError = document.getElementById('joinSmsPhone-error');
    var joinSmsConsentInput = document.getElementById('joinSmsConsent');
    var joinStatus = document.getElementById('status-box');
    var joinBtn = document.getElementById('join-btn');

    joinForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      joinStatus.className = 'status-banner';
      joinStatus.textContent = '';

      var email = (joinEmailInput.value || '').trim();
      var firstName = joinFirstNameInput ? (joinFirstNameInput.value || '').trim().slice(0, 60) : '';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setFieldError(joinEmailInput, joinEmailError, 'Enter a valid email address.');
        joinEmailInput.focus();
        showBanner(joinStatus, 'error', 'Please enter a valid email address.');
        return;
      }
      setFieldError(joinEmailInput, joinEmailError, '');

      var smsNewsletterConsent = Boolean(joinSmsConsentInput && joinSmsConsentInput.checked);
      var smsPhone = joinSmsPhoneInput ? joinSmsPhoneInput.value.trim() : '';
      if (smsNewsletterConsent && smsPhone.replace(/\D/g, '').length < 10) {
        setFieldError(
          joinSmsPhoneInput,
          joinSmsPhoneError,
          'Enter a valid 10-digit US mobile phone number to enable weekly SMS alerts.'
        );
        joinSmsPhoneInput.focus();
        showBanner(joinStatus, 'error', 'Please enter a valid 10-digit mobile phone number for weekly SMS alerts.');
        return;
      }
      setFieldError(joinSmsPhoneInput, joinSmsPhoneError, '');

      var tsInput = joinForm.querySelector('input[name="cf-turnstile-response"]');
      var turnstileToken = tsInput ? tsInput.value.trim() : '';

      joinBtn.disabled = true;
      joinBtn.textContent = 'Subscribing...';

      try {
        var res = await fetch('/api/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            email: email,
            firstName: firstName,
            source: joinSourceInput ? joinSourceInput.value.trim() : 'join_page',
            smsPhone: smsNewsletterConsent ? smsPhone : '',
            smsNewsletterConsent: smsNewsletterConsent,
            website: joinForm.elements.namedItem('website') ? joinForm.elements.namedItem('website').value.trim() : '',
            'cf-turnstile-response': turnstileToken,
          }),
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) {
          showBanner(joinStatus, 'error', data.error || 'Could not subscribe right now. Please try again.');
          if (window.turnstile) window.turnstile.reset();
          return;
        }

        joinForm.style.display = 'none';
        joinStatus.className = 'status-banner success';
        joinStatus.innerHTML = '';

        var h = document.createElement('p');
        h.style.cssText = 'font-family:var(--sentinel-font-serif);font-size:1.3rem;font-weight:800;margin:0 0 6px;';
        h.textContent = firstName ? 'You are on the list, ' + firstName + '.' : 'You are on the list.';
        joinStatus.appendChild(h);

        var p = document.createElement('p');
        p.style.margin = '0';
        p.textContent =
          'We added ' +
          email +
          ' for Thursday\'s edition' +
          (smsNewsletterConsent ? ' (with weekly SMS alerts enabled)' : '') +
          '. Watch your inbox for a welcome note.';
        try {
          localStorage.setItem('sentinel_subscribed_v1', '1');
        } catch (_e) {}
        joinStatus.appendChild(p);

        var links = document.createElement('div');
        links.style.cssText = 'margin-top:14px;display:flex;flex-wrap:wrap;gap:16px;font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;';

        var prefLink = document.createElement('a');
        prefLink.href = '/preferences?email=' + encodeURIComponent(email);
        prefLink.textContent = 'Choose your event categories';

        var issueLink = document.createElement('a');
        issueLink.href = '/issues/issue-001';
        issueLink.textContent = 'Read Issue 1';

        links.appendChild(prefLink);
        links.appendChild(issueLink);
        joinStatus.appendChild(links);
      } catch (_err) {
        showBanner(joinStatus, 'error', 'Network error while subscribing. Please try again.');
      } finally {
        joinBtn.disabled = false;
        joinBtn.textContent = "Send me Thursday's edition";
      }
    });
  }
})();
