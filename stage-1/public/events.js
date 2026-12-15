/**
 * The Independence Sentinel — Public Community Events Board (/events)
 * Fetches verified Independence, MO events from /api/events and renders
 * branded broadsheet Event Cards with category filtering & search.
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

  var grid = document.getElementById('events-grid')
  var countEl = document.getElementById('events-count')
  var emptyEl = document.getElementById('events-empty')
  var searchInput = document.getElementById('events-search')
  var featuredOnly = document.getElementById('featured-only')
  var chips = Array.prototype.slice.call(document.querySelectorAll('.cat-chip'))

  if (!grid) return

  var allEvents = []
  var activeCategory = ''

  function render() {
    var query = ((searchInput && searchInput.value) || '').trim().toLowerCase()
    var onlyFeatured = Boolean(featuredOnly && featuredOnly.checked)

    var filtered = allEvents.filter(function (ev) {
      if (activeCategory && ev.category_slug !== activeCategory) return false
      if (onlyFeatured && !ev.featured_in_newsletter) return false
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

    grid.innerHTML = ''
    if (filtered.length === 0) {
      if (emptyEl) emptyEl.hidden = false
      return
    }
    if (emptyEl) emptyEl.hidden = true

    filtered.forEach(function (ev) {
      var card = document.createElement('article')
      card.className = 'event-card' + (ev.featured_in_newsletter ? ' is-featured' : '')

      var strip = document.createElement('div')
      strip.className = 'card-strip'

      var timeEl = document.createElement('span')
      timeEl.className = 'card-time'
      timeEl.textContent = ev.date_display || ev.start_date
      strip.appendChild(timeEl)

      var tags = document.createElement('span')
      tags.className = 'card-tags'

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

      var title = document.createElement('h2')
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

      if (ev.verify_url) {
        var link = document.createElement('a')
        link.href = ev.verify_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'Event details \u2192'
        foot.appendChild(link)
      }

      card.appendChild(foot)
      grid.appendChild(card)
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

  if (searchInput) searchInput.addEventListener('input', render)
  if (featuredOnly) featuredOnly.addEventListener('change', render)

  fetch('/api/events')
    .then(function (r) {
      return r.json()
    })
    .then(function (data) {
      allEvents = Array.isArray(data.events) ? data.events : []
      render()
    })
    .catch(function () {
      if (countEl) countEl.textContent = 'Could not load events right now. Please refresh.'
    })
})()
