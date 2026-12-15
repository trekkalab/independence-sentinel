/**
 * The Independence Sentinel — Weekly Auto-Updating & Auto-Scrolling "All Weekend" Carousel
 *
 * Filters live approved D1 events (/api/events) to THIS COMING WEEKEND (Thu–Mon in
 * America/Chicago, rolling forward automatically every week), and gently auto-scrolls
 * card-by-card through them with smooth scroll-snap, Prev/Next controls, and automatic
 * pause on hover, touch, focus, or prefers-reduced-motion. Zero layout shift (CLS = 0).
 */
(function () {
  'use strict'

  var section = document.getElementById('weekend-picks')
  if (!section) return

  var grid = section.querySelector('.cards-grid')
  var kicker = section.querySelector('.kicker-rule')
  if (!grid) return

  var CATEGORY_LABELS = {
    'arts-culture': 'Arts',
    'food-markets': 'Dining & Markets',
    family: 'Family',
    outdoors: 'Outdoors',
    community: 'Civic',
    music: 'Music',
    history: 'Historic',
    schools: 'Schools',
  }

  var AUTO_SCROLL_MS = 4500
  var pool = []
  var activeIdx = 0
  var timer = null
  var paused = false
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  function getUpcomingWeekendWindow() {
    var now = new Date()
    var chicagoIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
    var parts = chicagoIso.split('-').map(Number)
    var base = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 18, 0, 0))
    var dow = base.getUTCDay() // 0=Sun..6=Sat
    // Window covers Thursday through Monday of the upcoming weekend (or current weekend on Fri/Sat/Sun)
    var daysToThu = dow === 0 ? -3 : dow === 6 ? -2 : dow === 5 ? -1 : (4 - dow)
    var thu = new Date(base.getTime() + daysToThu * 86400000)
    var sun = new Date(thu.getTime() + 3 * 86400000)
    var mon = new Date(thu.getTime() + 4 * 86400000)

    var fmtIso = function (dt) {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(dt)
    }
    var fmtMonthDay = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric' })
    var fmtDayYear = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', day: 'numeric', year: 'numeric' })
    var fmtFull = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' })
    var sameMonth = thu.getUTCMonth() === sun.getUTCMonth()
    var range = sameMonth
      ? fmtMonthDay.format(thu) + ' to ' + fmtDayYear.format(sun)
      : fmtMonthDay.format(thu) + ' to ' + fmtFull.format(sun)

    return {
      startIso: fmtIso(thu),
      endIso: fmtIso(mon),
      label: 'All Weekend · ' + range,
    }
  }

  function injectCarouselStyles() {
    if (document.getElementById('sentinel-weekend-carousel-css')) return
    var st = document.createElement('style')
    st.id = 'sentinel-weekend-carousel-css'
    st.textContent =
      '#weekend-picks .cards-grid.is-carousel {' +
      '  display: flex;' +
      '  flex-wrap: nowrap;' +
      '  gap: 18px;' +
      '  overflow-x: auto;' +
      '  scroll-snap-type: x mandatory;' +
      '  scroll-behavior: smooth;' +
      '  -webkit-overflow-scrolling: touch;' +
      '  padding-bottom: 6px;' +
      '  scrollbar-width: thin;' +
      '}' +
      '#weekend-picks .cards-grid.is-carousel .event-card {' +
      '  flex: 0 0 86%;' +
      '  scroll-snap-align: start;' +
      '}' +
      '@media (min-width: 640px) {' +
      '  #weekend-picks .cards-grid.is-carousel .event-card { flex: 0 0 calc((100% - 18px) / 2); }' +
      '}' +
      '@media (min-width: 1024px) {' +
      '  #weekend-picks .cards-grid.is-carousel .event-card { flex: 0 0 calc((100% - 36px) / 3); }' +
      '}'
    document.head.appendChild(st)
  }

  function buildCard(ev) {
    var article = document.createElement('article')
    article.className = 'event-card'
    var detailPath = '/events/' + encodeURIComponent(ev.slug)
    var fullUrl = 'https://independencesentinel.com' + detailPath
    var isFree = /^free\b/i.test(String(ev.price || '').trim())
    var catLabel = CATEGORY_LABELS[ev.category_slug] || 'Community'
    var fallbackSrc = '/images/fallbacks/' + (ev.category_slug || 'default') + '.svg'

    var mediaLink = document.createElement('a')
    mediaLink.className = 'card-media'
    mediaLink.href = detailPath
    var img = document.createElement('img')
    img.src = ev.image_url || fallbackSrc
    img.alt = (ev.title || 'Local event') + ' at ' + (ev.venue || 'Independence, MO')
    img.width = 800
    img.height = 450
    img.loading = 'lazy'
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.setAttribute('data-fallback-cat', ev.category_slug || 'default')
    mediaLink.appendChild(img)
    article.appendChild(mediaLink)

    var strip = document.createElement('div')
    strip.className = 'card-strip'
    var timeSpan = document.createElement('span')
    timeSpan.className = 'card-time'
    timeSpan.textContent = ev.date_display || ev.start_date || 'This Weekend'
    var tagsSpan = document.createElement('span')
    tagsSpan.className = 'card-tags'
    if (isFree) {
      var freeBadge = document.createElement('span')
      freeBadge.className = 'badge-free'
      freeBadge.textContent = 'Free'
      tagsSpan.appendChild(freeBadge)
    }
    var catSpan = document.createElement('span')
    catSpan.className = 'card-cat'
    catSpan.textContent = catLabel
    tagsSpan.appendChild(catSpan)
    strip.appendChild(timeSpan)
    strip.appendChild(tagsSpan)
    article.appendChild(strip)

    var body = document.createElement('div')
    body.className = 'card-body'
    var h3 = document.createElement('h3')
    h3.className = 'card-title'
    var aTitle = document.createElement('a')
    aTitle.href = detailPath
    aTitle.textContent = ev.title || 'Local Event'
    h3.appendChild(aTitle)
    body.appendChild(h3)

    var venue = document.createElement('div')
    venue.className = 'card-venue'
    venue.textContent = ev.venue || 'Independence, MO'
    body.appendChild(venue)

    var takeText = ev.sentinel_take || ev.description || ''
    if (takeText) {
      var pTake = document.createElement('p')
      pTake.className = 'card-take'
      if (ev.sentinel_take) {
        var lbl = document.createElement('span')
        lbl.className = 'card-take-label'
        lbl.textContent = "The Sentinel's Take"
        pTake.appendChild(lbl)
      }
      pTake.appendChild(document.createTextNode(takeText.slice(0, 180)))
      body.appendChild(pTake)
    }
    article.appendChild(body)

    var foot = document.createElement('div')
    foot.className = 'card-foot'
    var priceSpan = document.createElement('span')
    priceSpan.textContent = ev.price || 'Confirm with venue'
    var acts = document.createElement('span')
    acts.className = 'card-foot-actions'

    var shareBtn = document.createElement('button')
    shareBtn.type = 'button'
    shareBtn.className = 'card-share-btn'
    shareBtn.textContent = 'Share'
    shareBtn.setAttribute('data-share-btn', '1')
    shareBtn.setAttribute('data-share-url', fullUrl)
    shareBtn.setAttribute('data-share-title', ev.title || '')
    shareBtn.setAttribute('data-share-text', (ev.title || '') + ' — ' + (ev.date_display || '') + ' at ' + (ev.venue || ''))
    acts.appendChild(shareBtn)

    var detLink = document.createElement('a')
    detLink.href = detailPath
    detLink.textContent = 'Details \u2192'
    acts.appendChild(detLink)

    foot.appendChild(priceSpan)
    foot.appendChild(acts)
    article.appendChild(foot)
    return article
  }

  var controlsBar = document.getElementById('weekend-carousel-controls')
  var statusLabel = document.getElementById('weekend-carousel-status')
  var prevBtn = document.getElementById('weekend-prev')
  var nextBtn = document.getElementById('weekend-next')

  function getVisibleCount() {
    if (window.innerWidth >= 1024) return 3
    if (window.innerWidth >= 640) return 2
    return 1
  }

  function updateStatus() {
    if (!statusLabel || pool.length === 0) return
    var vis = Math.min(getVisibleCount(), pool.length)
    var from = Math.min(pool.length, activeIdx + 1)
    var to = Math.min(pool.length, activeIdx + vis)
    statusLabel.textContent = 'This Weekend: ' + from + '\u2013' + to + ' of ' + pool.length + ' events'
  }

  function scrollToIndex(idx) {
    var cards = grid.querySelectorAll('.event-card')
    if (!cards.length) return
    var maxStart = Math.max(0, cards.length - getVisibleCount())
    if (idx > maxStart) idx = 0
    if (idx < 0) idx = maxStart
    activeIdx = idx
    var target = cards[activeIdx]
    if (target) {
      grid.scrollTo({ left: target.offsetLeft - grid.offsetLeft, behavior: reduceMotion ? 'auto' : 'smooth' })
    }
    updateStatus()
  }

  function startAutoScroll() {
    if (reduceMotion || pool.length <= 1) return
    stopAutoScroll()
    timer = window.setInterval(function () {
      if (!paused) {
        scrollToIndex(activeIdx + 1)
      }
    }, AUTO_SCROLL_MS)
  }

  function stopAutoScroll() {
    if (timer) {
      window.clearInterval(timer)
      timer = null
    }
  }

  section.addEventListener('mouseenter', function () { paused = true })
  section.addEventListener('mouseleave', function () { paused = false })
  section.addEventListener('touchstart', function () { paused = true }, { passive: true })
  section.addEventListener('touchend', function () {
    window.setTimeout(function () { paused = false }, 5000)
  }, { passive: true })
  section.addEventListener('focusin', function () { paused = true })
  section.addEventListener('focusout', function () { paused = false })

  if (prevBtn) {
    prevBtn.addEventListener('click', function () {
      scrollToIndex(activeIdx - 1)
      startAutoScroll()
    })
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', function () {
      scrollToIndex(activeIdx + 1)
      startAutoScroll()
    })
  }

  var win = getUpcomingWeekendWindow()
  if (kicker) {
    kicker.textContent = win.label
  }

  fetch('/api/events')
    .then(function (r) { return r.ok ? r.json() : null })
    .then(function (data) {
      var events = ((data && data.events) || []).filter(function (ev) { return !ev.age_restricted })
      // Prefer this coming weekend's events (Thu–Mon); fall back to nearest upcoming if < 3
      var thisWeekend = events.filter(function (ev) {
        var d = String(ev.start_date || '').slice(0, 10)
        return d >= win.startIso && d <= win.endIso
      })
      pool = thisWeekend.length >= 3 ? thisWeekend : events.slice(0, 12)
      if (pool.length === 0) return

      injectCarouselStyles()
      grid.classList.add('is-carousel')
      grid.innerHTML = ''
      pool.forEach(function (ev) {
        grid.appendChild(buildCard(ev))
      })
      if (controlsBar && pool.length > 1) {
        controlsBar.hidden = false
      }
      updateStatus()
      startAutoScroll()
    })
    .catch(function () {})
})()
