/**
 * The Independence Sentinel | Thursday Newsletter HTML & Text Composer
 *
 * Auto-builds a table-based, 600px email-client-safe HTML edition (and plain-text version)
 * directly from D1 `featured_in_newsletter = 1` approved events and the active Thursday
 * sponsor (paid Stripe `issue_sponsorships` row or default house sponsor Three Trails Lofts).
 *
 * Uses {{PREFERENCES_URL}} and {{UNSUBSCRIBE_URL}} tokens personalized per-recipient by the Worker.
 */

import { buildGoogleCalendarUrl, buildIcsDownloadUrl } from './calendar-links.js'
import { getHolidayContextForDate } from './holidays.js'
import { signTrackedRedirectUrl } from './track-sign.js'

const SITE_ORIGIN = 'https://independencesentinel.com'

const CATEGORY_LABELS = {
  'arts-culture': 'Arts & Culture',
  'food-markets': 'Dining & Markets',
  family: 'Family & Kids',
  outdoors: 'Parks & Outdoors',
  community: 'Civic & Community',
  music: 'Live Music',
  history: 'Historic Sites',
  schools: 'Schools',
}

export function getNextThursdayIso(now = new Date()) {
  const chicagoParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const [y, m, d] = chicagoParts.split('-').map((n) => parseInt(n, 10))
  const localNoon = new Date(Date.UTC(y, m - 1, d, 18, 0, 0))
  const dow = localNoon.getUTCDay() // 0=Sun..4=Thu..6=Sat
  const delta = (4 - dow + 7) % 7
  localNoon.setUTCDate(localNoon.getUTCDate() + delta)
  return localNoon.toISOString().slice(0, 10)
}

export function getUpcomingThursdays(count = 10, now = new Date()) {
  const first = getNextThursdayIso(now)
  const [y, m, d] = first.split('-').map((n) => parseInt(n, 10))
  const out = []
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(y, m - 1, d + i * 7, 18, 0, 0))
    const iso = dt.toISOString().slice(0, 10)
    const label = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(dt)
    out.push({ iso, label: `Thu, ${label}` })
  }
  return out
}

function toRoman(num) {
  const table = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ]
  let n = Math.max(1, Math.floor(num))
  let out = ''
  for (const [val, sym] of table) {
    while (n >= val) {
      out += sym
      n -= val
    }
  }
  return out
}

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function absUrl(pathOrUrl) {
  if (!pathOrUrl) return ''
  const raw = String(pathOrUrl).trim()
  if (/^https?:\/\//i.test(raw)) return raw
  if (raw.startsWith('/')) return `${SITE_ORIGIN}${raw}`
  return `${SITE_ORIGIN}/${raw}`
}

function formatIssueDate(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return 'Thursday Edition'
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10))
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d, 18, 0, 0)))
}

function detectEventCitySlug(ev) {
  const hay = `${ev.venue || ''} ${ev.source_name || ''} ${ev.title || ''}`.toLowerCase()
  if (/blue springs/.test(hay)) return 'blue-springs'
  if (/lee'?s summit/.test(hay)) return 'lees-summit'
  if (/sugar creek/.test(hay)) return 'sugar-creek'
  if (/grain valley/.test(hay)) return 'grain-valley'
  if (/raytown/.test(hay)) return 'raytown'
  if (/oak grove/.test(hay)) return 'oak-grove'
  return 'independence'
}

function defaultHouseSponsor() {
  return {
    business_name: 'Three Trails Lofts | Stay Right on Independence Square',
    address: '208 ½ W Lexington Ave · On Historic Independence Square',
    website: 'https://threetrailslofts.com',
    offer_copy:
      'Hosting out-of-town family or planning a weekend in Independence? Stay in a fully furnished historic loft steps from 20+ restaurants, local shops, and the Truman Library. Book direct at threetrailslofts.com to skip Airbnb and VRBO fees and save 10–15%.',
    image_url: `${SITE_ORIGIN}/images/sponsors/three-trails-lofts.webp`,
    cta_label: 'Book Direct at Three Trails Lofts →',
    disclosure_text:
      'Three Trails Lofts and The Independence Sentinel share an owner. Our own businesses appear only in spots clearly marked "Sponsor." Sponsors never choose the editorial picks.',
    is_house_business: 1,
  }
}

const SENTINEL_INTRO_BANK = [
  'Here is your short list of what is worth leaving the house for between now and Monday, focused on Independence with standout picks from across Eastern Jackson County. Our mission, just like The Sentinel Room, is to bring people back together for in-person experiences so we can reconnect like humans in the real world. Every listing is verified against official local sources.',
  'Your couch has worked hard all week and honestly deserves a weekend off. Below is our verified short list of what is worth putting real shoes on for across Independence and Eastern Jackson County, built to get neighbors back in the same room again.',
  'Here is your official permission slip to close the laptop, ignore at least half your chores, and get out the door between now and Monday. We checked the official calendars across Independence and Eastern Jackson County so you do not have to guess what is actually happening.',
  'Before the weekend quietly vanishes into errands and doomscrolling, here are the local gatherings actually worth circling on the fridge. Every stop below is verified against official venues across Independence and Eastern Jackson County: real places to run into real neighbors.',
  'Good news: you do not have to fight highway traffic across the state line to have a great weekend. We combed through official local calendars across Independence and Eastern Jackson County to pull the strongest in-person picks between now and Monday.',
  'Somebody in your house is about to ask "what should we do this weekend?" and for once, you will have an actual answer ready. Here is our verified Independence and Eastern Jackson County lineup, built to trade a little screen time for real face time.',
  'Consider this your Thursday nudge to leave the group chat and meet up in person instead. We verified the times, venues, and admission details across Independence and Eastern Jackson County so all you have to do is pick one and show up.',
  'A hometown only feels like a hometown when people actually leave their driveways. Below are our favorite verified happenings across Independence and Eastern Jackson County between now and Monday. Zero rumor-mill listings; every detail is checked at the source.',
  'We did the squinting at PDF calendars and buried municipal schedules so you do not have to. Here is everything actually worth your weekend across Independence and Eastern Jackson County, freshly verified and ready for your calendar.',
  'If your weekend plan currently consists of "maybe Costco and see what happens," allow us to gently intervene. Below are our verified local picks across Independence and Eastern Jackson County, built to get real people together in real rooms.',
  'Phones are great for checking the weather, terrible for replacing actual neighbors. Here is our verified Thursday short list across Independence and Eastern Jackson County. Grab a friend, pick a stop, and go be part of the room.',
  'No algorithm picked this list, and nobody paid to be an editorial pick. Just a verified Thursday dispatch of what is genuinely worth showing up for around Independence and Eastern Jackson County between now and Monday.',
  'Think of this as the friendly tap on the shoulder reminding you that good things are happening ten minutes from your front door. Every listing below is verified against official local sources across Independence and Eastern Jackson County.',
  'Between now and Monday there is far too much good local stuff happening to spend the whole weekend arguing with the thermostat. Here is our verified Independence and Eastern Jackson County lineup, checked at the source before we hit send.',
  'The best weekends around here rarely need a big budget or a long drive, just a heads-up before Saturday slips away. Here is what we verified across Independence and Eastern Jackson County for the days ahead.',
  'Here is your weekly antidote to "there is nothing to do around here." We verified every venue, start time, and price below across Independence and Eastern Jackson County. Pick one, invite somebody you actually like, and get out there.',
]

function buildRotatingSentinelSubject(issueNumber, eventCount, dateLabel, holiday = null) {
  const shortDate = String(dateLabel || '').replace(/,\s*\d{4}$/, '')
  const n = Math.max(1, Number(eventCount) || 0)
  if (holiday && typeof holiday.subject === 'function') {
    return holiday.subject(n, shortDate)
  }
  const templates = [
    `This weekend in Independence: ${n} verified local picks (${shortDate})`,
    `${n} reasons to put on real shoes this weekend (${shortDate})`,
    `Your Independence weekend plan: ${n} verified picks (${shortDate})`,
    `Skip the scroll: ${n} verified things to do around Independence (${shortDate})`,
    `Worth leaving the house for: ${n} verified local picks (${shortDate})`,
    `What’s actually happening this weekend: ${n} verified picks (${shortDate})`,
    `Real plans, zero guesswork: ${n} Independence picks (${shortDate})`,
    `The Thursday Short List: ${n} verified weekend picks (${shortDate})`,
  ]
  const idx = (Math.max(1, Number(issueNumber) || 1) - 1) % templates.length
  return templates[idx]
}

function buildRotatingSentinelIntro(issueNumber, weatherLine, events, holiday = null) {
  if (holiday && holiday.fallbackIntro) {
    return `{{GREETING}}\n\n${holiday.fallbackIntro}`
  }
  const idx = (Math.max(1, Number(issueNumber) || 1) - 1) % SENTINEL_INTRO_BANK.length
  let body = SENTINEL_INTRO_BANK[idx]
  // Gently weave in a quick weather/highlight teaser on rotating weeks if weather is present
  if (weatherLine && idx % 2 === 1 && Array.isArray(events) && events.length > 0) {
    const firstTitle = String(events[0].title || '').trim()
    if (firstTitle) {
      body += ` Highlights kick off with ${firstTitle}, and the weekend forecast is right above.`
    }
  }
  return `{{GREETING}}\n\n${body}`
}

export async function buildNewsletterIssue({
  issueNumber = 1,
  issueDate = getNextThursdayIso(),
  subject = '',
  previewText = '',
  introNote = '',
  weatherLine = '',
  events = [],
  sponsor = null,
  signKey = '',
}) {
  const volumeNum = Math.floor((Math.max(1, issueNumber) - 1) / 52) + 1
  const issueInVol = ((Math.max(1, issueNumber) - 1) % 52) + 1
  const volLabel = `VOL. ${toRoman(volumeNum)}. · NO. ${issueInVol}.`
  const issueSlug = `issue-${String(Math.max(1, issueNumber)).padStart(3, '0')}`
  const dateLabel = formatIssueDate(issueDate)
  const webArchiveUrl = `${SITE_ORIGIN}/issues/${encodeURIComponent(issueSlug)}`
  const holiday = getHolidayContextForDate(issueDate)

  const resolvedSubject =
    subject.trim() || buildRotatingSentinelSubject(issueNumber, events.length, dateLabel, holiday)
  const resolvedPreview =
    previewText.trim() ||
    (events.length > 0
      ? events
          .slice(0, 3)
          .map((e) => e.title)
          .join(', ') + ', and more across Independence & Eastern Jackson County.'
      : 'Your free Thursday weekend guide for Independence & Eastern Jackson County.')
  const rawIntro = introNote.trim()
  const resolvedIntro = rawIntro
    ? rawIntro.includes('{{GREETING}}')
      ? rawIntro
      : `{{GREETING}}\n\n${rawIntro}`
    : buildRotatingSentinelIntro(issueNumber, weatherLine, events, holiday)

  const activeSponsor = sponsor
    ? {
        business_name: sponsor.business_name,
        address: sponsor.address || '',
        website: sponsor.website || SITE_ORIGIN,
        offer_copy: sponsor.offer_copy || '',
        image_url: sponsor.image_url ? absUrl(sponsor.image_url) : '',
        cta_label: `Visit ${sponsor.business_name} →`,
        disclosure_text:
          sponsor.disclosure_text ||
          (sponsor.is_house_business
            ? `${sponsor.business_name} and The Independence Sentinel share an owner. Sponsors never choose editorial picks.`
            : `Paid issue sponsorship by ${sponsor.business_name}. Sponsors never choose editorial picks.`),
        is_house_business: sponsor.is_house_business ? 1 : 0,
      }
    : defaultHouseSponsor()

  const introParagraphsHtml = resolvedIntro
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:1.68;color:#2a241d;">${escHtml(
          p
        ).replace(/\n/g, '<br />')}</p>`
    )
    .join('\n')

  const eventCardsArr = await Promise.all(
    events.map(async (ev) => {
      const rawEventUrl = `${SITE_ORIGIN}/events/${encodeURIComponent(ev.slug)}`
      const catSlug = ev.category_slug || 'community'
      const citySlug = detectEventCitySlug(ev)
      const eventUrl = signKey
        ? await signTrackedRedirectUrl(
            {
              u: rawEventUrl,
              t: 'event',
              s: ev.slug,
              c: catSlug,
              city: citySlug,
              i: issueSlug,
              a21: Boolean(ev.age_restricted),
            },
            signKey
          )
        : rawEventUrl
      const rawGcalUrl = buildGoogleCalendarUrl(ev)
      const gcalUrl = signKey
        ? await signTrackedRedirectUrl(
            {
              u: rawGcalUrl,
              t: 'calendar',
              s: ev.slug,
              c: catSlug,
              city: citySlug,
              i: issueSlug,
              a21: Boolean(ev.age_restricted),
            },
            signKey
          )
        : rawGcalUrl
      const icsUrl = buildIcsDownloadUrl(ev)
      const catLabel = CATEGORY_LABELS[catSlug] || 'Community'
      const isFree = /\bfree\b/i.test(String(ev.price || ''))
      const imgUrl = ev.image_url ? absUrl(ev.image_url) : ''
      const takeText = String(ev.sentinel_take || '').trim()
      const descText = String(ev.description || '').trim()

      const badges = [
        ev.is_paid_featured
          ? `<span style="display:inline-block;background:#8b6b2e;color:#fffdf8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;padding:2px 7px;margin-right:6px;">Sponsored Event</span>`
          : '',
        isFree
          ? `<span style="display:inline-block;background:#e7f3eb;color:#1f5c35;border:1px solid #b9dec5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;padding:2px 7px;margin-right:6px;">Free</span>`
          : '',
        ev.age_restricted
          ? `<span style="display:inline-block;background:#181512;color:#f4ecdd;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;padding:2px 7px;margin-right:6px;">21+</span>`
          : '',
        `<span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#5f4718;">${escHtml(
          catLabel
        )}</span>`,
      ]
        .filter(Boolean)
        .join('')

      const isLogoBanner = /(?:logo|mymcpl|mcpl)/i.test(imgUrl)

      return `<!-- SENTINEL_EVENT_START city="${citySlug}" cat="${catSlug}" paid="${ev.is_paid_featured ? '1' : '0'}" -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;background:#fffdf8;border:1px solid #d6cab5;border-top:2px solid #181512;">
        ${
          imgUrl && !ev.age_restricted
            ? isLogoBanner
              ? `<tr>
                  <td align="center" style="padding:16px 24px;background:#ffffff;border-bottom:1px solid #dfd4c0;">
                    <a href="${escHtml(eventUrl)}" style="display:inline-block;text-decoration:none;">
                      <img src="${escHtml(imgUrl)}" alt="${escHtml(
                  ev.title
                )}" style="display:block;max-width:260px;max-height:110px;width:auto;height:auto;border:0;margin:0 auto;" />
                    </a>
                  </td>
                </tr>`
              : `<tr>
                  <td style="padding:0;border-bottom:1px solid #dfd4c0;">
                    <a href="${escHtml(eventUrl)}" style="display:block;text-decoration:none;">
                      <img src="${escHtml(imgUrl)}" alt="${escHtml(
                  ev.title
                )}" width="558" style="display:block;width:100%;max-width:558px;height:auto;border:0;" />
                    </a>
                  </td>
                </tr>`
            : ''
        }
        <tr>
          <td style="padding:11px 18px;background:#f7f1e6;border-bottom:1px solid #dfd4c0;">
            <div style="margin:0 0 5px;line-height:1.45;">${badges}</div>
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#181512;line-height:1.35;">
              ${escHtml(ev.date_display || ev.start_date)}
            </div>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 18px 18px;">
            <h3 style="margin:0 0 6px;font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:700;line-height:1.25;color:#181512;">
              <a href="${escHtml(eventUrl)}" style="color:#181512;text-decoration:none;">${escHtml(
        ev.title
      )}</a>
            </h3>
            <p style="margin:0 0 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:13px;font-weight:600;color:#575046;line-height:1.45;">
              ${escHtml(ev.venue)}${ev.price ? ` &middot; ${escHtml(ev.price)}` : ''}
            </p>
            ${
              takeText
                ? `<div style="margin:0 0 12px;padding:10px 14px;background:#faf6ee;border-left:3px solid #8b6b2e;">
                    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:10.5px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#5f4718;margin-bottom:4px;">The Sentinel&rsquo;s Take</div>
                    <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.6;color:#2a241d;">${escHtml(
                      takeText
                    )}</p>
                  </div>`
                : descText
                  ? `<p style="margin:0 0 12px;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.6;color:#2a241d;">${escHtml(
                      descText
                    )}</p>`
                  : ''
            }
            <p style="margin:0 0 ${!ev.age_restricted ? '4px' : '0'};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;line-height:1.5;">
              <a href="${escHtml(eventUrl)}" style="color:#5f4718;text-decoration:underline;white-space:nowrap;">Details &amp; Directions &rarr;</a>
            </p>
            ${
              !ev.age_restricted
                ? `<p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;line-height:1.75;color:#575046;">
                    <a href="${escHtml(gcalUrl)}" style="color:#181512;text-decoration:underline;white-space:nowrap;">+ Google Calendar</a>&nbsp;&nbsp;&middot;&nbsp;&nbsp;<a href="${escHtml(icsUrl)}" style="color:#181512;text-decoration:underline;white-space:nowrap;">+ Apple / Outlook (.ics)</a>
                  </p>`
                : ''
            }
          </td>
        </tr>
      </table><!-- SENTINEL_EVENT_END -->`
    })
  )
  const eventCardsHtml = eventCardsArr.join('\n')

  const sponsorSlug = String(activeSponsor.business_name || 'sponsor')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
  const trackedSponsorUrl = signKey
    ? await signTrackedRedirectUrl(
        {
          u: activeSponsor.website,
          t: 'sponsor',
          s: sponsorSlug,
          c: 'sponsor',
          city: 'independence',
          i: issueSlug,
          a21: false,
        },
        signKey
      )
    : activeSponsor.website

  const sponsorHtml = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 8px;background:#f2e8d5;border:1px solid #c9b794;border-left:4px solid #8b6b2e;">
      <tr>
        <td style="padding:16px 20px;">
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:#5f4718;padding-bottom:8px;border-bottom:1px solid #d6c5a3;margin-bottom:12px;">
            Sponsor${activeSponsor.address ? ` &middot; ${escHtml(activeSponsor.address)}` : ''}
          </div>
          ${
            activeSponsor.image_url
              ? `<p style="margin:0 0 12px;"><a href="${escHtml(trackedSponsorUrl)}"><img src="${escHtml(
                  activeSponsor.image_url
                )}" alt="${escHtml(
                  activeSponsor.business_name
                )}" width="516" style="display:block;width:100%;max-width:516px;height:auto;border:1px solid #c9b794;" /></a></p>`
              : ''
          }
          <h3 style="margin:0 0 8px;font-family:Georgia,'Times New Roman',serif;font-size:19px;font-weight:700;color:#181512;">
            ${escHtml(activeSponsor.business_name)}
          </h3>
          <p style="margin:0 0 14px;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.62;color:#2a241d;">
            ${escHtml(activeSponsor.offer_copy)}
          </p>
          <p style="margin:0 0 12px;">
            <a href="${escHtml(
              trackedSponsorUrl
            )}" style="display:inline-block;background:#181512;color:#f7f1e6;border:1px solid #8b6b2e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;text-decoration:none;padding:10px 16px;">${escHtml(
    activeSponsor.cta_label
  )}</a>
          </p>
          <p style="margin:0;padding-top:10px;border-top:1px solid #dfd1b5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11.5px;line-height:1.5;color:#575046;">
            ${escHtml(activeSponsor.disclosure_text)}
          </p>
        </td>
      </tr>
    </table>`

  const feedbackBase = `${SITE_ORIGIN}/api/feedback?issue=${encodeURIComponent(issueSlug)}&token={{UNSUBSCRIBE_TOKEN}}`
  const pollHtml = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px;background:#fffdf8;border:1px solid #d6cab5;">
      <tr>
        <td style="padding:16px 14px;text-align:center;">
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:#5f4718;margin-bottom:6px;">
            One-Tap Reader Poll
          </div>
          <p style="margin:0 0 12px;font-family:Georgia,'Times New Roman',serif;font-size:15.5px;font-weight:700;color:#181512;">
            How was this week&rsquo;s edition? Your tap helps tune next Thursday&rsquo;s picks.
          </p>
          <p style="margin:0;line-height:2.4;">
            <a href="${escHtml(feedbackBase)}&amp;rating=spot_on" style="display:inline-block;margin:2px;padding:8px 11px;background:#181512;color:#f7f1e6;border:1px solid #8b6b2e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;text-decoration:none;white-space:nowrap;">Spot On</a>
            <a href="${escHtml(feedbackBase)}&amp;rating=good" style="display:inline-block;margin:2px;padding:8px 11px;background:#f7f1e6;color:#181512;border:1px solid #8b6b2e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;text-decoration:none;white-space:nowrap;">Good</a>
            <a href="${escHtml(feedbackBase)}&amp;rating=too_quiet" style="display:inline-block;margin:2px;padding:8px 11px;background:#f7f1e6;color:#575046;border:1px solid #b5a382;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;text-decoration:none;white-space:nowrap;">Too Quiet</a>
          </p>
        </td>
      </tr>
    </table>`

  const holidayStripHtml = holiday
    ? `<tr>
        <td style="padding:0 20px ${weatherLine ? '10px' : '14px'};">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#181512;border:1px solid #8b6b2e;">
            <tr>
              <td style="padding:10px 14px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;line-height:1.45;color:#f7f1e6;">
                <div>
                  <strong style="letter-spacing:0.08em;color:#e6c67d;">${escHtml(holiday.ribbonTitle)}</strong>${
                    holiday.ribbonBody ? ` &nbsp;&middot;&nbsp; ${escHtml(holiday.ribbonBody)}` : ''
                  }
                </div>
                ${
                  holiday.ribbonNote
                    ? `<div style="margin-top:4px;font-size:11.5px;color:#dfd4c0;">${escHtml(holiday.ribbonNote)}</div>`
                    : ''
                }
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : ''

  const weatherStripHtml = weatherLine
    ? `<tr>
        <td style="padding:0 20px 14px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4ecdd;border:1px solid #d6cab5;">
            <tr>
              <td style="padding:8px 14px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;color:#2a241d;">
                <strong style="letter-spacing:0.1em;text-transform:uppercase;color:#5f4718;">Weekend Forecast:</strong> ${escHtml(weatherLine)}
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : ''

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(resolvedSubject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#e9dfcd;color:#1c1a17;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escHtml(resolvedPreview)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#e9dfcd;">
    <tr>
      <td align="center" style="padding:20px 10px 36px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#faf6ee;border:1px solid #d6cab5;">
          <!-- 1891 Broadsheet Masthead (guaranteed single-line metadata on 320px+ mobile) -->
          <tr>
            <td style="padding:24px 20px 16px;">
              <div style="border-top:3px solid #181512;padding-top:3px;">
                <div style="border-top:1px solid #181512;text-align:center;padding:18px 0 12px;">
                  <a href="${SITE_ORIGIN}/" style="font-family:Georgia,'Times New Roman',serif;font-size:28px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#181512;text-decoration:none;line-height:1.1;">
                    THE INDEPENDENCE SENTINEL
                  </a>
                </div>
              </div>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:3px double #181512;border-bottom:1.5px solid #181512;">
                <tr>
                  <td width="50%" align="left" style="padding:7px 2px 3px;white-space:nowrap;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:10.5px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#575046;">
                    ${escHtml(volLabel)}
                  </td>
                  <td width="50%" align="right" style="padding:7px 2px 3px;white-space:nowrap;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:10.5px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#575046;">
                    FREE WEEKLY
                  </td>
                </tr>
                <tr>
                  <td colspan="2" align="center" style="padding:2px 4px 2px;font-family:Georgia,'Times New Roman',serif;font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#181512;">
                    INDEPENDENCE, MISSOURI
                  </td>
                </tr>
                <tr>
                  <td colspan="2" align="center" style="padding:1px 4px 8px;font-family:Georgia,'Times New Roman',serif;font-size:11.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#575046;">
                    ${escHtml(dateLabel)}
                  </td>
                </tr>
              </table>
              <p style="margin:10px 0 0;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#5f4718;">
                What&rsquo;s Happening in {{EDITION_CITY_LABEL}} &nbsp;&middot;&nbsp; <a href="${escHtml(webArchiveUrl)}" style="color:#5f4718;text-decoration:underline;white-space:nowrap;">Read Online</a>
              </p>
            </td>
          </tr>

          ${holidayStripHtml}
          ${weatherStripHtml}

          <!-- Editor Note -->
          <tr>
            <td style="padding:4px 20px 18px;border-bottom:1px solid #dfd4c0;">
              ${introParagraphsHtml}
              <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:700;font-style:italic;color:#181512;">- The Sentinel</p>
            </td>
          </tr>

          <!-- Featured Weekend Picks -->
          <tr>
            <td style="padding:22px 20px 8px;">
              <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11.5px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:#5f4718;margin-bottom:16px;">
                This Weekend&rsquo;s Picks (${events.length})
              </div>
              ${
                eventCardsHtml ||
                `<p style="font-family:Georgia,'Times New Roman',serif;font-size:15px;color:#575046;">No events are starred for Thursday yet. Star approved events in /editor to populate this edition.</p>`
              }
              <p style="margin:6px 0 0;text-align:center;">
                <a href="${SITE_ORIGIN}/events" style="display:inline-block;background:#181512;color:#f7f1e6;border:1px solid #8b6b2e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;text-decoration:none;padding:11px 20px;">Browse Full Calendar &rarr;</a>
              </p>
            </td>
          </tr>

          <!-- Sponsor Block -->
          <tr>
            <td style="padding:0 20px 12px;">
              ${sponsorHtml}
            </td>
          </tr>

          <!-- 1-Click Reader Poll -->
          <tr>
            <td style="padding:0 20px 22px;">
              ${pollHtml}
            </td>
          </tr>

          <!-- Colophon Footer (Uses Postmark Broadcast native unsubscribe tag to avoid duplicate footer link) -->
          <tr>
            <td style="padding:18px 20px 26px;background:#f4ecdd;border-top:2px solid #181512;text-align:center;">
              <p style="margin:0 0 10px;font-family:Georgia,'Times New Roman',serif;font-size:14.5px;font-weight:700;color:#181512;">
                Running something next weekend? <a href="${SITE_ORIGIN}/submit" style="color:#5f4718;text-decoration:underline;">Submit an event for approval</a>, listings are free.
              </p>
              <p style="margin:0 0 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;line-height:1.65;color:#575046;">
                Want to sponsor an upcoming Thursday edition? <a href="${SITE_ORIGIN}/advertise" style="color:#5f4718;">View open Thursday slots</a> &middot; <a href="${SITE_ORIGIN}/issues" style="color:#5f4718;">Past Editions</a><br />
                The Independence Sentinel &middot; Independence, Missouri. Times change, confirm with the venue before you drive.
              </p>
              <p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:11.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#575046;line-height:1.9;">
                <a href="{{PREFERENCES_URL}}" style="color:#5f4718;text-decoration:underline;white-space:nowrap;">Manage Event &amp; City Preferences</a>
                &nbsp;&middot;&nbsp;
                <a href="{{{ pm:unsubscribe }}}" style="color:#5f4718;text-decoration:underline;white-space:nowrap;">Unsubscribe</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const textLines = [
    `THE INDEPENDENCE SENTINEL | ${volLabel}`,
    'INDEPENDENCE, MISSOURI',
    dateLabel,
    `Read Online: ${webArchiveUrl}`,
    ...(holiday ? [holiday.ribbonText] : []),
    ...(weatherLine ? [`Weekend Forecast: ${weatherLine}`] : []),
    '====================================================',
    '',
    resolvedIntro,
    '- The Sentinel',
    '',
    `THIS WEEKEND'S PICKS (${events.length})`,
    '----------------------------------------------------',
  ]

  for (const ev of events) {
    textLines.push('')
    textLines.push(
      `${ev.is_paid_featured ? '[SPONSORED EVENT] ' : ''}${ev.title}${ev.age_restricted ? ' (21+)' : ''}`
    )
    textLines.push(`${ev.date_display || ev.start_date} · ${ev.venue}${ev.price ? ` · ${ev.price}` : ''}`)
    if (ev.sentinel_take) textLines.push(`The Sentinel's Take: ${ev.sentinel_take}`)
    else if (ev.description) textLines.push(ev.description)
    textLines.push(`Details: ${SITE_ORIGIN}/events/${ev.slug}`)
    if (!ev.age_restricted) {
      textLines.push(`Add to Calendar (.ics): ${buildIcsDownloadUrl(ev)}`)
    }
  }

  textLines.push('')
  textLines.push('----------------------------------------------------')
  textLines.push(`SPONSOR: ${activeSponsor.business_name}`)
  textLines.push(activeSponsor.offer_copy)
  textLines.push(`Visit: ${activeSponsor.website}`)
  textLines.push(activeSponsor.disclosure_text)
  textLines.push('')
  textLines.push(`How was this week's edition?`)
  textLines.push(`Spot On: ${SITE_ORIGIN}/api/feedback?issue=${issueSlug}&rating=spot_on&token={{UNSUBSCRIBE_TOKEN}}`)
  textLines.push(`Good: ${SITE_ORIGIN}/api/feedback?issue=${issueSlug}&rating=good&token={{UNSUBSCRIBE_TOKEN}}`)
  textLines.push(`Too Quiet: ${SITE_ORIGIN}/api/feedback?issue=${issueSlug}&rating=too_quiet&token={{UNSUBSCRIBE_TOKEN}}`)
  textLines.push('')
  textLines.push(`Full calendar: ${SITE_ORIGIN}/events`)
  textLines.push(`Past editions: ${SITE_ORIGIN}/issues`)
  textLines.push(`Submit an event: ${SITE_ORIGIN}/submit`)
  textLines.push('Manage preferences: {{PREFERENCES_URL}}')
  textLines.push('Unsubscribe: {{{ pm:unsubscribe }}}')

  return {
    issueSlug,
    issueNumber,
    volLabel,
    issueDate,
    dateLabel,
    webArchiveUrl,
    weatherLine,
    holiday: holiday
      ? {
          name: holiday.name,
          date: holiday.date,
          isToday: holiday.isToday,
          ribbonText: holiday.ribbonText,
        }
      : null,
    subject: resolvedSubject,
    previewText: resolvedPreview,
    introNote: resolvedIntro,
    eventCount: events.length,
    sponsor: activeSponsor,
    htmlBody,
    textBody: textLines.join('\n'),
  }
}
