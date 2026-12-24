/**
 * The Independence Sentinel | Client-Side Directory Filter (CSP-Safe)
 * Filters server-rendered cards on /groups and /directory by city, category, and search query.
 */
(function () {
  'use strict'

  var searchInput = document.getElementById('dir-search')
  var cityPills = Array.prototype.slice.call(document.querySelectorAll('[data-filter-city]'))
  var catPills = Array.prototype.slice.call(document.querySelectorAll('[data-filter-cat]'))
  var cards = Array.prototype.slice.call(document.querySelectorAll('[data-dir-card]'))
  var countEl = document.getElementById('dir-count')
  var emptyEl = document.getElementById('dir-empty')

  var activeCity = 'all'
  var activeCat = 'all'

  function applyFilters() {
    var q = (searchInput && searchInput.value ? searchInput.value : '').trim().toLowerCase()
    var shown = 0
    cards.forEach(function (card) {
      var city = (card.getAttribute('data-city') || '').toLowerCase()
      var cat = (card.getAttribute('data-cat') || '').toLowerCase()
      var text = (card.getAttribute('data-search') || '').toLowerCase()
      var okCity = activeCity === 'all' || city === activeCity
      var okCat = activeCat === 'all' || cat === activeCat
      var okQuery = !q || text.indexOf(q) !== -1
      var match = okCity && okCat && okQuery
      card.hidden = !match
      if (match) shown++
    })
    if (countEl) {
      countEl.textContent = shown + ' listing' + (shown === 1 ? '' : 's') + ' shown'
    }
    if (emptyEl) {
      emptyEl.hidden = shown > 0
    }
  }

  cityPills.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeCity = (btn.getAttribute('data-filter-city') || 'all').toLowerCase()
      cityPills.forEach(function (b) {
        b.classList.toggle('is-active', b === btn)
      })
      applyFilters()
    })
  })

  catPills.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeCat = (btn.getAttribute('data-filter-cat') || 'all').toLowerCase()
      catPills.forEach(function (b) {
        b.classList.toggle('is-active', b === btn)
      })
      applyFilters()
    })
  })

  if (searchInput) {
    searchInput.addEventListener('input', applyFilters)
  }

  applyFilters()
})()
