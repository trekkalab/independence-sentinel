/**
 * The Independence Sentinel — Public Community Events Board (/events)
 * Day-grouped rendering, timeframe pills, mobile-swipeable category chips,
 * FREE badges, Google Maps directions, and one-tap .ics calendar downloads.
 */
(function () {
  'use strict'

  var CATEGORY_LABELS = {
    'arts-culture': 'Arts & Performances',
    'food-markets': 'Dining, Coffee & Markets',
    family: 'Family & Kids',
    outdoors: 'Parks & Outdoors',
    community: 'Civic & Community',
    music: 'Live Music & Evenings',
    history: 'Historic Sites & Tours',
    schools: 'High School Events',
  }

  var board = document.getElementById('events-board')
  var countEl = document.getElementById('events-count')
  var emptyEl = document.getElementById('events-empty')
  var searchInput = document.getElementById('events-search')
  var featuredOnly = document.getElementById('featured-only')
  var chips = Array.prototype.slice.call(document.querySelectorAll('.cat-chip'))
  var timeBtns = Array.prototype.slice.call(document.querySelectorAll('.time-pill'))

  if (!board) return

  var allEvents = []
  var activeCategory = ''
  var activeTimeframe = 'all'

  function isFreePrice(price) {
    return /^free\b/i.test(String(price || '').trim())
  }

  function formatDayHeading(isoDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate || '')) return 'Upcoming'
    var parts = isoDate.split('-').map(Number)
    var d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0))
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    }).format(d)
  }

  function matchesTimeframe(isoDate) {
    if (activeTimeframe === 'all') return true
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate || '')) return true
    var now = new Date()
    var todayIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
    var evTime = Date.parse(isoDate + 'T12:00:00Z')
    var todayTime = Date.parse(todayIso + 'T12:00:00Z')
    var diffDays = Math.round((evTime - todayTime) / 86400000)

    if (activeTimeframe === 'week') {
      return diffDays >= -1 && diffDays <= 7
    }
    if (activeTimeframe === 'weekend') {
      // Upcoming Fri/Sat/Sun (or Thu-Sun window within the next 6 days)
      var evDow = new Date(evTime).getUTCDay() // 0=Sun, 4=Thu, 5=Fri, 6=Sat
      return diffDays >= -1 && diffDays <= 6 && (evDow === 0 || evDow >= 4)
    }
    return true
  }

  function buildIcsDataUrl(ev) {
    var cleanDate = String(ev.start_date || '').replace(/-/g, '')
    if (!/^\d{8}$/.test(cleanDate)) return null
    var dtStart = cleanDate
    var nextDayDate = new Date(Date.parse(ev.start_date + 'T12:00:00Z') + 86400000)
    var dtEnd = nextDayDate.toISOString().slice(0, 10).replace(/-/g, '')
    var escIcs = function (s) {
      return String(s || '')
        .replace(/\\/g, '\\\\')
        .replace(/\n/g, '\\n')
        .replace(/,/g, '\\,')
        .replace(/;/g, '\\;')
    }
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//The Independence Sentinel//Weekend Guide//EN',
      'BEGIN:VEVENT',
      'UID:' + escIcs(ev.id || ev.slug) + '@independencesentinel.com',
      'DTSTART;VALUE=DATE:' + dtStart,
      'DTEND;VALUE=DATE:' + dtEnd,
      'SUMMARY:' + escIcs(ev.title),
      'LOCATION:' + escIcs((ev.venue || '') + ', Independence, MO'),
      'DESCRIPTION:' +
        escIcs(
          [
            ev.date_display ? 'Time: ' + ev.date_display : '',
            ev.price ? 'Admission: ' + ev.price : '',
            ev.sentinel_take || ev.description || '',
            ev.verify_url ? 'Details: ' + ev.verify_url : '',
          ]
            .filter(Boolean)
            .join('\n')
        ),
      ev.verify_url ? 'URL:' + ev.verify_url : '',
      'END:VEVENT',
      'END:VCALENDAR',
    ].filter(Boolean)
    return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(lines.join('\r\n'))
  }

  function renderSkeletons() {
    board.innerHTML = ''
    var grid = document.createElement('div')
    grid.className = 'cards-grid'
    for (var i = 0; i < 6; i++) {
      var sk = document.createElement('div')
      sk.className = 'skeleton-card'
      sk.setAttribute('aria-hidden', 'true')
      sk.innerHTML =
        '<div class="skel-bar short"></div>' +
        '<div class="skel-bar title"></div>' +
        '<div class="skel-bar sub"></div>' +
        '<div class="skel-bar body"></div>' +
        '<div class="skel-bar short"></div>'
      grid.appendChild(sk)
    }
    board.appendChild(grid)
  }

  function renderCard(ev) {
    var card = document.createElement('article')
    card.className = 'event-card' + (ev.featured_in_newsletter ? ' is-featured' : '')

    if (ev.image_url) {
      var media = document.createElement('div')
      media.className = 'card-media'
      var img = document.createElement('img')
      img.src = ev.image_url
      img.alt = (ev.title || 'Independence event') + (ev.venue ? ' at ' + ev.venue : '')
      img.loading = 'lazy'
      img.decoding = 'async'
      img.referrerPolicy = 'no-referrer'
      img.addEventListener('error', function () {
        if (media.parentNode) media.parentNode.removeChild(media)
      })
      media.appendChild(img)
      card.appendChild(media)
    }

    var strip = document.createElement('div')
    strip.className = 'card-strip'

    var timeEl = document.createElement('span')
    timeEl.className = 'card-time'
    timeEl.textContent = ev.date_display || ev.start_date
    strip.appendChild(timeEl)

    var tags = document.createElement('span')
    tags.className = 'card-tags'

    if (isFreePrice(ev.price)) {
      var freeBadge = document.createElement('span')
      freeBadge.className = 'badge-free'
      freeBadge.textContent = 'Free'
      tags.appendChild(freeBadge)
    }

    if (ev.featured_in_newsletter) {
      var pickBadge = document.createElement('span')
      pickBadge.className = 'card-pick'
      pickBadge.textContent = "Thursday's Pick"
      tags.appendChild(pickBadge)
    }

    var catBadge = document.createElement('span')
    catBadge.className = 'card-cat'
    catBadge.textContent = CATEGORY_LABELS[ev.category_slug] || ev.category_slug
    tags.appendChild(catBadge)

    strip.appendChild(tags)
    card.appendChild(strip)

    var body = document.createElement('div')
    body.className = 'card-body'

    var title = document.createElement('h3')
    title.className = 'card-title'
    title.textContent = ev.title
    body.appendChild(title)

    var venue = document.createElement('div')
    venue.className = 'card-venue'
    venue.textContent = ev.venue
    body.appendChild(venue)

    if (ev.sentinel_take) {
      var take = document.createElement('p')
      take.className = 'card-take'
      var lbl = document.createElement('span')
      lbl.className = 'card-take-label'
      lbl.textContent = "The Sentinel's Take"
      take.appendChild(lbl)
      take.appendChild(document.createTextNode(' ' + ev.sentinel_take))
      body.appendChild(take)
    } else if (ev.description) {
      var desc = document.createElement('p')
      desc.className = 'card-desc'
      desc.textContent = ev.description
      body.appendChild(desc)
    }

    card.appendChild(body)

    var foot = document.createElement('div')
    foot.className = 'card-foot'

    var priceSpan = document.createElement('span')
    priceSpan.textContent = ev.price || 'Confirm with venue'
    foot.appendChild(priceSpan)

    var actions = document.createElement('span')
    actions.className = 'card-actions'

    var icsHref = buildIcsDataUrl(ev)
    if (icsHref) {
      var icsLink = document.createElement('a')
      icsLink.href = icsHref
      icsLink.download = (ev.slug || 'event') + '.ics'
      icsLink.textContent = '+ Calendar'
      actions.appendChild(icsLink)
    }

    if (ev.venue) {
      var dirLink = document.createElement('a')
      dirLink.href =
        'https://maps.google.com/?q=' + encodeURIComponent(ev.venue + ', Independence, MO')
      dirLink.target = '_blank'
      dirLink.rel = 'noopener noreferrer'
      dirLink.textContent = 'Directions'
      actions.appendChild(dirLink)
    }

    if (ev.verify_url) {
      var link = document.createElement('a')
      link.href = ev.verify_url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = 'Details \u2192'
      actions.appendChild(link)
    }

    foot.appendChild(actions)
    card.appendChild(foot)
    return card
  }

  function render() {
    var query = ((searchInput && searchInput.value) || '').trim().toLowerCase()
    var onlyFeatured = Boolean(featuredOnly && featuredOnly.checked)

    var filtered = allEvents.filter(function (ev) {
      if (activeCategory && ev.category_slug !== activeCategory) return false
      if (onlyFeatured && !ev.featured_in_newsletter) return false
      if (!matchesTimeframe(ev.start_date)) return false
      if (query) {
        var haystack = [ev.title, ev.venue, ev.description, ev.sentinel_take, ev.date_display]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (haystack.indexOf(query) === -1) return false
      }
      return true
    })

    if (countEl) {
      countEl.textContent =
        filtered.length +
        (filtered.length === 1 ? ' verified event' : ' verified events') +
        (activeCategory ? ' in ' + (CATEGORY_LABELS[activeCategory] || activeCategory) : '')
    }

    board.innerHTML = ''
    if (filtered.length === 0) {
      if (emptyEl) emptyEl.hidden = false
      return
    }
    if (emptyEl) emptyEl.hidden = true

    // Group events by start_date with printed day headers
    var groups = []
    var groupMap = {}
    filtered.forEach(function (ev) {
      var key = ev.start_date || 'upcoming'
      if (!groupMap[key]) {
        groupMap[key] = { key: key, items: [] }
        groups.push(groupMap[key])
      }
      groupMap[key].items.push(ev)
    })

    groups.forEach(function (g) {
      var section = document.createElement('section')
      section.className = 'day-section'

      var heading = document.createElement('h2')
      heading.className = 'day-heading'
      heading.textContent = formatDayHeading(g.key)

      var badge = document.createElement('span')
      badge.className = 'day-count'
      badge.textContent = g.items.length + (g.items.length === 1 ? ' event' : ' events')
      heading.appendChild(badge)
      section.appendChild(heading)

      var grid = document.createElement('div')
      grid.className = 'cards-grid'
      g.items.forEach(function (ev) {
        grid.appendChild(renderCard(ev))
      })
      section.appendChild(grid)
      board.appendChild(section)
    })
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      activeCategory = chip.getAttribute('data-category') || ''
      chips.forEach(function (c) {
        var on = c === chip
        c.classList.toggle('is-active', on)
        c.setAttribute('aria-pressed', on ? 'true' : 'false')
      })
      render()
    })
  })

  timeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeTimeframe = btn.getAttribute('data-timeframe') || 'all'
      timeBtns.forEach(function (b) {
        var on = b === btn
        b.classList.toggle('is-active', on)
        b.setAttribute('aria-pressed', on ? 'true' : 'false')
      })
      render()
    })
  })

  if (searchInput) searchInput.addEventListener('input', render)
  if (featuredOnly) featuredOnly.addEventListener('change', render)

  renderSkeletons()

  fetch('/api/events')
    .then(function (r) {
      return r.json()
    })
    .then(function (data) {
      allEvents = Array.isArray(data.events) ? data.events : []
      render()
    })
    .catch(function () {
      board.innerHTML = ''
      if (countEl) countEl.textContent = 'Could not load events right now. Please refresh.'
    })
})()
