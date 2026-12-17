/**
 * The Independence Sentinel — Editorial Desk (/editor)
 * Authenticated via 30-day HttpOnly signed session cookie (__Host-sentinel_admin).
 */
(function () {
  'use strict'

  var CATEGORIES = [
    ['arts-culture', 'Arts & Performances'],
    ['food-markets', 'Dining, Coffee & Markets'],
    ['family', 'Family & Kids'],
    ['outdoors', 'Parks & Outdoors'],
    ['community', 'Civic & Community'],
    ['music', 'Live Music & Evenings'],
    ['history', 'Historic Sites & Tours'],
    ['schools', 'High School Events'],
  ]

  var loginView = document.getElementById('login-view')
  var deskView = document.getElementById('desk-view')
  var headerActions = document.getElementById('header-actions')
  var keyInput = document.getElementById('admin-key-input')
  var msgBox = document.getElementById('admin-msg')
  var statsGrid = document.getElementById('stats-grid')
  var tabContent = document.getElementById('tab-content')
  var draftPanel = document.getElementById('draft-panel')
  var draftOutput = document.getElementById('draft-output')
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'))

  var state = { stats: null, submissions: [], events: [], inbound: [], sources: [], gatherSchedule: '' }
  var lastGatherDetails = {}
  var activeTab = 'pending'
  var pendingOriginFilter = 'all'

  function showMsg(text) {
    if (!msgBox) return
    msgBox.textContent = text
    msgBox.hidden = !text
  }

  function showLoggedOut(message) {
    loginView.hidden = false
    deskView.hidden = true
    headerActions.style.display = 'none'
    if (message) showMsg(message)
  }

  async function apiGet(silentIfUnauth) {
    try {
      var res = await fetch('/api/admin', {
        credentials: 'same-origin',
      })
      if (res.status === 401) {
        showLoggedOut(silentIfUnauth ? '' : 'Your session expired. Please sign in again.')
        return false
      }
      if (!res.ok) {
        if (deskView.hidden) showLoggedOut('Failed to load dashboard (' + res.status + ').')
        else showMsg('Failed to load dashboard (' + res.status + ').')
        return false
      }
      state = await res.json()
      loginView.hidden = true
      deskView.hidden = false
      headerActions.style.display = 'flex'
      renderStats()
      renderTab()
      return true
    } catch (_err) {
      if (deskView.hidden) showLoggedOut('Unable to reach server. Please try again.')
      else showMsg('Unable to reach server. Please try again.')
      return false
    }
  }

  async function apiPost(payload) {
    showMsg('Saving...')
    var res = await fetch('/api/admin', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
    if (res.status === 401) {
      showLoggedOut('Your session expired. Please sign in again.')
      return null
    }
    var data = await res.json().catch(function () {
      return {}
    })
    if (!res.ok) {
      showMsg(data.error || 'Action failed (' + res.status + ').')
      return null
    }
    return data
  }

  function renderStats() {
    statsGrid.innerHTML = ''
    var subs = (state.stats && state.stats.subscribers) || []
    var activeSubs = 0
    subs.forEach(function (r) {
      if (r.status === 'active') activeSubs = r.count
    })
    var smsOptIns = (state.stats && state.stats.smsOptInCount) || 0
    var pendingSubs = state.submissions.filter(function (s) {
      return s.status === 'pending'
    }).length
    var scrapedDrafts = state.events.filter(function (e) {
      return e.status === 'pending'
    }).length
    var quarantinedCount =
      state.submissions.filter(function (s) {
        return s.status === 'quarantined'
      }).length +
      state.events.filter(function (e) {
        return e.status === 'quarantined'
      }).length +
      state.inbound.filter(function (i) {
        return i.status === 'quarantined'
      }).length
    var newsletterCount = state.events.filter(function (e) {
      return e.status === 'approved' && e.featured_in_newsletter === 1
    }).length

    var cards = [
      [activeSubs + ' / 500', 'Active Subscribers'],
      [String(smsOptIns), 'Weekly SMS Opt-Ins'],
      [String(pendingSubs + scrapedDrafts), 'Awaiting Review'],
      [String(quarantinedCount), 'Quarantined (Manual Only)'],
      [String(newsletterCount), "Starred for Thursday's Issue"],
    ]

    cards.forEach(function (pair) {
      var c = document.createElement('div')
      c.className = 'stat-card'
      var v = document.createElement('div')
      v.className = 'stat-val'
      v.textContent = pair[0]
      var l = document.createElement('div')
      l.className = 'stat-lbl'
      l.textContent = pair[1]
      c.appendChild(v)
      c.appendChild(l)
      statsGrid.appendChild(c)
    })
  }

  function makeCategorySelect(selected) {
    var sel = document.createElement('select')
    sel.className = 'input'
    CATEGORIES.forEach(function (pair) {
      var opt = document.createElement('option')
      opt.value = pair[0]
      opt.textContent = pair[1]
      if (pair[0] === selected) opt.selected = true
      sel.appendChild(opt)
    })
    return sel
  }

  function wrapField(labelText, control) {
    var col = document.createElement('div')
    col.className = 'field-col'
    var lbl = document.createElement('label')
    lbl.className = 'field-lbl'
    lbl.textContent = labelText
    col.appendChild(lbl)
    col.appendChild(control)
    return col
  }

  function makeDraftTakeButton(getContext, takeInput) {
    var btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'btn secondary'
    btn.textContent = 'Draft (Gemini) + Fact-Check (Claude)'
    btn.addEventListener('click', async function () {
      btn.disabled = true
      var prev = btn.textContent
      btn.textContent = 'Gemini drafting & Claude fact-checking...'
      try {
        var ctx = getContext()
        var r = await apiPost(Object.assign({ action: 'draft_take' }, ctx))
        if (r && r.take) {
          takeInput.value = r.take
          takeInput.focus()

          // Render/update inline Claude editorial review card below takeInput's parent column
          var host = takeInput.parentNode
          if (host) {
            var existingBox = host.querySelector('.ai-review-box')
            if (existingBox) existingBox.parentNode.removeChild(existingBox)

            var box = document.createElement('div')
            box.className = 'ai-review-box'
            var borderColor =
              r.factStatus === 'verified'
                ? '#1f5c35'
                : r.factStatus === 'needs_review'
                  ? '#b45309'
                  : '#785a24'
            var bgColor =
              r.factStatus === 'verified'
                ? '#eef6f0'
                : r.factStatus === 'needs_review'
                  ? '#fffbeb'
                  : '#f7f1e6'
            box.style.cssText =
              'margin-top:6px;padding:8px 10px;border:1px solid #d6cab5;border-left:3px solid ' +
              borderColor +
              ';background:' +
              bgColor +
              ';font-size:12px;line-height:1.45;'

            var badgeLine = document.createElement('div')
            badgeLine.style.cssText = 'font-weight:800;margin-bottom:3px;color:' + borderColor + ';'
            if (r.editedByClaude) {
              badgeLine.textContent =
                r.factStatus === 'verified'
                  ? '✓ Verified & Edited by Claude (Independent Source Confirmed)'
                  : r.factStatus === 'needs_review'
                    ? '⚠ Claude Fact-Check: Needs Human Review'
                    : '✓ Edited by Claude (Source URL Unreachable — Confirm Details)'
            } else {
              badgeLine.textContent = 'Gemini First Draft Only (Claude Review Pending Key)'
            }
            box.appendChild(badgeLine)

            if (r.factNotes) {
              var fn = document.createElement('div')
              fn.textContent = 'Fact-Check: ' + r.factNotes
              box.appendChild(fn)
            }
            if (r.editorialNotes) {
              var en = document.createElement('div')
              en.style.color = '#5c554b'
              en.textContent = 'Editor Note: ' + r.editorialNotes
              box.appendChild(en)
            }
            if (r.editedByClaude && r.geminiDraft && r.geminiDraft !== r.take) {
              var gd = document.createElement('div')
              gd.style.cssText = 'margin-top:4px;color:#5c554b;font-style:italic;'
              gd.textContent = 'Gemini Draft: ' + r.geminiDraft
              box.appendChild(gd)
            }
            host.appendChild(box)
          }

          showMsg(
            r.editedByClaude
              ? 'Gemini drafted & Claude fact-checked The Sentinel’s Take — review before saving/approving.'
              : 'Gemini drafted The Sentinel’s Take — review before saving/approving.'
          )
        } else {
          showMsg((r && r.error) || "Could not draft a Sentinel's Take right now.")
        }
      } finally {
        btn.disabled = false
        btn.textContent = prev
      }
    })
    return btn
  }

  function makeImportImageButton(sourceUrl, imgInput, previewImg) {
    var btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'btn secondary'
    btn.textContent = 'Import Photo from Link'
    btn.addEventListener('click', async function () {
      if (!sourceUrl) {
        showMsg('No source URL available for this event.')
        return
      }
      btn.disabled = true
      var prev = btn.textContent
      btn.textContent = 'Importing photo...'
      try {
        var r = await apiPost({ action: 'fetch_image', url: sourceUrl })
        if (r && r.imageUrl) {
          imgInput.value = r.imageUrl
          if (previewImg) {
            previewImg.src = r.imageUrl
            previewImg.hidden = false
          }
          showMsg('Imported event photo from source page — click Save Edits or Approve to keep it.')
        } else {
          showMsg((r && r.error) || 'No event photo found on that source page.')
        }
      } finally {
        btn.disabled = false
        btn.textContent = prev
      }
    })
    return btn
  }

  function renderSubmissionCard(sub) {
    var card = document.createElement('div')
    card.className = 'item-card' + (sub.status === 'quarantined' ? ' quarantined' : '')

    var head = document.createElement('div')
    head.className = 'item-head'
    var h = document.createElement('h3')
    h.className = 'item-title'
    h.textContent = sub.event_name
    head.appendChild(h)

    var badgeWrap = document.createElement('div')
    badgeWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;'
    var originChip = document.createElement('span')
    originChip.className = 'badge origin-human'
    originChip.textContent = 'Human Submitted'
    badgeWrap.appendChild(originChip)

    var badge = document.createElement('span')
    badge.className = 'badge' + (sub.status === 'quarantined' ? ' warn' : '')
    badge.textContent = sub.status === 'quarantined' ? 'QUARANTINE · MANUAL ONLY' : sub.status
    badgeWrap.appendChild(badge)
    head.appendChild(badgeWrap)
    card.appendChild(head)

    if (sub.ai_flags) {
      var warn = document.createElement('div')
      warn.className = 'meta'
      warn.style.color = '#92400e'
      warn.textContent = 'AI Quarantine Rules Triggered: ' + sub.ai_flags
      card.appendChild(warn)
    }

    var meta = document.createElement('div')
    meta.className = 'meta'
    meta.textContent =
      sub.date_time +
      ' · ' +
      sub.venue +
      ' · ' +
      sub.price +
      ' · Submitted by ' +
      sub.submitter_name +
      ' (' +
      sub.submitter_email +
      ')'
    card.appendChild(meta)

    if (sub.description) {
      var p = document.createElement('p')
      p.style.margin = '0'
      p.textContent = sub.description
      card.appendChild(p)
    }

    var linkWrap = document.createElement('div')
    linkWrap.className = 'meta'
    var a = document.createElement('a')
    a.href = sub.verify_url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = 'Verify Primary Source: ' + sub.verify_url
    linkWrap.appendChild(a)
    card.appendChild(linkWrap)

    var previewImg = document.createElement('img')
    previewImg.className = 'img-preview'
    previewImg.alt = sub.event_name
    previewImg.referrerPolicy = 'no-referrer'
    previewImg.hidden = true

    var editRow = document.createElement('div')
    editRow.className = 'edit-row'

    var dateIn = document.createElement('input')
    dateIn.type = 'date'
    dateIn.className = 'input'
    dateIn.value = new Date().toISOString().slice(0, 10)
    editRow.appendChild(wrapField('Event Start Date', dateIn))

    var catSel = makeCategorySelect('community')
    editRow.appendChild(wrapField('Category', catSel))

    var takeIn = document.createElement('input')
    takeIn.type = 'text'
    takeIn.className = 'input'
    takeIn.placeholder = "1-2 sentences in The Sentinel's voice..."
    editRow.appendChild(wrapField("The Sentinel's Take (Optional · Thursday Picks)", takeIn))

    var imgIn = document.createElement('input')
    imgIn.type = 'url'
    imgIn.className = 'input'
    imgIn.placeholder = 'Auto-imported from link on approve (or paste URL)...'
    imgIn.addEventListener('change', function () {
      var v = (imgIn.value || '').trim()
      if (v) {
        previewImg.src = v
        previewImg.hidden = false
      } else {
        previewImg.hidden = true
      }
    })
    editRow.appendChild(wrapField('Event Photo URL (Auto-Imported on Approve)', imgIn))
    card.appendChild(editRow)
    card.appendChild(previewImg)

    var actions = document.createElement('div')
    actions.className = 'actions'

    actions.appendChild(makeImportImageButton(sub.verify_url, imgIn, previewImg))

    if (sub.status !== 'quarantined') {
      actions.appendChild(
        makeDraftTakeButton(function () {
          return {
            title: sub.event_name,
            startDate: dateIn.value || '',
            dateDisplay: sub.date_time,
            venue: sub.venue,
            price: sub.price,
            categorySlug: catSel.value,
            description: sub.description || '',
            verifyUrl: sub.verify_url || '',
          }
        }, takeIn)
      )
    }

    var btnSite = document.createElement('button')
    btnSite.type = 'button'
    btnSite.className = 'btn'
    btnSite.textContent = 'Approve for Website'
    btnSite.addEventListener('click', async function () {
      var r = await apiPost({
        action: 'approve_submission',
        submissionId: sub.id,
        startDate: dateIn.value,
        categorySlug: catSel.value,
        sentinelTake: takeIn.value,
        imageUrl: imgIn.value,
        featuredInNewsletter: false,
      })
      if (r) {
        showMsg('Approved "' + sub.event_name + '" for the website calendar.')
        apiGet()
      }
    })
    actions.appendChild(btnSite)

    var btnStar = document.createElement('button')
    btnStar.type = 'button'
    btnStar.className = 'btn star-on'
    btnStar.textContent = 'Approve + Star for Thursday'
    btnStar.addEventListener('click', async function () {
      var r = await apiPost({
        action: 'approve_submission',
        submissionId: sub.id,
        startDate: dateIn.value,
        categorySlug: catSel.value,
        sentinelTake: takeIn.value,
        imageUrl: imgIn.value,
        featuredInNewsletter: true,
      })
      if (r) {
        showMsg('Approved & starred "' + sub.event_name + '" for Thursday!')
        apiGet()
      }
    })
    actions.appendChild(btnStar)

    var btnReject = document.createElement('button')
    btnReject.type = 'button'
    btnReject.className = 'btn danger'
    btnReject.textContent = 'Reject'
    btnReject.addEventListener('click', async function () {
      var r = await apiPost({ action: 'reject_submission', submissionId: sub.id })
      if (r) {
        showMsg('Rejected submission.')
        apiGet()
      }
    })
    actions.appendChild(btnReject)

    card.appendChild(actions)
    return card
  }

  function renderEventCard(ev) {
    var card = document.createElement('div')
    card.className = 'item-card' + (ev.status === 'quarantined' ? ' quarantined' : '')

    var head = document.createElement('div')
    head.className = 'item-head'
    var h = document.createElement('h3')
    h.className = 'item-title'
    h.textContent = ev.title
    head.appendChild(h)

    var badgeWrap = document.createElement('div')
    badgeWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;'
    var isHuman = ev.source_type === 'submission' || ev.source_type === 'manual'
    var originChip = document.createElement('span')
    originChip.className = 'badge ' + (isHuman ? 'origin-human' : 'origin-scraped')
    originChip.textContent = isHuman ? 'Human Submitted' : 'Auto-Scraped'
    badgeWrap.appendChild(originChip)

    var badge = document.createElement('span')
    badge.className = 'badge' + (ev.status === 'quarantined' ? ' warn' : '')
    badge.textContent =
      (ev.source_name || ev.source_type) +
      ' · ' +
      ev.status +
      (ev.age_restricted ? ' · 21+ GATE' : '') +
      (ev.featured_in_newsletter ? ' · ★ THURSDAY' : '')
    badgeWrap.appendChild(badge)

    if (ev.auto_published) {
      var apChip = document.createElement('span')
      apChip.className = 'badge origin-human'
      apChip.textContent = 'Auto-Published'
      badgeWrap.appendChild(apChip)
    }
    if (ev.verification_status === 'verified') {
      var vChip = document.createElement('span')
      vChip.className = 'badge origin-human'
      vChip.textContent = 'Claude Verified' + (ev.verification_confidence ? ' ' + ev.verification_confidence + '%' : '')
      badgeWrap.appendChild(vChip)
    } else if (ev.verification_status === 'quarantined') {
      var qChip = document.createElement('span')
      qChip.className = 'badge warn'
      qChip.textContent = 'Security Quarantined'
      badgeWrap.appendChild(qChip)
    }
    if (ev.freshness_status && ev.freshness_status !== 'ok') {
      var fChip = document.createElement('span')
      fChip.className = 'badge warn'
      fChip.textContent = 'AUTO-BADGED: ' + String(ev.freshness_status).replace(/_/g, ' ').toUpperCase()
      badgeWrap.appendChild(fChip)
    }

    head.appendChild(badgeWrap)
    card.appendChild(head)

    if (ev.verification_notes) {
      var vNote = document.createElement('div')
      vNote.className = 'meta'
      vNote.style.color = ev.verification_status === 'quarantined' ? '#92400e' : '#1f5c35'
      vNote.textContent = 'AI Fact-Check: ' + ev.verification_notes
      card.appendChild(vNote)
    }
    if (ev.freshness_status && ev.freshness_status !== 'ok' && ev.freshness_notes) {
      var fNote = document.createElement('div')
      fNote.className = 'meta'
      fNote.style.cssText = 'color:#8f1d1d;font-weight:700;'
      fNote.textContent = 'Freshness Alert (' + ev.freshness_status + '): ' + ev.freshness_notes
      card.appendChild(fNote)
    }

    var fmtCentralTs = function (raw) {
      if (!raw) return ''
      var s = String(raw).trim()
      var norm = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') + 'Z' : s
      var d = new Date(norm)
      if (isNaN(d.getTime())) return s
      try {
        return new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Chicago',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
        }).format(d)
      } catch (_e) {
        return d.toLocaleString()
      }
    }
    var verifiedParts = []
    if (ev.last_freshness_check_at) {
      verifiedParts.push(
        'Last freshness check: ' +
          fmtCentralTs(ev.last_freshness_check_at) +
          (ev.freshness_status ? ' (' + ev.freshness_status + ')' : '')
      )
    }
    if (ev.verified_at) {
      verifiedParts.push(
        'Verified: ' +
          fmtCentralTs(ev.verified_at) +
          (ev.verified_by ? ' by ' + ev.verified_by : '')
      )
    }
    var tsLine = document.createElement('div')
    tsLine.className = 'meta'
    tsLine.style.cssText = 'color:#4a4338;font-size:12px;'
    tsLine.textContent = verifiedParts.length ? verifiedParts.join(' · ') : 'Last verified: Not yet verified'
    card.appendChild(tsLine)

    var topInfo = document.createElement('div')
    topInfo.className = 'img-preview-row'

    var previewImg = document.createElement('img')
    previewImg.className = 'img-preview'
    previewImg.alt = ev.title || 'Event photo'
    previewImg.referrerPolicy = 'no-referrer'

    var imgHealth = document.createElement('div')
    imgHealth.className = 'meta'
    imgHealth.style.marginTop = '4px'
    imgHealth.hidden = true

    function updateImgHealth(stateType, urlVal) {
      if (!urlVal) {
        imgHealth.hidden = false
        imgHealth.style.color = '#5c554b'
        imgHealth.textContent = 'No photo set — branded Sentinel category graphic will display on the site.'
        return
      }
      if (stateType === 'error') {
        imgHealth.hidden = false
        imgHealth.style.color = '#991b1b'
        imgHealth.style.fontWeight = '700'
        imgHealth.textContent =
          '⚠ Image failed to load from source — click Import Photo, paste a working URL, or clear it (branded fallback will show on site).'
      } else if (stateType === 'ok') {
        imgHealth.hidden = false
        imgHealth.style.fontWeight = '600'
        if (urlVal.indexOf('/api/media/') === 0 || urlVal.indexOf('/images/') === 0) {
          imgHealth.style.color = '#1f5c35'
          imgHealth.textContent = '✓ Mirrored on Sentinel CDN (protected from broken links)'
        } else {
          imgHealth.style.color = '#785a24'
          imgHealth.textContent = 'Source photo loaded — will auto-mirror to Sentinel CDN on Save / Approve.'
        }
      }
    }

    previewImg.addEventListener('load', function () {
      previewImg.hidden = false
      updateImgHealth('ok', previewImg.getAttribute('src') || '')
    })
    previewImg.addEventListener('error', function () {
      previewImg.hidden = true
      updateImgHealth('error', previewImg.getAttribute('src') || '')
    })

    if (ev.image_url) {
      previewImg.src = ev.image_url
    } else {
      previewImg.hidden = true
      updateImgHealth('empty', '')
    }
    topInfo.appendChild(previewImg)

    var infoStack = document.createElement('div')
    infoStack.style.flex = '1 1 240px'

    var meta = document.createElement('div')
    meta.className = 'meta'
    meta.textContent = ev.start_date + ' (' + ev.date_display + ') · ' + ev.venue + ' · ' + ev.price
    infoStack.appendChild(meta)

    if (ev.description) {
      var d = document.createElement('p')
      d.style.margin = '4px 0 0'
      d.textContent = ev.description
      infoStack.appendChild(d)
    }

    var linkWrap = document.createElement('div')
    linkWrap.className = 'meta'
    linkWrap.style.marginTop = '4px'
    var a = document.createElement('a')
    a.href = ev.verify_url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = 'Verify Link: ' + ev.verify_url
    linkWrap.appendChild(a)
    infoStack.appendChild(linkWrap)
    infoStack.appendChild(imgHealth)

    topInfo.appendChild(infoStack)
    card.appendChild(topInfo)

    var editRow = document.createElement('div')
    editRow.className = 'edit-row'
    var catSel = makeCategorySelect(ev.category_slug)
    editRow.appendChild(wrapField('Category', catSel))

    var priceIn = document.createElement('input')
    priceIn.type = 'text'
    priceIn.className = 'input'
    priceIn.value = ev.price || ''
    priceIn.placeholder = 'Free, $10, Tickets required...'
    editRow.appendChild(wrapField('Price / Admission', priceIn))

    var takeIn = document.createElement('input')
    takeIn.type = 'text'
    takeIn.className = 'input'
    takeIn.value = ev.sentinel_take || ''
    takeIn.placeholder = "1-2 sentences in The Sentinel's voice..."
    editRow.appendChild(wrapField("The Sentinel's Take (Optional · Thursday Picks)", takeIn))

    var imgIn = document.createElement('input')
    imgIn.type = 'text'
    imgIn.className = 'input'
    imgIn.value = ev.image_url || ''
    imgIn.placeholder = 'https://... or /images/events/...'
    imgIn.addEventListener('change', function () {
      var v = (imgIn.value || '').trim()
      if (v) {
        previewImg.src = v
        previewImg.hidden = false
      } else {
        previewImg.hidden = true
      }
    })
    editRow.appendChild(wrapField('Event Photo URL', imgIn))

    var ageWrap = document.createElement('label')
    ageWrap.style.cssText = 'display:flex;align-items:center;gap:8px;padding:9px 10px;border:1.5px solid var(--sentinel-rule-medium);background:#fff;font-size:13px;font-weight:700;cursor:pointer;'
    var ageCheck = document.createElement('input')
    ageCheck.type = 'checkbox'
    ageCheck.checked = Boolean(ev.age_restricted)
    ageCheck.style.cssText = 'width:16px;height:16px;accent-color:#181512;'
    ageWrap.appendChild(ageCheck)
    ageWrap.appendChild(document.createTextNode('Require 21+ Verification'))
    editRow.appendChild(wrapField('Alcohol / 21+ Gate', ageWrap))

    card.appendChild(editRow)

    var actions = document.createElement('div')
    actions.className = 'actions'

    actions.appendChild(makeImportImageButton(ev.verify_url, imgIn, previewImg))

    if (ev.status !== 'quarantined') {
      actions.appendChild(
        makeDraftTakeButton(function () {
          return {
            title: ev.title,
            startDate: ev.start_date || '',
            dateDisplay: ev.date_display,
            venue: ev.venue,
            price: priceIn.value || ev.price,
            categorySlug: catSel.value,
            description: ev.description || '',
            verifyUrl: ev.verify_url || '',
          }
        }, takeIn)
      )
    }

    if (ev.status !== 'approved') {
      var btnApp = document.createElement('button')
      btnApp.type = 'button'
      btnApp.className = 'btn'
      btnApp.textContent = 'Approve for Website'
      btnApp.addEventListener('click', async function () {
        var r = await apiPost({
          action: 'update_event',
          id: ev.id,
          status: 'approved',
          publishToSite: true,
          categorySlug: catSel.value,
          price: priceIn.value,
          sentinelTake: takeIn.value,
          imageUrl: imgIn.value,
          ageRestricted: ageCheck.checked,
        })
        if (r) {
          showMsg('Published "' + ev.title + '" to /events.')
          apiGet()
        }
      })
      actions.appendChild(btnApp)
    } else {
      var btnSave = document.createElement('button')
      btnSave.type = 'button'
      btnSave.className = 'btn secondary'
      btnSave.textContent = 'Save Edits'
      btnSave.addEventListener('click', async function () {
        var r = await apiPost({
          action: 'update_event',
          id: ev.id,
          categorySlug: catSel.value,
          price: priceIn.value,
          sentinelTake: takeIn.value,
          imageUrl: imgIn.value,
          ageRestricted: ageCheck.checked,
        })
        if (r) {
          showMsg('Saved "' + ev.title + '".')
          apiGet()
        }
      })
      actions.appendChild(btnSave)
    }

    var btnStar = document.createElement('button')
    btnStar.type = 'button'
    btnStar.className = 'btn ' + (ev.featured_in_newsletter ? 'star-on' : 'secondary')
    btnStar.textContent = ev.featured_in_newsletter ? '★ In Thursday Edition' : '☆ Star for Thursday'
    btnStar.addEventListener('click', async function () {
      var nextFeatured = !ev.featured_in_newsletter
      var r = await apiPost({
        action: 'update_event',
        id: ev.id,
        status: 'approved',
        publishToSite: true,
        featuredInNewsletter: nextFeatured,
        categorySlug: catSel.value,
        price: priceIn.value,
        sentinelTake: takeIn.value,
        imageUrl: imgIn.value,
        ageRestricted: ageCheck.checked,
      })
      if (r) {
        showMsg(nextFeatured ? 'Starred for Thursday!' : 'Removed from Thursday picks.')
        apiGet()
      }
    })
    actions.appendChild(btnStar)

    if (ev.status === 'approved') {
      var btnFb = document.createElement('button')
      btnFb.type = 'button'
      btnFb.className = 'btn secondary'
      btnFb.textContent = ev.fb_post_id ? '✓ On Facebook' : 'Post to Facebook'
      btnFb.addEventListener('click', async function () {
        btnFb.disabled = true
        btnFb.textContent = 'Posting...'
        var r = await apiPost({ action: 'publish_facebook', eventId: ev.id, force: Boolean(ev.fb_post_id) })
        btnFb.disabled = false
        if (r && r.ok) {
          showMsg('Posted "' + ev.title + '" to Facebook Page!')
          apiGet()
        } else {
          btnFb.textContent = ev.fb_post_id ? '✓ On Facebook' : 'Post to Facebook'
        }
      })
      actions.appendChild(btnFb)

      if (ev.fb_post_id || (ev.freshness_status && ev.freshness_status !== 'ok')) {
        var btnUpd = document.createElement('button')
        btnUpd.type = 'button'
        btnUpd.className = ev.freshness_status && ev.freshness_status !== 'ok' ? 'btn' : 'btn secondary'
        btnUpd.textContent = 'Post Update to FB & IG'
        btnUpd.addEventListener('click', async function () {
          var isCanc = ev.freshness_status === 'canceled'
          var defaultMsg = isCanc
            ? '⚠️ VENUE UPDATE: "' + ev.title + '" has been confirmed canceled/postponed by the venue. Latest verified details: https://independencesentinel.com/events/' + ev.slug
            : '⚠️ SCHEDULE UPDATE for "' + ev.title + '": Now ' + (ev.date_display || ev.start_date) + ' at ' + ev.venue + '. Updated details: https://independencesentinel.com/events/' + ev.slug
          var msg = window.prompt('Edit the confirmed update comment to post on existing Facebook & Instagram posts:', defaultMsg)
          if (!msg || !msg.trim()) return
          var alsoStandalone = window.confirm('Also publish a standalone Schedule Update alert post on the Facebook Page feed? (Click Cancel to ONLY comment on existing FB & IG posts.)')
          btnUpd.disabled = true
          btnUpd.textContent = 'Posting Update...'
          var r = await apiPost({
            action: 'post_social_event_update',
            eventId: ev.id,
            statusHint: ev.freshness_status || 'changed',
            customMessage: msg.trim(),
            alsoPostStandaloneFb: alsoStandalone,
          })
          btnUpd.disabled = false
          btnUpd.textContent = 'Post Update to FB & IG'
          if (r && r.ok) {
            showMsg(
              'Posted confirmed update (' +
                (r.commentedCount || 0) +
                ' comment(s)' +
                (r.standaloneFbPostId ? ' + 1 Facebook Page alert' : '') +
                ')!'
            )
            apiGet()
          }
        })
        actions.appendChild(btnUpd)
      }

      if (ev.freshness_status && ev.freshness_status !== 'ok') {
        var btnClear = document.createElement('button')
        btnClear.type = 'button'
        btnClear.className = 'btn secondary'
        btnClear.textContent = 'Clear Alert (Verified OK)'
        btnClear.addEventListener('click', async function () {
          var r = await apiPost({ action: 'reset_freshness_ok', id: ev.id })
          if (r && r.ok) {
            showMsg('Cleared freshness alert on "' + ev.title + '" — re-enabled for social & newsletter.')
            apiGet()
          }
        })
        actions.appendChild(btnClear)
      }
    }

    var btnRej = document.createElement('button')
    btnRej.type = 'button'
    btnRej.className = 'btn danger'
    btnRej.textContent = 'Reject / Hide'
    btnRej.addEventListener('click', async function () {
      var r = await apiPost({ action: 'update_event', id: ev.id, status: 'rejected' })
      if (r) {
        showMsg('Rejected "' + ev.title + '".')
        apiGet()
      }
    })
    actions.appendChild(btnRej)

    card.appendChild(actions)
    return card
  }

  function renderTab() {
    tabContent.innerHTML = ''
    var items = []
    var growth = window.SentinelEditorGrowth
    var growthCtx = {
      tabContent: tabContent,
      state: state,
      apiPost: apiPost,
      apiGet: apiGet,
      showMsg: showMsg,
    }

    if (activeTab === 'compose' && growth) {
      growth.renderComposeTab(growthCtx)
      return
    } else if (activeTab === 'facebook' && growth) {
      growth.renderFacebookTab(growthCtx)
      return
    } else if (activeTab === 'groups' && growth) {
      growth.renderGroupsTab(growthCtx)
      return
    } else if (activeTab === 'directory' && growth) {
      growth.renderDirectoryTab(growthCtx)
      return
    } else if (activeTab === 'sponsorships' && growth) {
      growth.renderSponsorshipsTab(growthCtx)
      return
    }

    if (activeTab === 'pending' || activeTab === 'submissions' || activeTab === 'drafts') {
      var autoPubOn = String((state.settings && state.settings.auto_verify_publish) || '0') === '1'
      var verifyBar = document.createElement('div')
      verifyBar.className = 'item-card'
      verifyBar.style.cssText =
        'border-top:3px solid ' +
        (autoPubOn ? '#1f5c35' : '#73551c') +
        ';background:' +
        (autoPubOn ? '#f4faf6' : 'var(--sentinel-paper-warm)') +
        ';margin-bottom:12px;'
      var vh = document.createElement('div')
      vh.className = 'item-head'
      var vt = document.createElement('strong')
      vt.textContent = 'Sanitized Auto-Verify & Auto-Publish Gate'
      var vb = document.createElement('span')
      vb.className = 'badge ' + (autoPubOn ? 'origin-human' : 'origin-scraped')
      vb.textContent = autoPubOn ? 'AUTO-PUBLISH: ON (TRUSTED SOURCES >= 90%)' : 'AUTO-PUBLISH: OFF (VERIFY ONLY)'
      vh.appendChild(vt)
      vh.appendChild(vb)
      verifyBar.appendChild(vh)

      var vm = document.createElement('div')
      vm.className = 'meta'
      vm.textContent =
        'Sanitizes every third-party page before AI runs (blocks prompt injections & shorteners straight to Quarantined). When ON, official trusted local sources verified >= 90% by Claude auto-publish to /events within 65 days (never auto-starred for Thursday).'
      verifyBar.appendChild(vm)

      var va = document.createElement('div')
      va.className = 'actions'
      var btnToggleAuto = document.createElement('button')
      btnToggleAuto.type = 'button'
      btnToggleAuto.className = 'btn ' + (autoPubOn ? 'danger' : '')
      btnToggleAuto.textContent = autoPubOn ? 'Turn Auto-Publish OFF' : 'Enable Auto-Publish Gate'
      btnToggleAuto.addEventListener('click', async function () {
        btnToggleAuto.disabled = true
        var r = await apiPost({ action: 'update_setting', key: 'auto_verify_publish', value: autoPubOn ? '0' : '1' })
        if (r) {
          showMsg('Auto-Verify & Auto-Publish Gate is now ' + (autoPubOn ? 'OFF (manual approve only).' : 'ON for trusted official sources (>= 90% Claude verified).'))
          apiGet()
        } else {
          btnToggleAuto.disabled = false
        }
      })
      va.appendChild(btnToggleAuto)

      var btnRunVerify = document.createElement('button')
      btnRunVerify.type = 'button'
      btnRunVerify.className = 'btn secondary'
      btnRunVerify.textContent = 'Run Sanitized AI Verify Now'
      btnRunVerify.addEventListener('click', async function () {
        btnRunVerify.disabled = true
        btnRunVerify.textContent = 'Sanitizing & fact-checking...'
        var r = await apiPost({ action: 'run_auto_verify', limit: 6 })
        btnRunVerify.disabled = false
        btnRunVerify.textContent = 'Run Sanitized AI Verify Now'
        if (r) {
          showMsg(
            'Auto-Verify checked ' +
              (r.checked || 0) +
              ' event(s): ' +
              (r.autoPublished || 0) +
              ' auto-published, ' +
              (r.quarantined || 0) +
              ' quarantined, ' +
              (r.leftPending || 0) +
              ' left in Pending Review.'
          )
          apiGet()
        }
      })
      va.appendChild(btnRunVerify)
      verifyBar.appendChild(va)
      tabContent.appendChild(verifyBar)

      var pSubs = state.submissions.filter(function (s) {
        return s.status === 'pending'
      })
      var pDrafts = state.events.filter(function (e) {
        return e.status === 'pending'
      })
      var filterBar = document.createElement('div')
      filterBar.className = 'pending-filter-bar'
      var filterDefs = [
        ['all', 'All Pending (' + (pSubs.length + pDrafts.length) + ')'],
        ['human', 'Human Submitted (' + pSubs.length + ')'],
        ['scraped', 'Auto-Scraped (' + pDrafts.length + ')'],
      ]
      filterDefs.forEach(function (pair) {
        var b = document.createElement('button')
        b.type = 'button'
        b.className = 'pending-filter-btn' + (pendingOriginFilter === pair[0] ? ' is-active' : '')
        b.textContent = pair[1]
        b.addEventListener('click', function () {
          pendingOriginFilter = pair[0]
          renderTab()
        })
        filterBar.appendChild(b)
      })
      tabContent.appendChild(filterBar)

      var showSubs = pendingOriginFilter === 'all' || pendingOriginFilter === 'human' ? pSubs : []
      var showDrafts = pendingOriginFilter === 'all' || pendingOriginFilter === 'scraped' ? pDrafts : []
      items = showSubs.concat(showDrafts)
      showSubs.forEach(function (s) {
        tabContent.appendChild(renderSubmissionCard(s))
      })
      showDrafts.forEach(function (e) {
        tabContent.appendChild(renderEventCard(e))
      })
    } else if (activeTab === 'quarantined') {
      var qSubs = state.submissions.filter(function (s) {
        return s.status === 'quarantined'
      })
      var qEvs = state.events.filter(function (e) {
        return e.status === 'quarantined'
      })
      items = qSubs.concat(qEvs)
      qSubs.forEach(function (s) {
        tabContent.appendChild(renderSubmissionCard(s))
      })
      qEvs.forEach(function (e) {
        tabContent.appendChild(renderEventCard(e))
      })
    } else if (activeTab === 'published') {
      var freshOn = String((state.settings && state.settings.auto_freshness_check) || '1') !== '0'
      var freshBar = document.createElement('div')
      freshBar.className = 'item-card'
      freshBar.style.cssText = 'border-top:3px solid #181512;background:var(--sentinel-paper-warm);margin-bottom:12px;'
      var fh = document.createElement('div')
      fh.className = 'item-head'
      var ft = document.createElement('strong')
      ft.textContent = 'Tiered Published-Event Freshness Monitor'
      var fb = document.createElement('span')
      fb.className = 'badge ' + (freshOn ? 'origin-human' : 'warn')
      fb.textContent = freshOn ? 'AUTO-CHECK: ON (4H DAY-OF · 24H 2WK · 7D 60D)' : 'AUTO-CHECK: PAUSED'
      fh.appendChild(ft)
      fh.appendChild(fb)
      freshBar.appendChild(fh)
      var fm = document.createElement('div')
      fm.className = 'meta'
      fm.textContent =
        'Re-checks live events on a proximity schedule and automatically displays a live badge on /events & /events/<slug> (plus alerts you) if an official source shows Canceled, Sold Out, or 404.'
      freshBar.appendChild(fm)
      var fa = document.createElement('div')
      fa.className = 'actions'
      var btnCheckFresh = document.createElement('button')
      btnCheckFresh.type = 'button'
      btnCheckFresh.className = 'btn'
      btnCheckFresh.textContent = 'Check Published Freshness Now'
      btnCheckFresh.addEventListener('click', async function () {
        btnCheckFresh.disabled = true
        btnCheckFresh.textContent = 'Checking official links...'
        var r = await apiPost({ action: 'run_freshness_check', limit: 10, forceAll: true })
        btnCheckFresh.disabled = false
        btnCheckFresh.textContent = 'Check Published Freshness Now'
        if (r) {
          showMsg(
            'Freshness check scanned ' +
              (r.checked || 0) +
              ' live event(s): ' +
              (r.okCount || 0) +
              ' OK, ' +
              (r.flaggedCount || 0) +
              ' flagged & auto-badged.'
          )
          apiGet()
        }
      })
      fa.appendChild(btnCheckFresh)
      var btnToggleFresh = document.createElement('button')
      btnToggleFresh.type = 'button'
      btnToggleFresh.className = 'btn secondary'
      btnToggleFresh.textContent = freshOn ? 'Pause Auto-Checks' : 'Resume Auto-Checks'
      btnToggleFresh.addEventListener('click', async function () {
        await apiPost({ action: 'update_setting', key: 'auto_freshness_check', value: freshOn ? '0' : '1' })
        apiGet()
      })
      fa.appendChild(btnToggleFresh)
      freshBar.appendChild(fa)
      tabContent.appendChild(freshBar)

      items = state.events.filter(function (e) {
        return e.status === 'approved' && e.publish_to_site === 1
      })
      items.forEach(function (e) {
        tabContent.appendChild(renderEventCard(e))
      })
    } else if (activeTab === 'newsletter') {
      var pickBar = document.createElement('div')
      pickBar.className = 'item-card'
      pickBar.style.cssText = 'border-top:3px solid var(--sentinel-brass);background:var(--sentinel-paper-warm);margin-bottom:12px;'
      var ph = document.createElement('div')
      ph.className = 'item-head'
      var pt = document.createElement('strong')
      pt.textContent = "1-Click Weekly Thursday Lineup Auto-Picker"
      var pb = document.createElement('span')
      pb.className = 'badge origin-scraped'
      pb.textContent = 'SWEET SPOT: 6–8 FULL PICKS'
      ph.appendChild(pt)
      ph.appendChild(pb)
      pickBar.appendChild(ph)
      var pm = document.createElement('div')
      pm.className = 'meta'
      pm.textContent =
        'Automatically scores this coming weekend’s approved events by Paid Sponsored Events + Independence priority + category/day balance + 30-day first-party click demand + photo & Take readiness, and stars the top 8 for Thursday.'
      pickBar.appendChild(pm)
      var pa = document.createElement('div')
      pa.className = 'actions'
      ;[6, 8, 10].forEach(function (cnt) {
        var b = document.createElement('button')
        b.type = 'button'
        b.className = cnt === 8 ? 'btn' : 'btn secondary'
        b.textContent = 'Auto-Pick Top ' + cnt + ' for This Weekend'
        b.addEventListener('click', async function () {
          b.disabled = true
          var r = await apiPost({ action: 'auto_pick_lineup', targetCount: cnt, apply: true })
          b.disabled = false
          if (r) {
            showMsg(
              'Auto-picked & starred ' +
                (r.featuredCount || 0) +
                ' balanced events for ' +
                ((r.window && r.window.startIso) || 'this weekend') +
                '!'
            )
            apiGet()
          }
        })
        pa.appendChild(b)
      })
      pickBar.appendChild(pa)
      tabContent.appendChild(pickBar)

      items = state.events.filter(function (e) {
        return e.status === 'approved' && e.featured_in_newsletter === 1
      })
      items.forEach(function (e) {
        tabContent.appendChild(renderEventCard(e))
      })
    } else if (activeTab === 'sources') {
      renderSourcesTab()
      return
    } else if (activeTab === 'ux') {
      if (growth && growth.renderInsightsTab) {
        growth.renderInsightsTab(growthCtx)
      } else {
        renderUxInsightsTab()
      }
      return
    }

    if (items.length === 0) {
      var empty = document.createElement('p')
      empty.className = 'meta'
      empty.textContent = 'Nothing in this queue right now.'
      tabContent.appendChild(empty)
    }
  }

  function renderSourcesTab() {
    var sources = Array.isArray(state.sources) ? state.sources : []
    var schedule =
      state.gatherSchedule || 'Every other hour daytime — 7 AM to 9 PM CST (8 AM to 10 PM CDT)'

    // Summary header card
    var summaryCard = document.createElement('div')
    summaryCard.className = 'item-card'

    var head = document.createElement('div')
    head.className = 'item-head'
    var title = document.createElement('h3')
    title.className = 'item-title'
    title.textContent = 'Active Event Gatherer Sources (' + sources.length + ')'
    head.appendChild(title)

    var schedBadge = document.createElement('span')
    schedBadge.className = 'badge'
    schedBadge.textContent = 'AUTO · EVERY OTHER HOUR'
    head.appendChild(schedBadge)
    summaryCard.appendChild(head)

    var desc = document.createElement('p')
    desc.style.margin = '0'
    desc.className = 'meta'
    desc.textContent =
      'Schedule: ' +
      schedule +
      '. All gathered listings land in Scraped Drafts for human approval — nothing auto-publishes.'
    summaryCard.appendChild(desc)

    var sumActions = document.createElement('div')
    sumActions.className = 'actions'
    var runNow = document.createElement('button')
    runNow.type = 'button'
    runNow.className = 'btn'
    runNow.textContent = 'Run Event Gatherer Now'
    runNow.addEventListener('click', function () {
      var topBtn = document.getElementById('btn-gather')
      if (topBtn) topBtn.click()
    })
    sumActions.appendChild(runNow)
    summaryCard.appendChild(sumActions)
    tabContent.appendChild(summaryCard)

    if (!sources.length) {
      var empty = document.createElement('p')
      empty.className = 'meta'
      empty.textContent = 'Could not load source list from the gatherer Worker right now. Try Refresh.'
      tabContent.appendChild(empty)
      return
    }

    // Tally published & pending events per source_name from current state.events
    var countsBySource = {}
    ;(state.events || []).forEach(function (ev) {
      var key = ev.source_name || ''
      if (!key) return
      if (!countsBySource[key]) countsBySource[key] = { approved: 0, pending: 0 }
      if (ev.status === 'approved' && ev.publish_to_site === 1) countsBySource[key].approved++
      else if (ev.status === 'pending') countsBySource[key].pending++
    })

    var modeLabels = {
      jsonld: 'JSON-LD Structured',
      json: 'JSON Feed',
      html: 'HTML + Gemini',
    }
    var catMap = {}
    CATEGORIES.forEach(function (pair) {
      catMap[pair[0]] = pair[1]
    })

    var indySources = sources.filter(function (s) {
      return s.cityLabel === 'Independence'
    })
    var regionalSources = sources.filter(function (s) {
      return s.cityLabel !== 'Independence'
    })

    function renderGroup(groupLabel, list) {
      if (!list.length) return
      var heading = document.createElement('div')
      heading.className = 'field-lbl'
      heading.style.marginTop = '8px'
      heading.textContent = groupLabel + ' (' + list.length + ')'
      tabContent.appendChild(heading)

      list.forEach(function (src) {
        var card = document.createElement('div')
        card.className = 'item-card'

        var rowHead = document.createElement('div')
        rowHead.className = 'item-head'
        var h = document.createElement('h3')
        h.className = 'item-title'
        h.textContent = src.name
        rowHead.appendChild(h)

        var badges = document.createElement('div')
        badges.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;'

        var cityBadge = document.createElement('span')
        cityBadge.className = 'badge'
        cityBadge.textContent = src.cityLabel || 'Regional'
        badges.appendChild(cityBadge)

        var modeBadge = document.createElement('span')
        modeBadge.className = 'badge'
        modeBadge.style.cssText = 'background:#f4ede0;color:#1f1c18;border:1px solid #d6cab5;'
        modeBadge.textContent = modeLabels[src.mode] || src.mode || 'HTML'
        badges.appendChild(modeBadge)

        var lastRun = lastGatherDetails[src.name]
        if (lastRun) {
          var runBadge = document.createElement('span')
          runBadge.className = 'badge' + (lastRun.ok ? '' : ' warn')
          if (lastRun.ok) {
            runBadge.style.cssText = 'background:#e7f3eb;color:#1f5c35;border:1px solid #b9dec5;'
            runBadge.textContent =
              'Last Run: ' +
              (lastRun.extracted || 0) +
              ' found · ' +
              (lastRun.inserted || 0) +
              ' new'
          } else {
            runBadge.textContent = 'Last Run Error: ' + (lastRun.note || 'Failed')
          }
          badges.appendChild(runBadge)
        }

        rowHead.appendChild(badges)
        card.appendChild(rowHead)

        var linkLine = document.createElement('div')
        linkLine.className = 'meta'
        var a = document.createElement('a')
        a.href = src.url
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.textContent = src.url
        linkLine.appendChild(a)
        card.appendChild(linkLine)

        var counts = countsBySource[src.name] || { approved: 0, pending: 0 }
        var metaLine = document.createElement('div')
        metaLine.className = 'meta'
        metaLine.textContent =
          'Default Category: ' +
          (catMap[src.fallbackCategory] || src.fallbackCategory || 'Community') +
          ' · Published on site: ' +
          counts.approved +
          ' · Awaiting review: ' +
          counts.pending
        card.appendChild(metaLine)

        tabContent.appendChild(card)
      })
    }

    renderGroup('Independence Priority Sources', indySources)
    renderGroup('Eastern Jackson County & Regional Sources', regionalSources)
  }

  function renderUxInsightsTab() {
    var card = document.createElement('div')
    card.className = 'item-card'

    var head = document.createElement('div')
    head.className = 'item-head'
    var h = document.createElement('h3')
    h.className = 'item-title'
    h.textContent = 'Microsoft Clarity — First-100-Visitors UX Review'
    head.appendChild(h)

    var badge = document.createElement('span')
    badge.className = 'badge'
    badge.textContent = 'LIVE · PROJECT zt8yjwy2i6'
    head.appendChild(badge)
    card.appendChild(head)

    var intro = document.createElement('p')
    intro.style.margin = '0'
    intro.textContent =
      'Microsoft Clarity is live on all public pages (including individual /events/<slug> pages) and excluded from /editor. Custom smart events and scroll depth milestones are already wired up.'
    card.appendChild(intro)

    var actions = document.createElement('div')
    actions.className = 'actions'
    var openClarity = document.createElement('a')
    openClarity.className = 'btn'
    openClarity.style.textDecoration = 'none'
    openClarity.href = 'https://clarity.microsoft.com/projects/view/zt8yjwy2i6/dashboard'
    openClarity.target = '_blank'
    openClarity.rel = 'noopener noreferrer'
    openClarity.textContent = 'Open Clarity Dashboard →'
    actions.appendChild(openClarity)

    var openHeatmaps = document.createElement('a')
    openHeatmaps.className = 'btn secondary'
    openHeatmaps.style.textDecoration = 'none'
    openHeatmaps.href = 'https://clarity.microsoft.com/projects/view/zt8yjwy2i6/heatmaps'
    openHeatmaps.target = '_blank'
    openHeatmaps.rel = 'noopener noreferrer'
    openHeatmaps.textContent = 'View Tap Heatmaps →'
    actions.appendChild(openHeatmaps)
    card.appendChild(actions)

    var checklistTitle = document.createElement('div')
    checklistTitle.className = 'field-lbl'
    checklistTitle.style.marginTop = '8px'
    checklistTitle.textContent = '5 Things to Check After Your First 100 Visitors'
    card.appendChild(checklistTitle)

    var ul = document.createElement('ul')
    ul.style.cssText = 'margin:0;padding-left:20px;display:grid;gap:6px;font-size:14px;'
    var checks = [
      'Mobile Tap Heatmaps on /events: see which categories, districts (Square, Englewood, George Owens, Arena), and "Free only" filters locals tap most.',
      'Scroll Depth (scroll_25 / 50 / 75 / 100): check how many homepage readers reach the mid-page Subscribe callout vs. All Weekend picks.',
      'Smart Events (event_share, event_calendar_add, event_directions_click, event_card_click): identify which picks earn real weekend intent.',
      'Rage Clicks & Dead Clicks: spot any non-clickable card elements or cramped mobile controls immediately.',
      '/join & /submit Form Recordings: check whether Turnstile or the 6-digit verification step causes any drop-off.',
    ]
    checks.forEach(function (txt) {
      var li = document.createElement('li')
      li.textContent = txt
      ul.appendChild(li)
    })
    card.appendChild(ul)

    var tagsNote = document.createElement('div')
    tagsNote.className = 'meta'
    tagsNote.textContent =
      'Tracked tags & events: page_type (home, events_board, event_detail, join, submit, preferences, legal) · event_card_click · event_share · event_calendar_add · event_directions_click · event_filter_used · subscribe_cta_click · scroll_25..100.'
    card.appendChild(tagsNote)

    tabContent.appendChild(card)
  }

  tabs.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeTab = btn.getAttribute('data-tab')
      tabs.forEach(function (b) {
        b.classList.toggle('is-active', b === btn)
      })
      renderTab()
    })
  })

  loginView.addEventListener('submit', async function (e) {
    e.preventDefault()
    var k = (keyInput.value || '').trim()
    if (!k) return
    showMsg('Signing in...')
    try {
      var res = await fetch('/api/admin', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', apiKey: k }),
      })
      var data = await res.json().catch(function () {
        return {}
      })
      if (!res.ok) {
        showMsg(data.error || 'Invalid Editor Key.')
        return
      }
      keyInput.value = ''
      showMsg('Signed in for 30 days.')
      await apiGet(false)
    } catch (_err) {
      showMsg('Network error while signing in. Please try again.')
    }
  })

  document.getElementById('btn-logout').addEventListener('click', async function () {
    await fetch('/api/admin', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    }).catch(function () {})
    keyInput.value = ''
    showLoggedOut('Signed out.')
  })

  document.getElementById('btn-refresh').addEventListener('click', function () {
    showMsg('Refreshing...')
    apiGet(false).then(function (ok) {
      if (ok) showMsg('')
    })
  })

  document.getElementById('btn-gather').addEventListener('click', async function () {
    showMsg('Running Independence & Eastern Jackson County event gatherer across local feeds...')
    var r = await apiPost({ action: 'trigger_gather' })
    if (r && r.result) {
      lastGatherDetails = {}
      ;(r.result.details || []).forEach(function (d) {
        if (d && d.source) lastGatherDetails[d.source] = d
      })
      showMsg(
        'Gatherer finished: scanned ' +
          (r.result.sourcesScanned || 0) +
          ' sources, added ' +
          (r.result.insertedCount || 0) +
          ' new draft(s).'
      )
      apiGet(false)
    }
  })

  document.getElementById('btn-draft').addEventListener('click', function () {
    var picks = state.events.filter(function (e) {
      return e.status === 'approved' && e.featured_in_newsletter === 1
    })
    var lines = ['THE INDEPENDENCE SENTINEL — THURSDAY EDITION DRAFT', '']
    picks.forEach(function (p, i) {
      lines.push(i + 1 + '. ' + p.title)
      lines.push('   ' + p.date_display + ' · ' + p.venue + ' · ' + p.price)
      lines.push('   ' + (p.sentinel_take || p.description || '[Write Sentinel opinion here]'))
      lines.push('   Link: ' + p.verify_url)
      lines.push('')
    })
    draftOutput.value = lines.join('\n')
    draftPanel.hidden = false
  })

  document.getElementById('btn-close-draft').addEventListener('click', function () {
    draftPanel.hidden = true
  })

  var testPushBtn = document.getElementById('btn-test-push')
  if (testPushBtn) {
    testPushBtn.addEventListener('click', async function () {
      showMsg('Sending test push notification to your editor devices...')
      var r = await apiPost({
        action: 'send_push',
        role: 'editor',
        title: 'The Independence Sentinel — Test Alert',
        body: 'Editor push alerts are live. You will be notified whenever new local events are gathered.',
        url: '/editor',
      })
      if (r && r.ok) {
        if ((r.attempted || 0) === 0) {
          showMsg('No editor devices subscribed yet — click "Enable Push Alerts" first.')
        } else {
          showMsg(
            'Test push sent to ' +
              (r.sent || 0) +
              ' of ' +
              (r.attempted || 0) +
              ' subscribed editor device(s).'
          )
        }
      }
    })
  }

  // Auto-resume existing 30-day HttpOnly session cookie if present
  apiGet(true)
})()
