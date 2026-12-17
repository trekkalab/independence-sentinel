/**
 * The Independence Sentinel — Editorial Desk Growth Modules
 * Renders the 5 new tabs in /editor:
 *   1. Compose & Send (auto-built Thursday HTML email + preview + Test / One-Click Live Send)
 *   2. Facebook (Page Auto-Publish switch, manual per-event push, post log)
 *   3. Groups & Clubs (CRUD + Live Publish Switch + Editor Preview)
 *   4. Business Directory (CRUD + Live Publish Switch + Editor Preview)
 *   5. Sponsors & Stripe (Live rates, Thursday bookings, Featured Event orders, Stripe status)
 */
(function () {
  'use strict'

  var GROUP_CATS = [
    ['civic', 'Civic & History'],
    ['arts', 'Arts & Culture'],
    ['outdoors', 'Parks & Outdoors'],
    ['hobby', 'Hobbies & Games'],
    ['youth', 'Youth & Family'],
    ['service', 'Service & Volunteer'],
    ['sports', 'Sports & Rec'],
    ['faith', 'Faith & Fellowship'],
    ['business', 'Business & Trade'],
  ]

  var DIR_CATS = [
    ['dining', 'Dining & Coffee'],
    ['retail', 'Local Retail'],
    ['professional', 'Professional Services'],
    ['healthcare', 'Healthcare & Wellness'],
    ['home', 'Home & Trades'],
    ['automotive', 'Automotive'],
    ['arts', 'Arts & Entertainment'],
    ['nonprofit', 'Nonprofits'],
    ['religious', 'Faith Communities'],
    ['government', 'Civic & Government'],
    ['education', 'Education'],
    ['other', 'Lodging & Local'],
  ]

  var CITIES = [
    'Independence',
    'Blue Springs',
    "Lee's Summit",
    'Sugar Creek',
    'Grain Valley',
    'Raytown',
    'Oak Grove',
  ]

  function el(tag, attrs, children) {
    var node = document.createElement(tag)
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'className') node.className = attrs[k]
        else if (k === 'textContent') node.textContent = attrs[k]
        else if (k === 'style') node.style.cssText = attrs[k]
        else if (k.indexOf('on') === 0 && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k])
        } else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) {
          node.setAttribute(k, attrs[k] === true ? '' : String(attrs[k]))
        }
      })
    }
    if (Array.isArray(children)) {
      children.forEach(function (c) {
        if (c === null || c === undefined || c === false) return
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c)
      })
    }
    return node
  }

  function makeSelect(options, selectedVal) {
    var sel = el('select', { className: 'select' })
    options.forEach(function (opt) {
      var val = Array.isArray(opt) ? opt[0] : opt
      var label = Array.isArray(opt) ? opt[1] : opt
      var o = el('option', { value: val, textContent: label })
      if (String(val) === String(selectedVal)) o.selected = true
      sel.appendChild(o)
    })
    return sel
  }

  function fieldBox(labelText, inputEl) {
    return el('div', { className: 'field' }, [el('label', { textContent: labelText }), inputEl])
  }

  function makePublishSwitchCard(opts) {
    var isOn = String((opts.settings && opts.settings[opts.settingKey]) || '0') === '1'
    var badge = el('span', {
      className: 'badge ' + (isOn ? 'ok' : 'warn'),
      textContent: isOn ? 'LIVE TO PUBLIC' : 'OFF (HIDDEN FROM PUBLIC)',
    })
    var toggleBtn = el('button', {
      type: 'button',
      className: 'btn ' + (isOn ? 'danger' : ''),
      textContent: isOn ? 'Turn Section OFF' : 'Flip Switch LIVE',
      onClick: async function () {
        toggleBtn.disabled = true
        var r = await opts.apiPost({
          action: 'update_setting',
          key: opts.settingKey,
          value: isOn ? '0' : '1',
        })
        if (r) {
          opts.showMsg(
            opts.title + (isOn ? ' is now HIDDEN from the public.' : ' is now LIVE on the website (and pinged to IndexNow)!')
          )
          await opts.apiGet()
        } else {
          toggleBtn.disabled = false
        }
      },
    })

    var previewLink = el('a', {
      href: opts.previewHref,
      target: '_blank',
      rel: 'noopener',
      className: 'btn secondary',
      style: 'text-decoration:none;display:inline-flex;align-items:center;',
      textContent: (isOn ? 'View Live ' : 'Editor Preview ') + opts.previewHref + ' ↗',
    })

    return el(
      'div',
      {
        className: 'card',
        style:
          'border-top:3px solid ' +
          (isOn ? '#1f5c35' : '#8b6b2e') +
          ';background:' +
          (isOn ? '#f4faf6' : 'var(--sentinel-paper-warm)') +
          ';',
      },
      [
        el(
          'div',
          {
            style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;',
          },
          [
            el('div', {}, [
              el('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' }, [
                el('strong', { style: 'font-size:17px;', textContent: opts.title + ' Publish Switch' }),
                badge,
              ]),
              el('p', {
                className: 'meta',
                style: 'margin:6px 0 0;',
                textContent: opts.subtitle,
              }),
            ]),
            el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;' }, [previewLink, toggleBtn]),
          ]
        ),
      ]
    )
  }

  /* =========================================================================
     1. COMPOSE & SEND THURSDAY NEWSLETTER TAB
     ========================================================================= */
  function renderComposeTab(ctx) {
    var container = ctx.tabContent
    var state = ctx.state
    var starred = (state.events || []).filter(function (e) {
      return e.status === 'approved' && e.featured_in_newsletter === 1
    })
    var subs = (state.stats && state.stats.subscribers) || []
    var activeSubs = 0
    subs.forEach(function (r) {
      if (r.status === 'active') activeSubs = r.count
    })

    var issueNumIn = el('input', {
      type: 'number',
      min: '1',
      className: 'input',
      value: String(state.nextIssueNumber || 1),
    })
    var dateIn = el('input', {
      type: 'date',
      className: 'input',
      value: state.nextThursdayDate || '',
    })
    var subjectIn = el('input', {
      type: 'text',
      className: 'input',
      placeholder: 'Leave blank to auto-generate from Thursday date & pick count',
      value: '',
    })
    var previewTextIn = el('input', {
      type: 'text',
      className: 'input',
      placeholder: 'Inbox preview snippet (optional — auto-fills from top picks)',
      value: '',
    })
    var introIn = el('textarea', {
      className: 'input',
      rows: '4',
      placeholder:
        "Leave blank to auto-rotate a fresh, witty Sentinel intro each week (or write a custom Editor's Note)",
      style: 'resize:vertical;',
    })

    var sponsorOpts = [
      ['auto', 'Auto (Paid Thursday Sponsor → Fallback: Three Trails Lofts)'],
      ['house', 'Force House Sponsor (Three Trails Lofts)'],
    ]
    ;(state.sponsorships || []).forEach(function (s) {
      if (s.status === 'paid' || s.status === 'comped') {
        sponsorOpts.push([s.id, s.issue_date + ' — ' + s.business_name + ' (' + s.status + ')'])
      }
    })
    var sponsorSel = makeSelect(sponsorOpts, 'auto')

    var testEmailIn = el('input', {
      type: 'email',
      className: 'input',
      value: 'travisgensler@gmail.com',
      placeholder: 'test@example.com',
    })
    var pushCheck = el('input', {
      type: 'checkbox',
      checked: true,
      style: 'width:16px;height:16px;accent-color:#181512;',
    })

    var previewMeta = el('div', {
      className: 'meta',
      style: 'margin:8px 0;font-weight:700;',
      textContent:
        'Ready to compose from ' +
        starred.length +
        ' starred Thursday event(s). Readers who picked a specific city in /preferences automatically receive a city-tailored edition!',
    })
    var iframe = el('iframe', {
      title: 'Thursday Newsletter Preview',
      sandbox: 'allow-same-origin',
      style:
        'width:100%;height:720px;border:1.5px solid var(--sentinel-rule-medium);background:#e9dfcd;',
    })

    function collectPayload(extra) {
      return Object.assign(
        {
          issueNumber: parseInt(issueNumIn.value, 10) || state.nextIssueNumber || 1,
          issueDate: dateIn.value || state.nextThursdayDate,
          subject: subjectIn.value,
          previewText: previewTextIn.value,
          introNote: introIn.value,
          sponsorId: sponsorSel.value === 'auto' ? '' : sponsorSel.value,
        },
        extra || {}
      )
    }

    async function loadPreview() {
      previewMeta.textContent = 'Building live Thursday HTML email preview...'
      var r = await ctx.apiPost(collectPayload({ action: 'preview_newsletter' }))
      if (!r) return
      if (!subjectIn.value && r.subject) subjectIn.value = r.subject
      if (!previewTextIn.value && r.previewText) previewTextIn.value = r.previewText
      if (!introIn.value && r.introNote) introIn.value = r.introNote
      iframe.srcdoc = r.htmlBody || ''
      previewMeta.textContent =
        r.volLabel +
        ' (' +
        r.issueSlug +
        ') · ' +
        r.eventCount +
        ' starred picks · Sponsor: ' +
        ((r.sponsor && r.sponsor.business_name) || 'Three Trails Lofts') +
        ' · Dynamic per-city & per-category filtering active on send.'
      ctx.showMsg('')
    }

    var btnAutoPick = el('button', {
      type: 'button',
      className: 'btn secondary',
      textContent: "Auto-Pick This Weekend's 8 Lineup",
      onClick: async function () {
        btnAutoPick.disabled = true
        btnAutoPick.textContent = 'Scoring weekend events...'
        var r = await ctx.apiPost({ action: 'auto_pick_lineup', targetCount: 8, apply: true })
        btnAutoPick.disabled = false
        btnAutoPick.textContent = "Auto-Pick This Weekend's 8 Lineup"
        if (r) {
          ctx.showMsg(
            'Auto-starred ' +
              (r.featuredCount || 0) +
              ' balanced picks for ' +
              ((r.window && r.window.startIso) || 'this weekend') +
              ' (Independence-first + category diversity + reader click demand)! Refreshing preview...'
          )
          await ctx.apiGet()
          await loadPreview()
        }
      },
    })

    var btnPreview = el('button', {
      type: 'button',
      className: 'btn secondary',
      textContent: 'Refresh HTML Preview',
      onClick: loadPreview,
    })

    var btnTest = el('button', {
      type: 'button',
      className: 'btn secondary',
      textContent: 'Send Test Email',
      onClick: async function () {
        var addr = (testEmailIn.value || '').trim()
        if (!addr || addr.indexOf('@') === -1) {
          ctx.showMsg('Enter a valid test email address first.')
          return
        }
        btnTest.disabled = true
        var r = await ctx.apiPost(collectPayload({ action: 'send_newsletter', testEmail: addr }))
        btnTest.disabled = false
        if (r) {
          ctx.showMsg('Test email sent to ' + addr + ' via Postmark!')
        }
      },
    })

    var btnSendLive = el('button', {
      type: 'button',
      className: 'btn',
      textContent: 'Send Live Edition to ' + activeSubs + ' Active Subscriber(s)',
      onClick: async function () {
        if (activeSubs === 0) {
          ctx.showMsg('You have 0 active subscribers right now — use "Send Test Email" to preview in your inbox!')
          return
        }
        var ok = window.confirm(
          'Send "' +
            (subjectIn.value || 'Thursday Edition') +
            '" live to ' +
            activeSubs +
            ' active subscriber(s)? This will increment the Masthead VOL/NO counter.'
        )
        if (!ok) return
        btnSendLive.disabled = true
        var r = await ctx.apiPost(
          collectPayload({
            action: 'send_newsletter',
            sendPushNotification: pushCheck.checked,
          })
        )
        btnSendLive.disabled = false
        if (r) {
          ctx.showMsg(
            'Broadcast complete! Sent to ' +
              (r.sentCount || 0) +
              ' subscriber(s)' +
              (r.pushResult ? ' + ' + (r.pushResult.sent || 0) + ' push alert(s).' : '.')
          )
          ctx.apiGet()
        }
      },
    })

    var formCard = el('div', { className: 'card' }, [
      el('h3', { textContent: 'Thursday Newsletter Composer & One-Click Issue Send' }),
      previewMeta,
      el('div', { className: 'edit-row' }, [
        fieldBox('Issue Number', issueNumIn),
        fieldBox('Thursday Issue Date', dateIn),
        fieldBox('Sponsor Slot', sponsorSel),
      ]),
      el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
        fieldBox('Email Subject Line', subjectIn),
        fieldBox('Inbox Preview Snippet', previewTextIn),
      ]),
      el('div', { style: 'margin-top:10px;' }, [fieldBox("Editor's Note", introIn)]),
      el(
        'div',
        {
          style:
            'margin-top:14px;padding:12px;background:var(--sentinel-paper-warm);border:1px solid var(--sentinel-rule-soft);display:grid;gap:10px;',
        },
        [
          el('div', { className: 'edit-row' }, [
            fieldBox('Send Test Preview To', testEmailIn),
            el(
              'label',
              {
                style:
                  'display:flex;align-items:center;gap:8px;padding-top:18px;font-family:var(--sentinel-font-sans);font-size:13px;font-weight:700;cursor:pointer;',
              },
              [pushCheck, 'Also fire Reader Web Push alert on live send']
            ),
          ]),
          el('div', { className: 'actions', style: 'margin-top:0;' }, [btnAutoPick, btnPreview, btnTest, btnSendLive]),
        ]
      ),
    ])

    var previewCard = el('div', { className: 'card' }, [
      el('h3', { style: 'margin-bottom:10px;', textContent: 'Live Email Preview (600px Broadsheet)' }),
      iframe,
    ])

    var autoSendOn = String((state.settings && state.settings.auto_send_newsletter) || '1') !== '0'
    var autoPushOn = String((state.settings && state.settings.auto_send_newsletter_push) || '1') !== '0'
    var lastAutoDate = (state.settings && state.settings.last_auto_newsletter_date) || ''

    var autoBanner = el(
      'div',
      {
        className: 'card',
        style:
          'border-top:3px solid ' +
          (autoSendOn ? '#1f5c35' : '#8b6b2e') +
          ';background:' +
          (autoSendOn ? '#f4faf6' : 'var(--sentinel-paper-warm)') +
          ';',
      },
      [
        el(
          'div',
          {
            style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;',
          },
          [
            el('div', { style: 'max-width:680px;' }, [
              el('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' }, [
                el('strong', { style: 'font-size:17px;', textContent: 'Automatic Thursday Morning Newsletter' }),
                el('span', {
                  className: 'chip ' + (autoSendOn ? 'approved' : 'pending'),
                  textContent: autoSendOn ? 'AUTO-SEND ON · THU 8:00 AM CT' : 'PAUSED · MANUAL ONLY',
                }),
              ]),
              el('p', {
                className: 'meta',
                style: 'margin:6px 0 0;',
                textContent:
                  'Fires automatically every Thursday at 8:00 AM Central (DST-safe) with a fresh witty Sentinel intro, live weekend weather, auto-picked top 8 events if fewer than 5 are starred, and double-send protection' +
                  (lastAutoDate ? ' · Last sent: ' + lastAutoDate + '.' : '.'),
              }),
            ]),
            el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;' }, [
              el('button', {
                type: 'button',
                className: autoPushOn ? 'btn secondary' : 'btn secondary',
                textContent: 'Auto Reader Push: ' + (autoPushOn ? 'ON' : 'OFF'),
                onClick: async function () {
                  var res = await ctx.apiPost({
                    action: 'update_setting',
                    key: 'auto_send_newsletter_push',
                    value: autoPushOn ? '0' : '1',
                  })
                  if (res) {
                    ctx.showMsg(
                      autoPushOn
                        ? 'Automatic Thursday Web Push alerts turned OFF.'
                        : 'Automatic Thursday Web Push alerts turned ON (always 8:00 AM+ CT).'
                    )
                    ctx.apiGet()
                  }
                },
              }),
              el('button', {
                type: 'button',
                className: autoSendOn ? 'btn secondary' : 'btn',
                textContent: autoSendOn ? 'Pause Auto-Send' : 'Enable Auto-Send',
                onClick: async function () {
                  var res = await ctx.apiPost({
                    action: 'update_setting',
                    key: 'auto_send_newsletter',
                    value: autoSendOn ? '0' : '1',
                  })
                  if (res) {
                    ctx.showMsg(
                      autoSendOn
                        ? 'Automatic Thursday newsletter paused (manual send only).'
                        : 'Automatic Thursday 8:00 AM CT newsletter enabled!'
                    )
                    ctx.apiGet()
                  }
                },
              }),
            ]),
          ]
        ),
      ]
    )

    container.appendChild(autoBanner)
    container.appendChild(formCard)
    container.appendChild(previewCard)

    // Sent issues history
    var pastIssues = (state.stats && state.stats.issues) || []
    if (pastIssues.length > 0) {
      var histCard = el('div', { className: 'card' }, [
        el('h3', { style: 'margin-bottom:8px;', textContent: 'Sent Editions & Open Rates' }),
      ])
      pastIssues.forEach(function (iss) {
        histCard.appendChild(
          el('div', {
            className: 'meta',
            style: 'padding:6px 0;border-bottom:1px solid var(--sentinel-rule-hairline);',
            textContent:
              iss.issue_slug +
              ' · "' +
              iss.subject +
              '" · ' +
              iss.recipient_count +
              ' sent · ' +
              iss.openRatePct +
              '% opens (' +
              iss.unique_opens +
              ') · ' +
              iss.unique_clicks +
              ' clicks',
          })
        )
      })
      container.appendChild(histCard)
    }

    loadPreview()
  }

  /* =========================================================================
     2. MULTI-CHANNEL SOCIAL DISTRIBUTION HUB (7 Free Channels + Nextdoor/Reddit + RSS)
     ========================================================================= */
  function renderFacebookTab(ctx) {
    var container = ctx.tabContent
    var state = ctx.state
    var settings = state.settings || {}
    var fb = state.facebookStatus || {}
    var channels = Array.isArray(state.socialChannels) && state.socialChannels.length > 0
      ? state.socialChannels
      : [
          {
            platform: 'facebook',
            label: 'Facebook Page',
            configured: Boolean(fb.configured),
            detail: fb.configured
              ? 'Connected (' + (fb.pageIdMasked || 'Page Ready') + ') · Native Photo Posts'
              : 'Needs FACEBOOK_PAGE_ID & FACEBOOK_PAGE_ACCESS_TOKEN',
            settingKey: 'facebook_auto_publish',
          },
        ]

    var skipAlc = String(settings.facebook_skip_alcohol || '1') === '1'
    var featuredOnly = String(settings.facebook_featured_only ?? '1') === '1'
    var socialAutoDrip = String(settings.social_auto_drip ?? '1') !== '0'
    var configuredCount = channels.filter(function (c) {
      return c.configured
    }).length

    // 1. Top Control & High-Reach Guardrail Card
    var topCard = el(
      'div',
      {
        className: 'card',
        style: 'border-top:3px solid ' + (configuredCount > 0 ? '#1f5c35' : '#8b6b2e') + ';',
      },
      [
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;' }, [
          el('div', {}, [
            el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
              el('h3', { textContent: 'Multi-Channel Social Distribution Hub' }),
              el('span', {
                className: 'badge ' + (configuredCount > 0 ? 'ok' : 'warn'),
                textContent: configuredCount + ' of ' + channels.length + ' CHANNELS CONNECTED',
              }),
            ]),
            el('p', {
              className: 'meta',
              style: 'margin:6px 0 0;',
              textContent:
                'Auto-publish high-engagement Thursday Picks & Weekend Roundups across Facebook, Instagram, Threads, X, Bluesky, Pinterest, and Google Business Profile — all with UTM traffic tracking back to independencesentinel.com.',
            }),
          ]),
        ]),
        el('div', { className: 'actions', style: 'margin-top:14px;' }, [
          el('button', {
            type: 'button',
            className: 'btn',
            textContent: 'Post Weekend Roundup to All Connected (' + configuredCount + ')',
            onClick: async function (evClick) {
              var b = evClick.currentTarget
              b.disabled = true
              b.textContent = 'Posting Roundup...'
              var r = await ctx.apiPost({ action: 'publish_social_roundup', platforms: 'all' })
              b.disabled = false
              b.textContent = 'Post Weekend Roundup to All Connected (' + configuredCount + ')'
              if (r && r.results) {
                var okList = r.results.filter(function (x) { return x.ok }).map(function (x) { return x.platform })
                var errList = r.results.filter(function (x) { return !x.ok }).map(function (x) { return x.platform + ': ' + (x.error || 'failed') })
                ctx.showMsg(
                  (okList.length ? 'Posted Weekend Roundup to: ' + okList.join(', ') + '. ' : '') +
                    (errList.length ? 'Skipped/Failed: ' + errList.join(' | ') : '')
                )
                ctx.apiGet()
              }
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn secondary',
            textContent: featuredOnly
              ? '✓ Thursday Picks Only (High Reach): ON'
              : 'Thursday Picks Only: OFF (Posts All)',
            onClick: async function () {
              var r = await ctx.apiPost({
                action: 'update_setting',
                key: 'facebook_featured_only',
                value: featuredOnly ? '0' : '1',
              })
              if (r) {
                ctx.showMsg(
                  featuredOnly
                    ? 'Auto-publish will now post all approved events.'
                    : 'Auto-publish limited to starred Thursday Picks only (recommended for maximum reach).'
                )
                ctx.apiGet()
              }
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn secondary',
            textContent: socialAutoDrip
              ? '✓ 2-Wave Auto Drip (2/day M–W + Weekend): ON'
              : '2-Wave Auto Drip: PAUSED',
            onClick: async function () {
              var r = await ctx.apiPost({
                action: 'update_setting',
                key: 'social_auto_drip',
                value: socialAutoDrip ? '0' : '1',
              })
              if (r) {
                ctx.showMsg(
                  socialAutoDrip
                    ? '2-Wave automatic social drip paused (manual posting only).'
                    : '2-Wave Auto Drip enabled: 2 spotlights/day Mon–Wed + Thu Roundup + Fri–Sun reminders!'
                )
                ctx.apiGet()
              }
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn secondary',
            textContent: skipAlc
              ? '✓ Skip 21+ Alcohol Events: ON'
              : 'Skip 21+ Alcohol Events: OFF',
            onClick: async function () {
              var r = await ctx.apiPost({
                action: 'update_setting',
                key: 'facebook_skip_alcohol',
                value: skipAlc ? '0' : '1',
              })
              if (r) {
                ctx.showMsg('Updated 21+ alcohol social safety filter.')
                ctx.apiGet()
              }
            },
          }),
        ]),
      ]
    )
    container.appendChild(topCard)

    // 2. Per-Channel Status & Auto-Publish Toggle Matrix
    var matrixCard = el('div', { className: 'card' }, [
      el('h3', { style: 'margin-bottom:10px;', textContent: 'Connected Platforms & Auto-Publish Switches' }),
    ])

    channels.forEach(function (ch) {
      var isOn = String(settings[ch.settingKey] || '0') === '1'
      var toggleBtn = el('button', {
        type: 'button',
        className: 'btn ' + (isOn ? '' : 'secondary'),
        textContent: isOn ? '✓ Auto-Publish: ON' : 'Auto-Publish: OFF',
        onClick: async function () {
          var r = await ctx.apiPost({
            action: 'update_setting',
            key: ch.settingKey,
            value: isOn ? '0' : '1',
          })
          if (r) {
            ctx.showMsg(ch.label + ' auto-publish turned ' + (isOn ? 'OFF.' : 'ON!'))
            ctx.apiGet()
          }
        },
      })
      var roundupBtn = ch.configured
        ? el('button', {
            type: 'button',
            className: 'btn secondary',
            textContent: 'Post Roundup',
            onClick: async function () {
              roundupBtn.disabled = true
              roundupBtn.textContent = 'Posting...'
              var r = await ctx.apiPost({ action: 'publish_social_roundup', platforms: [ch.platform] })
              roundupBtn.disabled = false
              roundupBtn.textContent = 'Post Roundup'
              if (r && r.ok) {
                ctx.showMsg('Posted Weekend Roundup to ' + ch.label + '!')
                ctx.apiGet()
              }
            },
          })
        : null

      matrixCard.appendChild(
        el(
          'div',
          {
            style:
              'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--sentinel-rule-hairline);',
          },
          [
            el('div', { style: 'min-width:220px;flex:1;' }, [
              el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
                el('strong', { textContent: ch.label }),
                el('span', {
                  className: 'badge ' + (ch.configured ? 'ok' : 'warn'),
                  textContent: ch.configured ? 'CONNECTED' : 'NEEDS CREDENTIALS',
                }),
              ]),
              el('div', { className: 'meta', textContent: ch.detail }),
            ]),
            el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, [roundupBtn, toggleBtn]),
          ]
        )
      )
    })
    container.appendChild(matrixCard)

    // 3. Free Passive RSS (Flipboard / Feedly) + 1-Click Nextdoor & Reddit Copy Box
    var todayIso = new Date().toISOString().slice(0, 10)
    var approved = (state.events || []).filter(function (e) {
      return e.status === 'approved' && e.publish_to_site === 1
    })
    var upcomingPicks = approved
      .filter(function (e) {
        return e.featured_in_newsletter === 1 && (!e.start_date || e.start_date >= todayIso) && (!skipAlc || !e.age_restricted)
      })
      .slice(0, 10)
    var draftList = upcomingPicks.length ? upcomingPicks : approved.filter(function (e) { return !skipAlc || !e.age_restricted }).slice(0, 8)

    function buildNextdoorDraft() {
      var lines = [
        'Hi neighbors! Here are ' + draftList.length + ' verified local events worth getting out of the house for around Independence & Eastern Jackson County:',
        '',
      ]
      draftList.forEach(function (ev) {
        var freeTag = /\bfree\b/i.test(String(ev.price || '')) ? ' (Free)' : ev.price ? ' (' + ev.price + ')' : ''
        lines.push('• ' + ev.title + ' — ' + (ev.date_display || ev.start_date) + ' at ' + ev.venue + freeTag)
      })
      lines.push('')
      lines.push('Full local calendar with maps & times: https://independencesentinel.com/events?utm_source=nextdoor&utm_medium=community')
      lines.push('We also send a free 5-minute Thursday morning short list: https://independencesentinel.com/join?utm_source=nextdoor&utm_medium=community')
      lines.push('')
      lines.push('Did we miss a great local event this weekend? Drop it in the comments!')
      return lines.join('\n')
    }

    function buildRedditDraft() {
      var lines = [
        '**This Weekend in Independence & Eastern Jackson County — ' + draftList.length + ' Verified Local Events**',
        '',
        'Put together the short list of what is worth leaving the house for around Independence, Blue Springs, Lee\'s Summit, Sugar Creek & Eastern Jackson County:',
        '',
      ]
      draftList.forEach(function (ev) {
        var freeTag = /\bfree\b/i.test(String(ev.price || '')) ? ' *(Free)*' : ev.price ? ' *(' + ev.price + ')*' : ''
        lines.push(
          '- **[' +
            ev.title +
            '](https://independencesentinel.com/events/' +
            encodeURIComponent(ev.slug) +
            '?utm_source=reddit&utm_medium=community)** — ' +
            (ev.date_display || ev.start_date) +
            ' @ ' +
            ev.venue +
            freeTag
        )
      })
      lines.push('')
      lines.push('Full searchable calendar (with city & free-only filters): https://independencesentinel.com/events?utm_source=reddit&utm_medium=community')
      lines.push('')
      lines.push('If anyone knows of another community event happening this weekend, feel free to share below!')
      return lines.join('\n')
    }

    var communityBox = el('textarea', {
      className: 'draft-box',
      style: 'min-height:170px;margin-top:10px;',
      value: buildNextdoorDraft(),
    })

    var passiveCard = el('div', { className: 'card' }, [
      el('h3', { style: 'margin-bottom:6px;', textContent: 'Free Passive RSS & 1-Click Community Posts (Nextdoor / Reddit / Flipboard)' }),
      el('p', {
        className: 'meta',
        style: 'margin:0 0 10px;',
        textContent:
          'Connect https://independencesentinel.com/events.xml to Flipboard or Feedly once for automatic free syndication — and use the 1-click copy buttons below for high-converting Nextdoor & Reddit weekend threads.',
      }),
      el('div', { className: 'actions' }, [
        el('button', {
          type: 'button',
          className: 'btn secondary',
          textContent: 'Copy Flipboard/Feedly RSS URL (/events.xml)',
          onClick: function () {
            if (navigator.clipboard) navigator.clipboard.writeText('https://independencesentinel.com/events.xml')
            ctx.showMsg('Copied https://independencesentinel.com/events.xml to clipboard!')
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn',
          textContent: 'Copy Nextdoor Weekend Post',
          onClick: function () {
            var txt = buildNextdoorDraft()
            communityBox.value = txt
            if (navigator.clipboard) navigator.clipboard.writeText(txt)
            ctx.showMsg('Copied Nextdoor weekend roundup to clipboard!')
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn secondary',
          textContent: 'Copy Reddit (r/kansascity) Post',
          onClick: function () {
            var txt = buildRedditDraft()
            communityBox.value = txt
            if (navigator.clipboard) navigator.clipboard.writeText(txt)
            ctx.showMsg('Copied Reddit Markdown weekend roundup to clipboard!')
          },
        }),
      ]),
      communityBox,
    ])
    container.appendChild(passiveCard)

    // 4. Approved Events — One-Click Multi-Channel Publish
    var listCard = el('div', { className: 'card' }, [
      el('h3', {
        style: 'margin-bottom:10px;',
        textContent: 'Approved Events — One-Click Multi-Channel Publish (' + approved.length + ')',
      }),
    ])

    approved.slice(0, 40).forEach(function (ev) {
      var posted = Boolean(ev.fb_post_id)
      var fbBtn = el('button', {
        type: 'button',
        className: 'btn ' + (posted ? 'secondary' : ''),
        textContent: posted ? '✓ FB Posted (Re-post)' : 'Post to Facebook',
        onClick: async function () {
          fbBtn.disabled = true
          fbBtn.textContent = 'Posting...'
          var r = await ctx.apiPost({
            action: 'publish_facebook',
            eventId: ev.id,
            force: posted,
          })
          fbBtn.disabled = false
          if (r && r.ok) {
            ctx.showMsg(
              'Posted "' +
                ev.title +
                '" to Facebook (' +
                (r.postType === 'photo' ? 'Native Photo Post' : 'Link Post') +
                ')! Post ID: ' +
                (r.postId || 'ok')
            )
            ctx.apiGet()
          } else {
            fbBtn.textContent = posted ? '✓ FB Posted (Re-post)' : 'Post to Facebook'
          }
        },
      })

      var allBtn =
        configuredCount > 1
          ? el('button', {
              type: 'button',
              className: 'btn secondary',
              textContent: 'Post to All (' + configuredCount + ')',
              onClick: async function () {
                allBtn.disabled = true
                allBtn.textContent = 'Publishing...'
                var r = await ctx.apiPost({
                  action: 'publish_social',
                  eventId: ev.id,
                  platforms: 'all',
                  force: false,
                })
                allBtn.disabled = false
                allBtn.textContent = 'Post to All (' + configuredCount + ')'
                if (r && r.results) {
                  var okList = r.results.filter(function (x) { return x.ok }).map(function (x) { return x.platform })
                  var errList = r.results.filter(function (x) { return !x.ok }).map(function (x) { return x.platform + ': ' + (x.error || 'err') })
                  ctx.showMsg(
                    (okList.length ? 'Published to: ' + okList.join(', ') + '. ' : '') +
                      (errList.length ? 'Failed: ' + errList.join(' | ') : '')
                  )
                  ctx.apiGet()
                }
              },
            })
          : null

      listCard.appendChild(
        el(
          'div',
          {
            style:
              'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--sentinel-rule-hairline);',
          },
          [
            el('div', {}, [
              el('strong', { textContent: ev.title }),
              ev.featured_in_newsletter
                ? el('span', { className: 'badge ok', style: 'margin-left:6px;', textContent: '★ Thursday Pick' })
                : null,
              ev.age_restricted
                ? el('span', { className: 'badge danger', style: 'margin-left:6px;', textContent: '21+' })
                : null,
              el('div', {
                className: 'meta',
                textContent:
                  ev.date_display +
                  ' · ' +
                  ev.venue +
                  (ev.fb_posted_at ? ' · FB Posted ' + ev.fb_posted_at : ''),
              }),
            ]),
            el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, [fbBtn, allBtn]),
          ]
        )
      )
    })
    container.appendChild(listCard)

    var posts = state.socialPosts || []
    if (posts.length > 0) {
      var logCard = el('div', { className: 'card' }, [
        el('h3', { style: 'margin-bottom:8px;', textContent: 'Recent Multi-Channel Social Activity Log' }),
      ])
      posts.forEach(function (p) {
        logCard.appendChild(
          el('div', {
            className: 'meta',
            style: 'padding:5px 0;border-bottom:1px solid var(--sentinel-rule-hairline);',
            textContent:
              '[' +
              p.status.toUpperCase() +
              '] ' +
              p.created_at +
              ' · ' +
              (p.link_url || '') +
              (p.error_message ? ' — ' + p.error_message : p.external_post_id ? ' (ID ' + p.external_post_id + ')' : ''),
          })
        )
      })
      container.appendChild(logCard)
    }
  }

  /* =========================================================================
     3. COMMUNITY GROUPS & CLUBS DIRECTORY TAB (WITH PUBLISH SWITCH)
     ========================================================================= */
  function renderGroupsTab(ctx) {
    var container = ctx.tabContent
    var state = ctx.state
    container.appendChild(
      makePublishSwitchCard({
        title: 'Community Groups & Clubs Directory',
        subtitle:
          'When OFF, /groups shows a clean Coming Soon page and stays hidden from site navigation and sitemap. Flip ON whenever you are ready!',
        settingKey: 'publish_groups_directory',
        previewHref: '/groups',
        settings: state.settings,
        apiPost: ctx.apiPost,
        apiGet: ctx.apiGet,
        showMsg: ctx.showMsg,
      })
    )

    var editingId = ''
    var nameIn = el('input', { type: 'text', className: 'input', placeholder: 'e.g. Independence Garden Club' })
    var catSel = makeSelect(GROUP_CATS, 'civic')
    var citySel = makeSelect(CITIES, 'Independence')
    var schedIn = el('input', { type: 'text', className: 'input', placeholder: '1st & 3rd Tuesdays · 6:30 p.m.' })
    var locIn = el('input', { type: 'text', className: 'input', placeholder: 'Venue or neighborhood' })
    var webIn = el('input', { type: 'url', className: 'input', placeholder: 'https://...' })
    var emailIn = el('input', { type: 'email', className: 'input', placeholder: 'contact@group.org' })
    var descIn = el('textarea', { className: 'input', rows: '2', placeholder: '1–2 sentences about the club' })
    var formTitle = el('h3', { textContent: 'Add Community Group / Club' })

    var btnSave = el('button', {
      type: 'button',
      className: 'btn',
      textContent: 'Save Group',
      onClick: async function () {
        var r = await ctx.apiPost({
          action: 'save_group',
          id: editingId || undefined,
          name: nameIn.value,
          category: catSel.value,
          city: citySel.value,
          meetingSchedule: schedIn.value,
          location: locIn.value,
          website: webIn.value,
          contactEmail: emailIn.value,
          description: descIn.value,
          active: true,
        })
        if (r) {
          ctx.showMsg('Saved community group "' + nameIn.value + '".')
          ctx.apiGet()
        }
      },
    })

    var btnReset = el('button', {
      type: 'button',
      className: 'btn secondary',
      textContent: 'Clear Form',
      onClick: function () {
        editingId = ''
        formTitle.textContent = 'Add Community Group / Club'
        nameIn.value = ''
        schedIn.value = ''
        locIn.value = ''
        webIn.value = ''
        emailIn.value = ''
        descIn.value = ''
      },
    })

    container.appendChild(
      el('div', { className: 'card' }, [
        formTitle,
        el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
          fieldBox('Group Name *', nameIn),
          fieldBox('Category', catSel),
          fieldBox('City', citySel),
        ]),
        el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
          fieldBox('Meeting Schedule', schedIn),
          fieldBox('Location', locIn),
          fieldBox('Website (https://)', webIn),
          fieldBox('Contact Email', emailIn),
        ]),
        el('div', { style: 'margin-top:10px;' }, [fieldBox('Description', descIn)]),
        el('div', { className: 'actions' }, [btnSave, btnReset]),
      ])
    )

    var groups = state.groups || []
    groups.forEach(function (g) {
      container.appendChild(
        el('div', { className: 'card' }, [
          el('div', { style: 'display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;' }, [
            el('div', {}, [
              el('h3', { textContent: g.name }),
              el('div', {
                className: 'meta',
                textContent:
                  g.category +
                  ' · ' +
                  (g.city || 'Independence') +
                  (g.meeting_schedule ? ' · ' + g.meeting_schedule : '') +
                  (g.location ? ' · ' + g.location : ''),
              }),
              g.description ? el('p', { style: 'margin:6px 0 0;font-size:14px;', textContent: g.description }) : null,
            ]),
            el('span', {
              className: 'badge ' + (g.active ? 'ok' : 'warn'),
              textContent: g.active ? 'Active' : 'Hidden',
            }),
          ]),
          el('div', { className: 'actions' }, [
            el('button', {
              type: 'button',
              className: 'btn secondary',
              textContent: 'Edit',
              onClick: function () {
                editingId = g.id
                formTitle.textContent = 'Editing: ' + g.name
                nameIn.value = g.name || ''
                catSel.value = g.category || 'civic'
                citySel.value = g.city || 'Independence'
                schedIn.value = g.meeting_schedule || ''
                locIn.value = g.location || ''
                webIn.value = g.website || ''
                emailIn.value = g.contact_email || ''
                descIn.value = g.description || ''
                window.scrollTo({ top: 0, behavior: 'smooth' })
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn secondary',
              textContent: g.active ? 'Hide' : 'Restore',
              onClick: async function () {
                var r = await ctx.apiPost({
                  action: 'save_group',
                  id: g.id,
                  name: g.name,
                  category: g.category,
                  city: g.city,
                  meetingSchedule: g.meeting_schedule,
                  location: g.location,
                  website: g.website,
                  contactEmail: g.contact_email,
                  description: g.description,
                  active: !g.active,
                })
                if (r) ctx.apiGet()
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn danger',
              textContent: 'Delete',
              onClick: async function () {
                if (!window.confirm('Delete "' + g.name + '"?')) return
                var r = await ctx.apiPost({ action: 'delete_group', id: g.id })
                if (r) ctx.apiGet()
              },
            }),
          ]),
        ])
      )
    })
  }

  /* =========================================================================
     4. LOCAL BUSINESS DIRECTORY TAB (WITH PUBLISH SWITCH — DEFAULT OFF)
     ========================================================================= */
  function renderDirectoryTab(ctx) {
    var container = ctx.tabContent
    var state = ctx.state
    container.appendChild(
      makePublishSwitchCard({
        title: 'Local Business Directory',
        subtitle:
          'Starts OFF so the business directory stays hidden until you build out listings and flip this switch ON. Signed-in editors can always preview /directory.',
        settingKey: 'publish_business_directory',
        previewHref: '/directory',
        settings: state.settings,
        apiPost: ctx.apiPost,
        apiGet: ctx.apiGet,
        showMsg: ctx.showMsg,
      })
    )

    var editingId = ''
    var nameIn = el('input', { type: 'text', className: 'input', placeholder: 'e.g. Courthouse Exchange' })
    var catSel = makeSelect(DIR_CATS, 'dining')
    var citySel = makeSelect(CITIES, 'Independence')
    var tierSel = makeSelect(
      [
        ['verified', 'Verified (Free / Basic)'],
        ['enhanced', 'Enhanced (Photo, Hours, Link)'],
        ['sponsor', 'Sponsor (Featured Placement)'],
      ],
      'verified'
    )
    var addrIn = el('input', { type: 'text', className: 'input', placeholder: 'Street address, Independence, MO' })
    var phoneIn = el('input', { type: 'tel', className: 'input', placeholder: '(816) 555-0100' })
    var webIn = el('input', { type: 'url', className: 'input', placeholder: 'https://...' })
    var hoursIn = el('input', { type: 'text', className: 'input', placeholder: 'Tue–Sun 11 a.m.–9 p.m.' })
    var imgIn = el('input', { type: 'url', className: 'input', placeholder: 'https://... or /images/...' })
    var taglineIn = el('input', { type: 'text', className: 'input', placeholder: 'Short sponsor tagline (optional)' })
    var descIn = el('textarea', { className: 'input', rows: '2', placeholder: 'Business description' })
    var featCheck = el('input', { type: 'checkbox', style: 'width:16px;height:16px;accent-color:#181512;' })
    var alcCheck = el('input', { type: 'checkbox', style: 'width:16px;height:16px;accent-color:#181512;' })
    var formTitle = el('h3', { textContent: 'Add Local Business Listing' })

    var btnSave = el('button', {
      type: 'button',
      className: 'btn',
      textContent: 'Save Business Listing',
      onClick: async function () {
        var r = await ctx.apiPost({
          action: 'save_directory_listing',
          id: editingId || undefined,
          name: nameIn.value,
          category: catSel.value,
          city: citySel.value,
          tier: tierSel.value,
          address: addrIn.value,
          phone: phoneIn.value,
          website: webIn.value,
          hours: hoursIn.value,
          imageUrl: imgIn.value,
          tagline: taglineIn.value,
          description: descIn.value,
          featuredSponsor: featCheck.checked,
          isAlcoholBusiness: alcCheck.checked,
          active: true,
        })
        if (r) {
          ctx.showMsg('Saved business listing "' + nameIn.value + '".')
          ctx.apiGet()
        }
      },
    })

    var btnReset = el('button', {
      type: 'button',
      className: 'btn secondary',
      textContent: 'Clear Form',
      onClick: function () {
        editingId = ''
        formTitle.textContent = 'Add Local Business Listing'
        nameIn.value = ''
        addrIn.value = ''
        phoneIn.value = ''
        webIn.value = ''
        hoursIn.value = ''
        imgIn.value = ''
        taglineIn.value = ''
        descIn.value = ''
        featCheck.checked = false
        alcCheck.checked = false
      },
    })

    container.appendChild(
      el('div', { className: 'card' }, [
        formTitle,
        el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
          fieldBox('Business Name *', nameIn),
          fieldBox('Category', catSel),
          fieldBox('City', citySel),
          fieldBox('Listing Tier', tierSel),
        ]),
        el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
          fieldBox('Address', addrIn),
          fieldBox('Phone', phoneIn),
          fieldBox('Website (https://)', webIn),
          fieldBox('Hours', hoursIn),
        ]),
        el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
          fieldBox('Photo / Logo URL (auto-mirrored to R2)', imgIn),
          fieldBox('Sponsor Tagline', taglineIn),
        ]),
        el('div', { style: 'margin-top:10px;' }, [fieldBox('Description', descIn)]),
        el('div', { style: 'display:flex;flex-wrap:wrap;gap:18px;margin-top:10px;font-family:var(--sentinel-font-sans);font-size:13px;font-weight:700;' }, [
          el('label', { style: 'display:flex;align-items:center;gap:6px;cursor:pointer;' }, [
            featCheck,
            'Pin as Featured Sponsor',
          ]),
          el('label', { style: 'display:flex;align-items:center;gap:6px;cursor:pointer;' }, [
            alcCheck,
            'Alcohol Business (excluded from student sections)',
          ]),
        ]),
        el('div', { className: 'actions' }, [btnSave, btnReset]),
      ])
    )

    ;(state.directoryListings || []).forEach(function (b) {
      container.appendChild(
        el('div', { className: 'card' }, [
          el('div', { style: 'display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;' }, [
            el('div', {}, [
              el('h3', { textContent: b.name }),
              el('div', {
                className: 'meta',
                textContent:
                  b.tier.toUpperCase() +
                  ' · ' +
                  b.category +
                  ' · ' +
                  (b.city || 'Independence') +
                  (b.address ? ' · ' + b.address : ''),
              }),
              b.tagline ? el('p', { style: 'margin:4px 0 0;font-style:italic;font-size:13.5px;', textContent: b.tagline }) : null,
            ]),
            el('span', {
              className: 'badge ' + (b.active ? 'ok' : 'warn'),
              textContent: b.active ? 'Active' : 'Hidden',
            }),
          ]),
          el('div', { className: 'actions' }, [
            el('button', {
              type: 'button',
              className: 'btn secondary',
              textContent: 'Edit',
              onClick: function () {
                editingId = b.id
                formTitle.textContent = 'Editing: ' + b.name
                nameIn.value = b.name || ''
                catSel.value = b.category || 'other'
                citySel.value = b.city || 'Independence'
                tierSel.value = b.tier || 'verified'
                addrIn.value = b.address || ''
                phoneIn.value = b.phone || ''
                webIn.value = b.website || ''
                hoursIn.value = b.hours || ''
                imgIn.value = b.image_url || ''
                taglineIn.value = b.tagline || ''
                descIn.value = b.description || ''
                featCheck.checked = Boolean(b.featured_sponsor)
                alcCheck.checked = Boolean(b.is_alcohol_business)
                window.scrollTo({ top: 0, behavior: 'smooth' })
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn danger',
              textContent: 'Delete',
              onClick: async function () {
                if (!window.confirm('Delete "' + b.name + '" from the directory?')) return
                var r = await ctx.apiPost({ action: 'delete_directory_listing', id: b.id })
                if (r) ctx.apiGet()
              },
            }),
          ]),
        ])
      )
    })
  }

  /* =========================================================================
     5. STRIPE SPONSORSHIPS & SELF-SERVE FEATURED EVENTS TAB
     ========================================================================= */
  function renderSponsorshipsTab(ctx) {
    var container = ctx.tabContent
    var state = ctx.state
    var settings = state.settings || {}
    var stripe = state.stripeStatus || {}

    container.appendChild(
      makePublishSwitchCard({
        title: 'Self-Serve Sponsorships & Featured Events (/advertise)',
        subtitle:
          'Controls public access to /advertise and the "Sponsor" nav link. Turn OFF anytime to pause bookings.',
        settingKey: 'publish_advertise',
        previewHref: '/advertise',
        settings: settings,
        apiPost: ctx.apiPost,
        apiGet: ctx.apiGet,
        showMsg: ctx.showMsg,
      })
    )

    // Stripe status + configurable published rates
    var issuePriceDollars = ((parseInt(settings.issue_sponsor_price_cents, 10) || 15000) / 100).toFixed(0)
    var featPriceDollars = ((parseInt(settings.featured_event_price_cents, 10) || 3500) / 100).toFixed(0)
    var issuePriceIn = el('input', { type: 'number', min: '5', className: 'input', value: issuePriceDollars })
    var featPriceIn = el('input', { type: 'number', min: '5', className: 'input', value: featPriceDollars })

    container.appendChild(
      el('div', { className: 'card' }, [
        el('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px;' }, [
          el('h3', { textContent: 'Stripe Billing & Published Rate Card' }),
          el('span', {
            className: 'badge ' + (stripe.secretConfigured ? 'ok' : 'warn'),
            textContent: stripe.secretConfigured ? 'STRIPE CHECKOUT LIVE' : 'NEEDS STRIPE_SECRET_KEY',
          }),
          el('span', {
            className: 'badge ' + (stripe.webhookConfigured ? 'ok' : 'warn'),
            textContent: stripe.webhookConfigured ? 'WEBHOOK VERIFIED' : 'NEEDS STRIPE_WEBHOOK_SECRET',
          }),
        ]),
        el('p', {
          className: 'meta',
          style: 'margin:0 0 12px;',
          textContent:
            'Stripe Webhook URL: https://independencesentinel.com/api/stripe-webhook (events: checkout.session.completed, charge.refunded). Add STRIPE_SECRET_KEY & STRIPE_WEBHOOK_SECRET in Cloudflare Pages settings to activate live card checkout.',
        }),
        el('div', { className: 'edit-row' }, [
          fieldBox('Issue Sponsorship Price (USD $)', issuePriceIn),
          fieldBox('Self-Serve Featured Event Price (USD $)', featPriceIn),
        ]),
        el('div', { className: 'actions' }, [
          el('button', {
            type: 'button',
            className: 'btn',
            textContent: 'Save Published Prices',
            onClick: async function () {
              var c1 = Math.round(Number(issuePriceIn.value) * 100)
              var c2 = Math.round(Number(featPriceIn.value) * 100)
              await ctx.apiPost({ action: 'update_setting', key: 'issue_sponsor_price_cents', value: c1 })
              var r = await ctx.apiPost({ action: 'update_setting', key: 'featured_event_price_cents', value: c2 })
              if (r) {
                ctx.showMsg('Updated published prices ($' + (c1 / 100) + ' / $' + (c2 / 100) + ').')
                ctx.apiGet()
              }
            },
          }),
        ]),
      ])
    )

    // Add manual / comped Thursday sponsor form
    var thursdayOpts = (state.upcomingThursdays || []).map(function (t) {
      return [t.iso, t.label]
    })
    var spDateSel = makeSelect(thursdayOpts, state.nextThursdayDate)
    var spBizIn = el('input', { type: 'text', className: 'input', placeholder: 'e.g. Three Trails Lofts' })
    var spWebIn = el('input', { type: 'url', className: 'input', placeholder: 'https://...' })
    var spAddrIn = el('input', { type: 'text', className: 'input', placeholder: 'Address / Square location' })
    var spImgIn = el('input', { type: 'url', className: 'input', placeholder: 'https://... or /images/...' })
    var spCopyIn = el('textarea', { className: 'input', rows: '2', placeholder: '2–3 sentences of sponsor copy' })
    var spHouseCheck = el('input', { type: 'checkbox', style: 'width:16px;height:16px;accent-color:#181512;' })
    var spStatusSel = makeSelect(
      [
        ['comped', 'Comped / House'],
        ['paid', 'Paid'],
      ],
      'comped'
    )

    container.appendChild(
      el('div', { className: 'card' }, [
        el('h3', { textContent: 'Assign Manual / Comped Thursday Issue Sponsor' }),
        el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
          fieldBox('Thursday Edition', spDateSel),
          fieldBox('Business Name *', spBizIn),
          fieldBox('Website *', spWebIn),
          fieldBox('Status', spStatusSel),
        ]),
        el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
          fieldBox('Address', spAddrIn),
          fieldBox('Image URL (auto-mirrored)', spImgIn),
        ]),
        el('div', { style: 'margin-top:10px;' }, [fieldBox('Sponsor Message *', spCopyIn)]),
        el('label', {
          style: 'display:flex;align-items:center;gap:8px;margin-top:8px;font-family:var(--sentinel-font-sans);font-size:13px;font-weight:700;',
        }, [spHouseCheck, 'House business (auto-adds shared-ownership disclosure)']),
        el('div', { className: 'actions' }, [
          el('button', {
            type: 'button',
            className: 'btn',
            textContent: 'Book Thursday Sponsor Slot',
            onClick: async function () {
              var r = await ctx.apiPost({
                action: 'save_sponsorship',
                issueDate: spDateSel.value,
                businessName: spBizIn.value,
                website: spWebIn.value,
                address: spAddrIn.value,
                imageUrl: spImgIn.value,
                offerCopy: spCopyIn.value,
                isHouseBusiness: spHouseCheck.checked,
                status: spStatusSel.value,
              })
              if (r) {
                ctx.showMsg('Booked sponsor slot for ' + spDateSel.value + '!')
                ctx.apiGet()
              }
            },
          }),
        ]),
      ])
    )

    // Existing Thursday Sponsorship bookings
    var sponsorships = state.sponsorships || []
    var spCard = el('div', { className: 'card' }, [
      el('h3', { style: 'margin-bottom:8px;', textContent: 'Thursday Issue Sponsorships (' + sponsorships.length + ')' }),
    ])
    if (sponsorships.length === 0) {
      spCard.appendChild(
        el('p', {
          className: 'meta',
          textContent: 'No booked sponsorships yet — Thursdays default to Three Trails Lofts house sponsor automatically.',
        })
      )
    }
    sponsorships.forEach(function (s) {
      spCard.appendChild(
        el(
          'div',
          {
            style: 'padding:10px 0;border-bottom:1px solid var(--sentinel-rule-hairline);display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;',
          },
          [
            el('div', {}, [
              el('strong', { textContent: s.issue_date + ' — ' + s.business_name }),
              el('span', {
                className: 'badge ' + (s.status === 'paid' || s.status === 'comped' ? 'ok' : 'warn'),
                style: 'margin-left:8px;',
                textContent: s.status.toUpperCase(),
              }),
              el('div', {
                className: 'meta',
                textContent:
                  '$' +
                  ((s.amount_cents || 0) / 100).toFixed(0) +
                  ' · ' +
                  s.contact_email +
                  ' · ' +
                  s.website,
              }),
            ]),
            el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
              s.status !== 'paid'
                ? el('button', {
                    type: 'button',
                    className: 'btn secondary',
                    textContent: 'Mark Paid',
                    onClick: async function () {
                      await ctx.apiPost({ action: 'save_sponsorship', id: s.id, statusOnly: true, status: 'paid' })
                      ctx.apiGet()
                    },
                  })
                : null,
              s.status !== 'cancelled'
                ? el('button', {
                    type: 'button',
                    className: 'btn danger',
                    textContent: 'Cancel Slot',
                    onClick: async function () {
                      await ctx.apiPost({ action: 'save_sponsorship', id: s.id, statusOnly: true, status: 'cancelled' })
                      ctx.apiGet()
                    },
                  })
                : null,
            ]),
          ]
        )
      )
    })
    container.appendChild(spCard)

    // Self-serve Featured Event Orders
    var orders = state.featuredOrders || []
    var foCard = el('div', { className: 'card' }, [
      el('h3', { style: 'margin-bottom:8px;', textContent: 'Self-Serve Featured Event Orders (' + orders.length + ')' }),
    ])
    if (orders.length === 0) {
      foCard.appendChild(
        el('p', {
          className: 'meta',
          textContent: 'No self-serve featured event orders yet. Paid orders from /advertise appear here automatically.',
        })
      )
    }
    orders.forEach(function (o) {
      foCard.appendChild(
        el(
          'div',
          {
            style: 'padding:10px 0;border-bottom:1px solid var(--sentinel-rule-hairline);display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;',
          },
          [
            el('div', {}, [
              el('strong', { textContent: o.title }),
              el('span', {
                className: 'badge ' + (o.status === 'approved' || o.status === 'paid' ? 'ok' : 'warn'),
                style: 'margin-left:8px;',
                textContent: o.status.toUpperCase(),
              }),
              el('div', {
                className: 'meta',
                textContent:
                  o.date_display +
                  ' · ' +
                  o.venue +
                  ' · $' +
                  ((o.amount_cents || 0) / 100).toFixed(0) +
                  ' · ' +
                  o.purchaser_email,
              }),
            ]),
            el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
              o.status !== 'approved'
                ? el('button', {
                    type: 'button',
                    className: 'btn',
                    textContent: 'Approve & Feature Now',
                    onClick: async function () {
                      var r = await ctx.apiPost({ action: 'update_featured_order', id: o.id, status: 'approved' })
                      if (r) {
                        ctx.showMsg('Published "' + o.title + '" as a Featured Event!')
                        ctx.apiGet()
                      }
                    },
                  })
                : null,
              o.status !== 'rejected' && o.status !== 'refunded'
                ? el('button', {
                    type: 'button',
                    className: 'btn danger',
                    textContent: 'Reject / Refund',
                    onClick: async function () {
                      await ctx.apiPost({ action: 'update_featured_order', id: o.id, status: 'rejected' })
                      ctx.apiGet()
                    },
                  })
                : null,
            ]),
          ]
        )
      )
    })
    container.appendChild(foCard)
  }

  /* =========================================================================
     6. UNIFIED INSIGHTS TAB (GSC · GA4 · CLARITY · READER POLL · SPONSOR PROOF)
     ========================================================================= */
  function renderInsightsTab(ctx) {
    var container = ctx.tabContent
    var ins = (ctx.state && ctx.state.insights) || {}
    var fp = ins.firstParty || {
      totalSignals30d: 0,
      uniqueVisitors30d: 0,
      emailClicks30d: 0,
      sponsorClicks30d: 0,
      optedOutCount: 0,
      segments: [],
      cityEngagement: [],
      sponsorPerformance: [],
    }
    var poll = ins.poll || { totalVotes: 0, spotOn: 0, good: 0, tooQuiet: 0, spotOnPct: 0, positivePct: 0, recentComments: [], rankedCategories: [] }
    var analytics = ins.analytics || { recentSnapshots: [], trendingQueries: [], topPages: [] }
    var active = Boolean(ins.learningActive)
    var threshold = ins.learningThreshold || 10

    // 0. First-Party Advertiser Audience Breakdown & Sponsor Click ROI
    var fpCard = el(
      'div',
      {
        className: 'card',
        style: 'border-top:3px solid #181512;background:#fffdf8;',
      },
      [
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;' }, [
          el('div', {}, [
            el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
              el('h3', { textContent: 'First-Party Audience Breakdown (For Advertisers)' }),
              el('span', { className: 'badge ok', textContent: '1ST-PARTY LIVE · ZERO AD PIXELS' }),
            ]),
            el('p', {
              className: 'meta',
              style: 'margin:6px 0 0;',
              textContent:
                'Built directly from first-party website views, bookmarks, outbound clicks, signed Thursday newsletter clicks (/api/r), and reader preferences. Advertisers see only aggregated local segments and verified sponsor clicks — never individual emails.',
            }),
          ]),
        ]),
        el(
          'div',
          {
            style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:14px;',
          },
          [
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: String(fp.totalSignals30d) }),
              el('div', { className: 'stat-lbl', textContent: 'First-Party Signals (30d)' }),
            ]),
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: String(fp.uniqueVisitors30d) }),
              el('div', { className: 'stat-lbl', textContent: 'Active Local Readers (30d)' }),
            ]),
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: String(fp.emailClicks30d) }),
              el('div', { className: 'stat-lbl', textContent: 'Tracked Email Clicks (30d)' }),
            ]),
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: String(fp.sponsorClicks30d) }),
              el('div', { className: 'stat-lbl', textContent: 'Verified Sponsor Clicks (30d)' }),
            ]),
          ]
        ),
      ]
    )

    if (fp.segments && fp.segments.length > 0) {
      fpCard.appendChild(
        el('div', {
          style: 'margin-top:16px;font-family:var(--sentinel-font-sans);font-size:11.5px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:var(--sentinel-brass-deep);',
          textContent: 'Addressable Reader Segments & Matching Advertiser Verticals',
        })
      )
      var segList = el('div', { style: 'display:grid;gap:8px;margin-top:10px;' })
      fp.segments.forEach(function (seg) {
        var barPct = Math.min(100, Math.max(seg.signals30d > 0 || seg.addressableSubs > 0 ? 4 : 0, Number(seg.sharePct) || 0))
        segList.appendChild(
          el(
            'div',
            {
              style: 'padding:9px 12px;background:var(--sentinel-paper-warm);border:1px solid var(--sentinel-rule-soft);',
            },
            [
              el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:baseline;' }, [
                el('strong', { style: 'font-size:13.5px;', textContent: seg.label }),
                el('span', {
                  className: 'meta',
                  style: 'font-weight:700;color:#181512;',
                  textContent:
                    seg.sharePct +
                    '% share · ' +
                    seg.signals30d +
                    ' 30d signals · ' +
                    seg.addressableSubs +
                    ' opted-in readers',
                }),
              ]),
              el('div', { style: 'height:6px;background:#e5dac6;margin:6px 0 5px;overflow:hidden;' }, [
                el('div', {
                  style: 'height:100%;width:' + barPct + '%;background:#8b6b2e;',
                }),
              ]),
              el('div', {
                className: 'meta',
                style: 'font-size:12px;',
                textContent: 'Best Advertiser Fit: ' + seg.advertiserFit,
              }),
            ]
          )
        )
      })
      fpCard.appendChild(segList)
    }

    if (fp.cityEngagement && fp.cityEngagement.length > 0) {
      fpCard.appendChild(
        el('div', {
          style: 'margin-top:16px;font-family:var(--sentinel-font-sans);font-size:11.5px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:var(--sentinel-brass-deep);',
          textContent: 'City Demand & Local Reach (Eastern Jackson County)',
        })
      )
      var cityWrap = el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;' })
      fp.cityEngagement.forEach(function (c) {
        cityWrap.appendChild(
          el('span', {
            className: 'badge',
            style: 'background:#f7f1e6;color:#181512;border:1px solid #d6cab5;padding:5px 10px;',
            textContent: c.label + ': ' + c.subscriberCount + ' subs · ' + c.signals30d + ' clicks/views',
          })
        )
      })
      fpCard.appendChild(cityWrap)
    }

    if (fp.sponsorPerformance && fp.sponsorPerformance.length > 0) {
      fpCard.appendChild(
        el('div', {
          style: 'margin-top:16px;font-family:var(--sentinel-font-sans);font-size:11.5px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:var(--sentinel-brass-deep);',
          textContent: 'Verified Sponsor Click Performance (Last 30 Days)',
        })
      )
      fp.sponsorPerformance.forEach(function (sp) {
        fpCard.appendChild(
          el('div', {
            className: 'meta',
            style: 'padding:6px 0;border-bottom:1px solid var(--sentinel-rule-hairline);font-weight:700;color:#181512;',
            textContent:
              sp.label +
              ' — ' +
              sp.totalClicks +
              ' total clicks (' +
              sp.emailClicks +
              ' email · ' +
              sp.siteClicks +
              ' site)',
          })
        )
      })
    }

    if (fp.optedOutCount > 0) {
      fpCard.appendChild(
        el('div', {
          className: 'meta',
          style: 'margin-top:10px;',
          textContent: 'Privacy note: ' + fp.optedOutCount + ' active subscriber(s) opted out of first-party tracking (honored automatically).',
        })
      )
    }
    container.appendChild(fpCard)

    // 1. Reader Poll & Automatic Selection Learning Loop Card
    var pollCard = el(
      'div',
      {
        className: 'card',
        style: 'border-top:3px solid ' + (active ? '#1f5c35' : '#8b6b2e') + ';',
      },
      [
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;' }, [
          el('div', {}, [
            el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
              el('h3', { textContent: 'Reader Poll & Automatic Gatherer Learning Loop' }),
              el('span', {
                className: 'badge ' + (active ? 'ok' : 'warn'),
                textContent: active
                  ? 'LEARNING LOOP ACTIVE'
                  : 'COLLECTING BASELINE (' + poll.totalVotes + ' / ' + threshold + ' POLL VOTES)',
              }),
            ]),
            el('p', {
              className: 'meta',
              style: 'margin:6px 0 0;',
              textContent:
                'Every Thursday email includes a 1-click poll (Spot On / Good / Too Quiet). Once 10+ poll votes, 25+ first-party clicks, or GSC/GA4 analytics are collected, our AI event gatherer automatically prioritizes the categories, cities, and topics readers click and rate most.',
            }),
          ]),
        ]),
        el(
          'div',
          {
            style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:14px;',
          },
          [
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: String(poll.totalVotes) }),
              el('div', { className: 'stat-lbl', textContent: 'Total Poll Votes' }),
            ]),
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: poll.spotOnPct + '%' }),
              el('div', { className: 'stat-lbl', textContent: 'Spot On (' + poll.spotOn + ')' }),
            ]),
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: poll.positivePct + '%' }),
              el('div', { className: 'stat-lbl', textContent: 'Positive (Spot On + Good)' }),
            ]),
            el('div', { className: 'stat-card' }, [
              el('div', { className: 'stat-num', textContent: String(poll.tooQuiet) }),
              el('div', { className: 'stat-lbl', textContent: 'Too Quiet' }),
            ]),
          ]
        ),
        ins.gathererHint
          ? el('div', {
              className: 'meta',
              style: 'margin-top:12px;padding:10px 12px;background:var(--sentinel-paper-warm);border-left:3px solid var(--sentinel-brass);',
              textContent: 'Active Gatherer Guidance: ' + ins.gathererHint,
            })
          : null,
      ]
    )

    if (poll.recentComments && poll.recentComments.length > 0) {
      pollCard.appendChild(
        el('div', {
          style: 'margin-top:14px;font-family:var(--sentinel-font-sans);font-size:11.5px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:var(--sentinel-brass-deep);',
          textContent: 'Recent Reader Comments',
        })
      )
      poll.recentComments.forEach(function (c) {
        pollCard.appendChild(
          el('div', {
            className: 'meta',
            style: 'padding:6px 0;border-bottom:1px solid var(--sentinel-rule-hairline);',
            textContent: '[' + c.rating.toUpperCase() + ' · ' + c.issueSlug + '] "' + c.comment + '"',
          })
        )
      })
    }
    container.appendChild(pollCard)

    // 2. Import Google Search Console, GA4 & Microsoft Clarity Data
    var srcSel = makeSelect(
      [
        ['gsc', 'Google Search Console (Queries.csv or Pages.csv)'],
        ['ga4', 'Google Analytics 4 (Pages / Engagement CSV)'],
        ['clarity', 'Microsoft Clarity (Summary UX Metrics)'],
      ],
      'gsc'
    )
    var periodIn = el('input', {
      type: 'text',
      className: 'input',
      value: 'Last 28 days (' + new Date().toISOString().slice(0, 10) + ')',
    })
    var csvIn = el('textarea', {
      className: 'input',
      rows: '5',
      placeholder:
        'Paste exported CSV rows directly from Google Search Console (Top queries,Clicks,Impressions,CTR,Position) or GA4, OR leave blank for Clarity manual summary below...',
    })
    var fileIn = el('input', {
      type: 'file',
      accept: '.csv,text/csv,text/plain',
      className: 'input',
    })
    fileIn.addEventListener('change', function () {
      var f = fileIn.files && fileIn.files[0]
      if (!f) return
      var reader = new FileReader()
      reader.onload = function () {
        csvIn.value = String(reader.result || '').slice(0, 110000)
      }
      reader.readAsText(f)
    })
    var claritySessionsIn = el('input', { type: 'number', className: 'input', placeholder: 'e.g. 420' })
    var clarityScrollIn = el('input', { type: 'number', className: 'input', placeholder: 'e.g. 68' })
    var notesIn = el('input', {
      type: 'text',
      className: 'input',
      placeholder: 'Optional editorial takeaway or sponsor note',
    })

    var importCard = el('div', { className: 'card' }, [
      el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;' }, [
        el('h3', { textContent: 'Import Google Search Console, GA4 & Microsoft Clarity Data' }),
        el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;' }, [
          el('a', {
            href: 'https://search.google.com/search-console/performance/search-analytics?resource_id=sc-domain%3Aindependencesentinel.com',
            target: '_blank',
            rel: 'noopener',
            className: 'btn secondary',
            style: 'text-decoration:none;',
            textContent: 'Open Search Console ↗',
          }),
          el('a', {
            href: 'https://analytics.google.com/',
            target: '_blank',
            rel: 'noopener',
            className: 'btn secondary',
            style: 'text-decoration:none;',
            textContent: 'Open GA4 ↗',
          }),
          el('a', {
            href: 'https://clarity.microsoft.com/projects/view/zt8yjwy2i6/dashboard',
            target: '_blank',
            rel: 'noopener',
            className: 'btn secondary',
            style: 'text-decoration:none;',
            textContent: 'Open Clarity ↗',
          }),
        ]),
      ]),
      el('p', {
        className: 'meta',
        style: 'margin:8px 0 12px;',
        textContent:
          'Export CSV from Google Search Console or GA4 and drop/paste it below. Imported queries & top event pages automatically guide future event gathering and populate your Sponsor Proof card.',
      }),
      el('div', { className: 'edit-row' }, [
        fieldBox('Data Source', srcSel),
        fieldBox('Period Label', periodIn),
        fieldBox('Upload CSV File (Optional)', fileIn),
      ]),
      el('div', { style: 'margin-top:10px;' }, [fieldBox('Paste CSV Data (GSC or GA4)', csvIn)]),
      el('div', { className: 'edit-row', style: 'margin-top:10px;' }, [
        fieldBox('Clarity Sessions (Optional)', claritySessionsIn),
        fieldBox('Clarity Avg Scroll % (Optional)', clarityScrollIn),
        fieldBox('Notes', notesIn),
      ]),
      el('div', { className: 'actions' }, [
        el('button', {
          type: 'button',
          className: 'btn',
          textContent: 'Import Analytics Snapshot',
          onClick: async function () {
            var overrides = {}
            if (claritySessionsIn.value) overrides.sessions = Number(claritySessionsIn.value)
            if (clarityScrollIn.value) overrides.scrollDepthPct = Number(clarityScrollIn.value)
            var r = await ctx.apiPost({
              action: 'import_analytics',
              source: srcSel.value,
              periodLabel: periodIn.value,
              csvText: csvIn.value,
              summaryOverrides: Object.keys(overrides).length > 0 ? overrides : undefined,
              notes: notesIn.value,
            })
            if (r) {
              ctx.showMsg(
                'Imported ' +
                  r.source.toUpperCase() +
                  ' snapshot (' +
                  (r.queriesImported || 0) +
                  ' queries, ' +
                  (r.pagesImported || 0) +
                  ' pages)!'
              )
              ctx.apiGet()
            }
          },
        }),
      ]),
    ])
    container.appendChild(importCard)

    // 3. Auto-Generated Sponsor Proof Card
    var pitchBox = el('textarea', {
      className: 'draft-box',
      readonly: true,
      style: 'min-height:150px;',
    })
    pitchBox.value = ins.sponsorPitchText || 'No metrics collected yet.'

    var copyPitchBtn = el('button', {
      type: 'button',
      className: 'btn secondary',
      textContent: 'Copy Sponsor Proof Summary',
      onClick: function () {
        if (navigator.clipboard) {
          navigator.clipboard.writeText(pitchBox.value).catch(function () {})
        }
        copyPitchBtn.textContent = 'Copied to Clipboard ✓'
        setTimeout(function () {
          copyPitchBtn.textContent = 'Copy Sponsor Proof Summary'
        }, 2200)
      },
    })

    container.appendChild(
      el('div', { className: 'card' }, [
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;' }, [
          el('h3', { textContent: 'Auto-Generated Sponsor Proof & Pitch Summary' }),
          copyPitchBtn,
        ]),
        pitchBox,
      ])
    )

    // 4. Trending GSC Queries & Recent Snapshots
    if ((analytics.trendingQueries && analytics.trendingQueries.length > 0) || (analytics.recentSnapshots && analytics.recentSnapshots.length > 0)) {
      var histCard = el('div', { className: 'card' }, [
        el('h3', { style: 'margin-bottom:8px;', textContent: 'Imported Search Queries & Analytics History' }),
      ])
      if (analytics.trendingQueries && analytics.trendingQueries.length > 0) {
        analytics.trendingQueries.forEach(function (q) {
          histCard.appendChild(
            el('div', {
              className: 'meta',
              style: 'padding:5px 0;border-bottom:1px solid var(--sentinel-rule-hairline);',
              textContent:
                'Query: "' +
                q.query +
                '" · ' +
                q.clicks +
                ' clicks · ' +
                q.impressions +
                ' impressions · Pos ' +
                q.position,
            })
          )
        })
      }
      ;(analytics.recentSnapshots || []).forEach(function (sn) {
        histCard.appendChild(
          el('div', {
            className: 'meta',
            style: 'padding:6px 0;border-bottom:1px solid var(--sentinel-rule-hairline);font-weight:700;',
            textContent:
              '[' +
              sn.source.toUpperCase() +
              '] ' +
              sn.periodLabel +
              ' · ' +
              JSON.stringify(sn.summary),
          })
        )
      })
      container.appendChild(histCard)
    }
  }

  window.SentinelEditorGrowth = {
    renderComposeTab: renderComposeTab,
    renderFacebookTab: renderFacebookTab,
    renderGroupsTab: renderGroupsTab,
    renderDirectoryTab: renderDirectoryTab,
    renderSponsorshipsTab: renderSponsorshipsTab,
    renderInsightsTab: renderInsightsTab,
  }
})()
