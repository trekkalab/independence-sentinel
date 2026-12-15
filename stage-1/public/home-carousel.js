/**
 * The Independence Sentinel — Weekly Auto-Updating & Cycling "All Weekend" Carousel
 *
 * Keeps the homepage #weekend-picks section fresh every week automatically from live D1
 * (/api/events), cycles smoothly 3 cards at a time with Prev/Next controls, and pauses
 * on hover/focus or prefers-reduced-motion. Zero layout shift (CLS = 0).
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

  var PAGE_SIZE = 3
  var INTERVAL_MS = 9000
  var pool = []
  var pageIdx = 0
  var timer = null
  var paused = false
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  function getUpcomingWeekendLabel() {
    var now = new Date()
    var chicagoIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
    // Keep Sample Issue No. 1 label through Dec 20, 2026; roll automatically every week after
    if (chicagoIso <= '2026-12-20') {
      return 'All Weekend · December 17 to 20, 2026'
    }
    var parts = chicagoIso.split('-').map(Number)
    var base = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 18, 0, 0))
    var dow = base.getUTCDay() // 0=Sun..6=Sat
    var daysToFri = dow === 0 ? -2 : (5 - dow)
    var fri = new Date(base.getTime() + daysToFri * 86400000)
    var sun = new Date(fri.getTime() + 2 * 86400000)
    var fmtMonthDay = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric' })
    var fmtDayYear = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', day: 'numeric', year: 'numeric' })
    var fmtFull = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' })
    var sameMonth = fri.getUTCMonth() === sun.getUTCMonth()
    var range = sameMonth
      ? fmtMonthDay.format(fri) + ' to ' + fmtDayYear.format(sun)
      : fmtMonthDay.format(fri) + ' to ' + fmtFull.format(sun)
    return 'All Weekend · ' + range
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
    timeSpan.textContent = ev.date_display || ev.start_date || 'Upcoming'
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

  function renderPage() {
    if (pool.length === 0) return
    var totalPages = Math.max(1, Math.ceil(pool.length / PAGE_SIZE))
    pageIdx = ((pageIdx % totalPages) + totalPages) % totalPages
    var start = pageIdx * PAGE_SIZE
    var slice = []
    for (var i = 0; i < Math.min(PAGE_SIZE, pool.length); i++) {
      slice.push(pool[(start + i) % pool.length])
    }
    grid.innerHTML = ''
    slice.forEach(function (ev) {
      grid.appendChild(buildCard(ev))
    })
    if (statusLabel) {
      var from = start + 1
      var to = Math.min(pool.length, start + slice.length)
      statusLabel.textContent = 'Showing ' + from + '\u2013' + to + ' of ' + pool.length + ' upcoming events'
    }
  }

  function startAutoCycle() {
    if (reduceMotion || pool.length <= PAGE_SIZE) return
    stopAutoCycle()
    timer = window.setInterval(function () {
      if (!paused) {
        pageIdx++
        renderPage()
      }
    }, INTERVAL_MS)
  }

  function stopAutoCycle() {
    if (timer) {
      window.clearInterval(timer)
      timer = null
    }
  }

  section.addEventListener('mouseenter', function () { paused = true })
  section.addEventListener('mouseleave', function () { paused = false })
  section.addEventListener('focusin', function () { paused = true })
  section.addEventListener('focusout', function () { paused = false })

  if (prevBtn) {
    prevBtn.addEventListener('click', function () {
      pageIdx--
      renderPage()
      startAutoCycle()
    })
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', function () {
      pageIdx++
      renderPage()
      startAutoCycle()
    })
  }

  if (kicker) {
    kicker.textContent = getUpcomingWeekendLabel()
  }

  fetch('/api/events')
    .then(function (r) { return r.ok ? r.json() : null })
    .then(function (data) {
      var events = (data && data.events) || []
      // Keep non-21+ upcoming approved events for the homepage broadsheet carousel
      pool = events.filter(function (ev) { return !ev.age_restricted })
      if (pool.length > PAGE_SIZE && controlsBar) {
        controlsBar.hidden = false
        renderPage()
        startAutoCycle()
      }
    })
    .catch(function () {})
})()
