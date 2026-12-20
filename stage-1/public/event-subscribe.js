/**
 * CSP-safe inline 1-field Thursday newsletter signup handler for /events/<slug> pages.
 * Works progressively with POST /api/subscribe + Cloudflare Turnstile.
 */
(function () {
  var form = document.getElementById('event-inline-subscribe-form');
  if (!form) return;

  var emailInput = document.getElementById('ev-inline-email');
  var submitBtn = document.getElementById('ev-inline-submit');
  var statusEl = document.getElementById('ev-inline-status');

  function setStatus(type, msg) {
    if (!statusEl) return;
    statusEl.hidden = false;
    statusEl.className = 'inline-signup-status ' + (type === 'ok' ? 'is-ok' : 'is-err');
    statusEl.textContent = msg;
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var email = emailInput ? emailInput.value.trim() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStatus('err', 'Please enter a valid email address.');
      if (emailInput) emailInput.focus();
      return;
    }

    var tsInput = form.querySelector('input[name="cf-turnstile-response"]');
    var turnstileToken = tsInput ? tsInput.value.trim() : '';
    var hpInput = form.querySelector('input[name="website"]');
    var honeypot = hpInput ? hpInput.value : '';

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Adding you...';
    }
    if (statusEl) statusEl.hidden = true;

    try {
      var res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          email: email,
          source: 'event_page',
          website: honeypot,
          'cf-turnstile-response': turnstileToken,
        }),
      });
      var data = await res.json().catch(function () {
        return {};
      });

      if (!res.ok || !data.ok) {
        setStatus('err', data.error || 'Could not complete signup right now. Please try again.');
        if (window.turnstile) {
          try {
            window.turnstile.reset();
          } catch (_err) {}
        }
        return;
      }

      try {
        localStorage.setItem('sentinel_subscribed_v1', '1');
      } catch (_err) {}

      if (typeof window.clarity === 'function') {
        try {
          window.clarity('event', 'event_page_inline_subscribe');
        } catch (_err) {}
      }

      form.hidden = true;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'inline-signup-status is-ok';
        statusEl.textContent = '';

        var heading = document.createElement('strong');
        heading.textContent = "You're on Thursday's list! ";
        statusEl.appendChild(heading);

        var detail = document.createTextNode(
          'Watch ' + email + ' for a quick welcome note. '
        );
        statusEl.appendChild(detail);

        var links = document.createElement('div');
        links.className = 'inline-signup-links';

        var prefLink = document.createElement('a');
        prefLink.href = '/preferences?email=' + encodeURIComponent(email);
        prefLink.textContent = 'Pick your city & categories →';

        var issueLink = document.createElement('a');
        issueLink.href = '/issues/issue-001';
        issueLink.textContent = 'Read Issue 1 →';

        links.appendChild(prefLink);
        links.appendChild(issueLink);
        statusEl.appendChild(links);
      }
    } catch (_err) {
      setStatus('err', 'Network error while subscribing. Please try again.');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Send Me Thursday's List →";
      }
    }
  });
})();
