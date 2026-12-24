/**
 * The Independence Sentinel | Google-Safe Conversion Prompt
 *   - Desktop (>= 768px): Exit-intent modal on cursor leaving top viewport (after >= 8s)
 *   - Mobile  (<  768px): Compact Google-safe bottom slide-up bar (<16% height, never blocks content)
 *                         triggered after scrolling 40% or spending 15s on the page
 *   - Respects 14-day dismissal cooldown & permanently hides once subscribed
 *   - 100% CSP-compliant (zero inline script, zero eval)
 */
(function () {
  var path = (window.location.pathname || '/').toLowerCase();
  if (
    path.indexOf('/join') === 0 ||
    path.indexOf('/editor') === 0 ||
    path.indexOf('/admin') === 0 ||
    path.indexOf('/preferences') === 0 ||
    path.indexOf('/submit') === 0 ||
    path.indexOf('/unsubscribe') === 0
  ) {
    return;
  }

  var SUB_KEY = 'sentinel_subscribed_v1';
  var DISMISS_KEY = 'sentinel_prompt_dismissed_until';
  var COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

  try {
    if (localStorage.getItem(SUB_KEY) === '1') return;
    var until = parseInt(localStorage.getItem(DISMISS_KEY) || '0', 10);
    if (until && Date.now() < until) return;
  } catch (_e) {}

  var shown = false;
  var pageLoadedAt = Date.now();

  function dismissFor14Days() {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + COOLDOWN_MS));
    } catch (_e) {}
  }

  function injectStyles() {
    if (document.getElementById('sentinel-prompt-css')) return;
    var css = [
      '.sp-backdrop{position:fixed;inset:0;z-index:9990;background:rgba(24,21,18,0.68);display:flex;align-items:center;justify-content:center;padding:18px;animation:spFade .2s ease}',
      '.sp-modal{width:100%;max-width:460px;background:#faf6ee;border:2px solid #181512;border-top:5px solid #8b6b2e;box-shadow:0 24px 60px rgba(0,0,0,0.38);padding:26px 24px 22px;position:relative;color:#181512;font-family:var(--sentinel-font-serif,Georgia,serif)}',
      '.sp-close{position:absolute;top:10px;right:12px;background:transparent;border:none;font-size:22px;line-height:1;color:#575046;cursor:pointer;padding:4px 8px}',
      '.sp-close:hover{color:#181512}',
      '.sp-kicker{font-family:var(--sentinel-font-sans,sans-serif);font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:#5f4718;margin-bottom:6px}',
      '.sp-modal h2{margin:0 0 10px;font-size:1.55rem;line-height:1.18;font-weight:800;color:#181512}',
      '.sp-modal p{margin:0 0 18px;font-family:var(--sentinel-font-sans,sans-serif);font-size:14px;line-height:1.55;color:#3d372f}',
      '.sp-cta{display:inline-block;width:100%;text-align:center;background:#181512;color:#f7f1e6;border:1.5px solid #181512;padding:13px 18px;font-family:var(--sentinel-font-sans,sans-serif);font-size:12px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;text-decoration:none;cursor:pointer}',
      '.sp-cta:hover{background:#5f4718;border-color:#5f4718;color:#fffdf8}',
      '.sp-later{display:block;width:100%;margin-top:10px;background:transparent;border:none;font-family:var(--sentinel-font-sans,sans-serif);font-size:12px;font-weight:700;color:#575046;cursor:pointer;padding:6px;text-decoration:underline}',
      '.sp-bar{position:fixed;left:0;right:0;bottom:0;z-index:9980;background:#181512;color:#faf6ee;border-top:2px solid #b08a3e;padding:11px 12px;box-shadow:0 -8px 26px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:space-between;gap:10px;font-family:var(--sentinel-font-sans,sans-serif);animation:spSlide .25s ease}',
      '.sp-bar-copy{min-width:0;flex:1 1 auto}',
      '.sp-bar-title{font-size:12.5px;font-weight:800;line-height:1.25;color:#faf6ee}',
      '.sp-bar-sub{font-size:11px;line-height:1.3;color:#d6cab5;margin-top:2px}',
      '.sp-bar-btn{flex:0 0 auto;background:#b08a3e;color:#181512;border:none;padding:9px 12px;font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;text-decoration:none;white-space:nowrap}',
      '.sp-bar-x{flex:0 0 auto;background:transparent;border:none;color:#d6cab5;font-size:20px;line-height:1;padding:4px 6px;cursor:pointer}',
      '@keyframes spFade{from{opacity:0}to{opacity:1}}',
      '@keyframes spSlide{from{transform:translateY(100%)}to{transform:translateY(0)}}',
    ].join('');
    var style = document.createElement('style');
    style.id = 'sentinel-prompt-css';
    style.textContent = css;
    document.head.appendChild(style);
  }

  function getTargetHref() {
    var inlineSec = document.getElementById('event-subscribe');
    return inlineSec ? '#event-subscribe' : '/join';
  }

  function trackPrompt(name) {
    if (typeof window.clarity === 'function') {
      try {
        window.clarity('event', name);
      } catch (_e) {}
    }
  }

  function showDesktopExitModal() {
    if (shown) return;
    shown = true;
    injectStyles();
    trackPrompt('desktop_exit_intent_shown');

    var backdrop = document.createElement('div');
    backdrop.className = 'sp-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'sp-modal-title');

    var modal = document.createElement('div');
    modal.className = 'sp-modal';

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sp-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';

    var kicker = document.createElement('div');
    kicker.className = 'sp-kicker';
    kicker.textContent = 'The Independence Sentinel · Free Weekly';

    var title = document.createElement('h2');
    title.id = 'sp-modal-title';
    title.textContent = 'Don’t miss next weekend in Independence.';

    var body = document.createElement('p');
    body.textContent =
      'Every Thursday morning we send one short, verified list of the best local events across Independence and Eastern Jackson County. Free forever, unsubscribe in one click.';

    var href = getTargetHref();
    var cta = document.createElement('a');
    cta.className = 'sp-cta';
    cta.href = href;
    cta.textContent = 'Get Thursday’s Free List →';

    var later = document.createElement('button');
    later.type = 'button';
    later.className = 'sp-later';
    later.textContent = 'No thanks, maybe later';

    function close() {
      dismissFor14Days();
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      document.removeEventListener('keydown', onKey);
    }

    function onKey(e) {
      if (e.key === 'Escape') close();
    }

    closeBtn.addEventListener('click', close);
    later.addEventListener('click', close);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) close();
    });
    cta.addEventListener('click', function () {
      trackPrompt('desktop_exit_intent_click');
      if (href === '#event-subscribe') {
        close();
        var inp = document.getElementById('ev-inline-email');
        if (inp) {
          setTimeout(function () {
            inp.focus();
          }, 250);
        }
      }
    });

    document.addEventListener('keydown', onKey);
    modal.appendChild(closeBtn);
    modal.appendChild(kicker);
    modal.appendChild(title);
    modal.appendChild(body);
    modal.appendChild(cta);
    modal.appendChild(later);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
  }

  function showMobileSlideUpBar() {
    if (shown) return;
    shown = true;
    injectStyles();
    trackPrompt('mobile_slideup_bar_shown');

    var bar = document.createElement('aside');
    bar.className = 'sp-bar';
    bar.setAttribute('aria-label', 'Subscribe to Thursday weekend guide');

    var copy = document.createElement('div');
    copy.className = 'sp-bar-copy';
    var t = document.createElement('div');
    t.className = 'sp-bar-title';
    t.textContent = 'Free Thursday Independence Guide';
    var s = document.createElement('div');
    s.className = 'sp-bar-sub';
    s.textContent = 'Verified weekend picks · 1 email/week';
    copy.appendChild(t);
    copy.appendChild(s);

    var href = getTargetHref();
    var btn = document.createElement('a');
    btn.className = 'sp-bar-btn';
    btn.href = href;
    btn.textContent = 'Subscribe';

    var x = document.createElement('button');
    x.type = 'button';
    x.className = 'sp-bar-x';
    x.setAttribute('aria-label', 'Dismiss');
    x.textContent = '×';

    function close() {
      dismissFor14Days();
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    }

    x.addEventListener('click', close);
    btn.addEventListener('click', function () {
      trackPrompt('mobile_slideup_bar_click');
      if (href === '#event-subscribe') {
        close();
        var inp = document.getElementById('ev-inline-email');
        if (inp) {
          setTimeout(function () {
            inp.focus();
          }, 250);
        }
      }
    });

    bar.appendChild(copy);
    bar.appendChild(btn);
    bar.appendChild(x);
    document.body.appendChild(bar);
  }

  // Desktop: exit-intent when cursor leaves top viewport edge after 8s
  if (window.innerWidth >= 768) {
    document.addEventListener('mouseout', function (e) {
      if (shown) return;
      if (Date.now() - pageLoadedAt < 8000) return;
      if (e.clientY <= 4 && !e.relatedTarget && !e.toElement) {
        showDesktopExitModal();
      }
    });
  } else {
    // Mobile: Google-safe compact bottom bar after 40% scroll or 15 seconds
    var timer = setTimeout(function () {
      showMobileSlideUpBar();
    }, 15000);

    var onScroll = function () {
      if (shown) {
        window.removeEventListener('scroll', onScroll);
        return;
      }
      var doc = document.documentElement;
      var maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      if (window.scrollY / maxScroll >= 0.4) {
        clearTimeout(timer);
        window.removeEventListener('scroll', onScroll);
        showMobileSlideUpBar();
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
  }
})();
