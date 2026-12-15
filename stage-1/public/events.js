/**
 * The Independence Sentinel — Public Community Events Board (/events)
 * Covers Independence & Eastern Jackson County with City filters, Independence
 * neighborhood filters, Category filters, Free-only toggle, URL sync, one-tap Share,
 * .ics downloads, Google Maps directions, and 21+ verification gating on alcohol events.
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

  var OTHER_CITIES_RE =
    /\b(blue springs|lee['’]?s summit|sugar creek|grain valley|raytown|oak grove|buckner|lone jack|lake lotawana|lake tapawingo|sibley)\b/i

  var CITY_MATCHERS = {
    'blue-springs': /\bblue springs\b/i,
    'lees-summit': /\blee['’]?s summit\b/i,
    'sugar-creek': /\bsugar creek\b/i,
    'grain-valley': /\bgrain valley\b/i,
    raytown: /\braytown\b/i,
    'oak-grove': /\boak grove\b/i,
  }

  var CITY_LABELS = {
    independence: 'Independence',
    'blue-springs': 'Blue Springs',
    'lees-summit': "Lee's Summit",
    'sugar-creek': 'Sugar Creek',
    'grain-valley': 'Grain Valley',
    raytown: 'Raytown',
    'oak-grove': 'Oak Grove',
  }

  var AREA_MATCHERS = {
    square: /independence square|the square|lexington|main st|truman|bingham|pacific|memorial|maple|courthouse|sentinel room|sentinel['’]s reserve/i,
    englewood: /englewood|winner rd|puppetry/i,
    'george-owens': /george owens|dewitt hall|speck rd/i,
    arena: /cable dahmer|valley view|arena|mavericks|comets/i,
    mansions: /vaile|bingham-waggoner|mansion|estate|liberty st|woodlawn/i,
  }

  var AREA_LABELS = {
    square: 'Independence Square',
    englewood: 'Englewood Arts District',
    'george-owens': 'George Owens Park',
    arena: 'Cable Dahmer Arena',
    mansions: 'Historic Mansions',
  }

  var board = document.getElementById('events-board')
  var countEl = document.getElementById('events-count')
  var emptyEl = document.getElementById('events-empty')
  var searchInput = document.getElementById('events-search')
  var featuredOnly = document.getElementById('featured-only')
  var freeOnly = document.getElementById('free-only')
  var savedOnly = document.getElementById('saved-only')
  var savedOnlyLabel = document.getElementById('saved-only-label')
  var sharePlanBtn = document.getElementById('btn-share-plan')
  var clearBtn = document.getElementById('btn-clear-filters')
  var shareViewBtn = document.getElementById('btn-share-view')
  var chips = Array.prototype.slice.call(document.querySelectorAll('.cat-chip'))
  var cityBtns = Array.prototype.slice.call(document.querySelectorAll('.city-chip'))
  var areaBtns = Array.prototype.slice.call(document.querySelectorAll('.area-chip[data-area]'))
  var areasGroup = document.getElementById('independence-areas-group')
  var timeBtns = Array.prototype.slice.call(document.querySelectorAll('.time-pill[data-timeframe]'))

  if (!board) return

  var SAVED_STORAGE_KEY = 'sentinel_saved_events_v1'
  var allEvents = []
  var activeCategory = ''
  var activeCity = ''
  var activeArea = ''
  var activeTimeframe = 'all'
  var sharedPlanSlugs = null

  function loadSavedSlugs() {
    try {
      var raw = JSON.parse(localStorage.getItem(SAVED_STORAGE_KEY) || '[]')
      return Array.isArray(raw) ? raw.filter(Boolean) : []
    } catch (_e) {
      return []
    }
  }

  function saveSavedSlugs(arr) {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(arr))
    } catch (_e) {}
  }

  var savedSlugs = loadSavedSlugs()

  function updateSavedUi() {
    var count = sharedPlanSlugs ? sharedPlanSlugs.length : savedSlugs.length
    if (savedOnlyLabel) {
      savedOnlyLabel.textContent = sharedPlanSlugs
        ? 'Shared Plan (' + count + ')'
        : 'My Saved Plan (' + count + ')'
    }
    if (sharePlanBtn) {
      sharePlanBtn.hidden = count === 0
    }
  }

  function toggleSavedSlug(slug) {
    sharedPlanSlugs = null
    var idx = savedSlugs.indexOf(slug)
    if (idx === -1) savedSlugs.push(slug)
    else savedSlugs.splice(idx, 1)
    saveSavedSlugs(savedSlugs)
    updateSavedUi()
    render()
  }

  function track(name, meta) {
    if (typeof window.sentinelTrack === 'function') {
      window.sentinelTrack(name, meta)
    }
  }

  function isAge21Verified() {
    return Boolean(window.sentinelAgeGate && window.sentinelAgeGate.isVerified())
  }

  function isFreePrice(price) {
    return /^free\b/i.test(String(price || '').trim())
  }

  function matchesCity(ev) {
    if (!activeCity) return true
    var haystack = [ev.venue, ev.title, ev.source_name, ev.description].filter(Boolean).join(' ')
    if (activeCity === 'independence') {
      // Independence-focused default: explicitly Independence OR local Independence venue not tagged to another city
      return /\bindependence\b/i.test(haystack) || !OTHER_CITIES_RE.test(haystack)
    }
    return CITY_MATCHERS[activeCity] ? CITY_MATCHERS[activeCity].test(haystack) : true
  }

  function matchesArea(ev) {
    if (!activeArea || !AREA_MATCHERS[activeArea]) return true
    var haystack = [ev.venue, ev.title, ev.source_name, ev.description].filter(Boolean).join(' ')
    return AREA_MATCHERS[activeArea].test(haystack)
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

    if (activeTimeframe === 'today') {
      return diffDays === 0
    }
    if (activeTimeframe === 'week') {
      return diffDays >= -1 && diffDays <= 7
    }
    if (activeTimeframe === 'weekend') {
      var evDow = new Date(evTime).getUTCDay()
      return diffDays >= -1 && diffDays <= 6 && (evDow === 0 || evDow >= 4)
    }
    return true
  }

  function readFiltersFromUrl() {
    var params = new URLSearchParams(window.location.search)
    var cat = (params.get('cat') || params.get('category') || '').trim().toLowerCase()
    var city = (params.get('city') || '').trim().toLowerCase()
    var area = (params.get('area') || '').trim().toLowerCase()
    var time = (params.get('time') || 'all').trim().toLowerCase()
    var q = (params.get('q') || '').trim()
    var free = params.get('free') === '1'
    var picks = params.get('picks') === '1' || params.get('featured') === '1'
    var savedParam = (params.get('saved') || '').trim()

    activeCategory = CATEGORY_LABELS[cat] ? cat : ''
    activeCity = CITY_LABELS[city] ? city : ''
    activeArea =
      (!activeCity || activeCity === 'independence') && AREA_MATCHERS[area] ? area : ''
    activeTimeframe = time === 'today' || time === 'weekend' || time === 'week' ? time : 'all'

    if (savedParam) {
      sharedPlanSlugs = savedParam.split(',').map(function (s) { return s.trim() }).filter(Boolean)
      if (savedOnly) savedOnly.checked = true
    }

    if (searchInput) searchInput.value = q
    if (freeOnly) freeOnly.checked = free
    if (featuredOnly) featuredOnly.checked = picks
    updateSavedUi()
    syncControlStates()
  }

  function syncControlStates() {
    var showIndyAreas = !activeCity || activeCity === 'independence'
    if (!showIndyAreas && activeArea) activeArea = ''
    if (areasGroup) areasGroup.hidden = !showIndyAreas

    chips.forEach(function (c) {
      var on = (c.getAttribute('data-category') || '') === activeCategory
      c.classList.toggle('is-active', on)
      c.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
    cityBtns.forEach(function (b) {
      var on = (b.getAttribute('data-city') || '') === activeCity
      b.classList.toggle('is-active', on)
      b.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
    areaBtns.forEach(function (b) {
      var on = (b.getAttribute('data-area') || '') === activeArea
      b.classList.toggle('is-active', on)
      b.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
    timeBtns.forEach(function (b) {
      var on = (b.getAttribute('data-timeframe') || 'all') === activeTimeframe
      b.classList.toggle('is-active', on)
      b.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
  }

  function writeFiltersToUrl() {
    var params = new URLSearchParams()
    var q = ((searchInput && searchInput.value) || '').trim()
    if (activeCity) params.set('city', activeCity)
    if (activeCategory) params.set('cat', activeCategory)
    if (activeArea) params.set('area', activeArea)
    if (activeTimeframe !== 'all') params.set('time', activeTimeframe)
    if (freeOnly && freeOnly.checked) params.set('free', '1')
    if (featuredOnly && featuredOnly.checked) params.set('picks', '1')
    if (q) params.set('q', q)

    var qs = params.toString()
    var nextUrl = window.location.pathname + (qs ? '?' + qs : '')
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', nextUrl)
    }

    var hasAny = Boolean(qs)
    if (clearBtn) clearBtn.hidden = !hasAny
    if (shareViewBtn) shareViewBtn.hidden = !hasAny
  }

  function buildIcsDataUrl(ev, detailUrl) {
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
      'LOCATION:' + escIcs((ev.venue || '') + ', MO'),
      'DESCRIPTION:' +
        escIcs(
          [
            ev.date_display ? 'Time: ' + ev.date_display : '',
            ev.price ? 'Admission: ' + ev.price : '',
            ev.sentinel_take || ev.description || '',
            'Details: ' + detailUrl,
          ]
            .filter(Boolean)
            .join('\n')
        ),
      'URL:' + detailUrl,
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

  function fallbackGraphicFor(catSlug) {
    if (typeof window.sentinelFallbackImgUrl === 'function') {
      return window.sentinelFallbackImgUrl(catSlug)
    }
    return '/images/fallbacks/' + (CATEGORY_LABELS[catSlug] ? catSlug : 'default') + '.svg'
  }

  function renderCard(ev) {
    var isAgeGated = Number(ev.age_restricted) === 1
    var isLocked = isAgeGated && !isAge21Verified()

    var card = document.createElement('article')
    card.className =
      'event-card' +
      (ev.featured_in_newsletter ? ' is-featured' : '') +
      (isLocked ? ' is-age-locked' : '')
    if (isAgeGated) card.setAttribute('data-age-restricted', '1')

    var detailPath = '/events/' + encodeURIComponent(ev.slug)
    var detailFullUrl = 'https://independencesentinel.com' + detailPath

    var media = document.createElement('a')
    media.className = 'card-media'
    media.href = detailPath
    media.setAttribute('data-track-event', 'event_card_click')
    var img = document.createElement('img')
    img.src = ev.image_url || fallbackGraphicFor(ev.category_slug)
    img.setAttribute('data-fallback-cat', ev.category_slug || 'default')
    if (!ev.image_url) img.setAttribute('data-fallback-applied', '1')
    img.alt = (ev.title || 'Local event') + (ev.venue ? ' at ' + ev.venue : '')
    img.loading = 'lazy'
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.addEventListener('error', function () {
      if (img.getAttribute('data-fallback-applied') === '1') return
      img.setAttribute('data-fallback-applied', '1')
      img.src = fallbackGraphicFor(ev.category_slug)
    })
    media.appendChild(img)

    if (isLocked) {
      var overlay = document.createElement('div')
      overlay.className = 'age-lock-overlay'
      var lockBtn = document.createElement('button')
      lockBtn.type = 'button'
      lockBtn.className = 'age-lock-btn'
      lockBtn.setAttribute('data-age-unlock-btn', '1')
      lockBtn.setAttribute('data-target-href', detailPath)
      lockBtn.textContent = '21+ Verify Age to View'
      overlay.appendChild(lockBtn)
      media.appendChild(overlay)
    }

    card.appendChild(media)

    var strip = document.createElement('div')
    strip.className = 'card-strip'

    var timeEl = document.createElement('span')
    timeEl.className = 'card-time'
    timeEl.textContent = ev.date_display || ev.start_date
    strip.appendChild(timeEl)

    var tags = document.createElement('span')
    tags.className = 'card-tags'

    if (ev.freshness_status === 'canceled') {
      var cancelBadge = document.createElement('span')
      cancelBadge.className = 'badge-alert-cancel'
      cancelBadge.textContent = 'Canceled / Postponed'
      tags.appendChild(cancelBadge)
    } else if (ev.freshness_status === 'sold_out') {
      var soldBadge = document.createElement('span')
      soldBadge.className = 'badge-alert-sold'
      soldBadge.textContent = 'Sold Out'
      tags.appendChild(soldBadge)
    } else if (ev.freshness_status === 'broken_link' || ev.freshness_status === 'changed') {
      var chgBadge = document.createElement('span')
      chgBadge.className = 'badge-alert-changed'
      chgBadge.textContent = 'Confirm w/ Venue'
      tags.appendChild(chgBadge)
    }

    if (isAgeGated) {
      var ageBadge = document.createElement('span')
      ageBadge.className = 'badge-21'
      ageBadge.textContent = '21+ Only'
      tags.appendChild(ageBadge)
    }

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
    var titleLink = document.createElement('a')
    titleLink.href = detailPath
    titleLink.textContent = ev.title
    titleLink.setAttribute('data-track-event', 'event_card_click')
    title.appendChild(titleLink)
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

    if (isLocked) {
      var verifyAction = document.createElement('button')
      verifyAction.type = 'button'
      verifyAction.className = 'card-action-btn'
      verifyAction.setAttribute('data-age-unlock-btn', '1')
      verifyAction.setAttribute('data-target-href', detailPath)
      verifyAction.textContent = 'Verify 21+ \u2192'
      actions.appendChild(verifyAction)
    } else {
      var saveBtn = document.createElement('button')
      saveBtn.type = 'button'
      saveBtn.className = 'card-action-btn'
      var isSaved = savedSlugs.indexOf(ev.slug) !== -1
      saveBtn.textContent = isSaved ? '\u2605 Saved' : '\u2606 Save'
      saveBtn.setAttribute('aria-pressed', isSaved ? 'true' : 'false')
      saveBtn.addEventListener('click', function () {
        var wasSaved = savedSlugs.indexOf(ev.slug) !== -1
        toggleSavedSlug(ev.slug)
        if (!wasSaved && window.SentinelTrack) {
          window.SentinelTrack.send('event_save', {
            entitySlug: ev.slug,
            category: ev.category_slug || 'community',
            city: window.SentinelTrack.detectCityFromText((ev.venue || '') + ' ' + (ev.source_name || '')),
            ageRestricted: Number(ev.age_restricted) === 1,
            freeOnly: isFreePrice(ev.price),
          })
        }
      })
      actions.appendChild(saveBtn)

      var shareBtn = document.createElement('button')
      shareBtn.type = 'button'
      shareBtn.className = 'card-action-btn'
      shareBtn.textContent = 'Share'
      shareBtn.setAttribute('data-share-btn', '1')
      shareBtn.setAttribute('data-share-url', detailFullUrl)
      shareBtn.setAttribute('data-share-title', ev.title || 'Local Event')
      shareBtn.setAttribute(
        'data-share-text',
        (ev.title || '') + ' — ' + (ev.date_display || '') + ' at ' + (ev.venue || '')
      )
      actions.appendChild(shareBtn)

      var icsLink = document.createElement('a')
      icsLink.href = '/api/calendar/' + encodeURIComponent(ev.slug) + '.ics'
      icsLink.download = (ev.slug || 'event') + '.ics'
      icsLink.textContent = '+ Calendar'
      icsLink.setAttribute('data-track-event', 'event_calendar_add')
      actions.appendChild(icsLink)

      if (ev.venue) {
        var dirLink = document.createElement('a')
        dirLink.href =
          'https://maps.google.com/?q=' + encodeURIComponent(ev.venue + ', Independence, MO')
        dirLink.target = '_blank'
        dirLink.rel = 'noopener noreferrer'
        dirLink.textContent = 'Directions'
        dirLink.setAttribute('data-track-event', 'event_directions_click')
        actions.appendChild(dirLink)
      }

      var detailLink = document.createElement('a')
      detailLink.href = detailPath
      detailLink.textContent = 'Details \u2192'
      detailLink.setAttribute('data-track-event', 'event_card_click')
      actions.appendChild(detailLink)
    }

    foot.appendChild(actions)
    card.appendChild(foot)
    return card
  }

  function render() {
    writeFiltersToUrl()
    var query = ((searchInput && searchInput.value) || '').trim().toLowerCase()
    var onlyFeatured = Boolean(featuredOnly && featuredOnly.checked)
    var onlyFree = Boolean(freeOnly && freeOnly.checked)
    var onlySaved = Boolean(savedOnly && savedOnly.checked)
    var activeSavedList = sharedPlanSlugs || savedSlugs

    var filtered = allEvents.filter(function (ev) {
      if (onlySaved && activeSavedList.indexOf(ev.slug) === -1) return false
      if (activeCategory && ev.category_slug !== activeCategory) return false
      if (onlyFeatured && !ev.featured_in_newsletter) return false
      if (onlyFree && !isFreePrice(ev.price)) return false
      if (!matchesCity(ev)) return false
      if (!matchesArea(ev)) return false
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
      var parts = [filtered.length + (filtered.length === 1 ? ' event' : ' events')]
      if (onlySaved) parts.push(sharedPlanSlugs ? 'shared weekend plan' : 'saved weekend plan')
      if (activeCity) parts.push(CITY_LABELS[activeCity] || activeCity)
      if (onlyFree) parts.push('free only')
      if (activeCategory) parts.push(CATEGORY_LABELS[activeCategory] || activeCategory)
      if (activeArea) parts.push(AREA_LABELS[activeArea] || activeArea)
      countEl.textContent = parts.join(' \u00b7 ')
    }

    board.innerHTML = ''
    if (filtered.length === 0) {
      if (emptyEl) emptyEl.hidden = false
      return
    }
    if (emptyEl) emptyEl.hidden = true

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
      syncControlStates()
      track('event_filter_used', { filter: 'category', value: activeCategory || 'all' })
      render()
    })
  })

  cityBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeCity = btn.getAttribute('data-city') || ''
      syncControlStates()
      track('event_filter_used', { filter: 'city', value: activeCity || 'all' })
      render()
    })
  })

  areaBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeArea = btn.getAttribute('data-area') || ''
      syncControlStates()
      track('event_filter_used', { filter: 'area', value: activeArea || 'all' })
      render()
    })
  })

  timeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeTimeframe = btn.getAttribute('data-timeframe') || 'all'
      syncControlStates()
      track('event_filter_used', { filter: 'timeframe', value: activeTimeframe })
      render()
    })
  })

  if (searchInput) searchInput.addEventListener('input', render)
  if (featuredOnly) {
    featuredOnly.addEventListener('change', function () {
      track('event_filter_used', { filter: 'picks', value: String(featuredOnly.checked) })
      render()
    })
  }
  if (freeOnly) {
    freeOnly.addEventListener('change', function () {
      track('event_filter_used', { filter: 'free', value: String(freeOnly.checked) })
      render()
    })
  }
  if (savedOnly) {
    savedOnly.addEventListener('change', function () {
      if (!savedOnly.checked) sharedPlanSlugs = null
      updateSavedUi()
      track('event_filter_used', { filter: 'saved_plan', value: String(savedOnly.checked) })
      render()
    })
  }
  if (sharePlanBtn) {
    sharePlanBtn.addEventListener('click', function () {
      var slugs = sharedPlanSlugs || savedSlugs
      if (!slugs || slugs.length === 0) return
      var planUrl =
        window.location.origin + '/events?saved=' + encodeURIComponent(slugs.join(','))
      var matched = allEvents.filter(function (e) {
        return slugs.indexOf(e.slug) !== -1
      })
      var summary =
        'Our Independence Weekend Plan (' +
        matched.length +
        ' picks): ' +
        matched
          .slice(0, 5)
          .map(function (e) {
            return e.title + ' (' + (e.date_display || e.start_date) + ')'
          })
          .join(' · ')
      if (typeof window.sentinelShare === 'function') {
        window.sentinelShare(sharePlanBtn, planUrl, 'My Independence Weekend Plan', summary)
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(planUrl).catch(function () {})
        sharePlanBtn.textContent = 'Plan Link Copied ✓'
        setTimeout(function () {
          sharePlanBtn.textContent = 'Share My Plan'
        }, 2200)
      }
    })
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      activeCategory = ''
      activeCity = ''
      activeArea = ''
      activeTimeframe = 'all'
      sharedPlanSlugs = null
      if (searchInput) searchInput.value = ''
      if (freeOnly) freeOnly.checked = false
      if (featuredOnly) featuredOnly.checked = false
      if (savedOnly) savedOnly.checked = false
      updateSavedUi()
      syncControlStates()
      render()
    })
  }
  if (shareViewBtn) {
    shareViewBtn.addEventListener('click', function () {
      if (typeof window.sentinelShare === 'function') {
        window.sentinelShare(
          shareViewBtn,
          window.location.href,
          'Independence & Eastern Jackson County Events — The Independence Sentinel',
          'Check out these upcoming events in Independence & Eastern Jackson County, Missouri.'
        )
      }
    })
  }

  // Re-render cards immediately if user verifies 21+ DOB while on /events
  document.addEventListener('sentinel:age-verified', function () {
    render()
  })

  readFiltersFromUrl()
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
