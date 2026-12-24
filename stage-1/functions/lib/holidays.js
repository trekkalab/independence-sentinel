/**
 * The Independence Sentinel: Holiday Awareness Helper for Thursday Editions
 *
 * Computes fixed and floating US / community holidays for any year (Gregorian
 * Easter via Meeus/Jones/Butcher algorithm, Nth-weekday rules for MLK, Memorial,
 * Mother's, Father's, Labor, and Thanksgiving) and returns structured context
 * when a Thursday edition falls ON a holiday or within 7 days BEFORE one.
 *
 * Style rule: zero em-dashes anywhere; holiday-hours notes render on their own line.
 */

function pad2(n) {
  return String(n).padStart(2, '0')
}

function isoDate(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

function nthWeekdayOfMonth(year, month, weekday, nth) {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const offset = (weekday - firstDow + 7) % 7
  return isoDate(year, month, 1 + offset + (nth - 1) * 7)
}

function lastWeekdayOfMonth(year, month, weekday) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastDow = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay()
  const back = (lastDow - weekday + 7) % 7
  return isoDate(year, month, lastDay - back)
}

function easterSundayIso(year) {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return isoDate(year, month, day)
}

function buildYearHolidays(year) {
  const nextYear = year + 1
  return [
    {
      date: isoDate(year, 1, 1),
      name: "New Year's Day",
      tone: 'warm',
      priority: 10,
      ribbonToday: {
        title: `NEW YEAR'S DAY EDITION`,
        body: `Happy ${year}, Independence.`,
        note: 'Confirm venue holiday hours before driving.',
      },
      ribbonApproaching: {
        title: `NEW YEAR'S AHEAD`,
        body: `Wishing Independence a bright ${year}.`,
        note: 'Confirm venue holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Happy New Year, Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Ring in ${year} in Independence: ${n} verified holiday picks (${shortDate})`,
      introToday: `Happy New Year from The Independence Sentinel. As ${year} gets underway, here are the verified local gatherings worth stepping out for across Independence and Eastern Jackson County.`,
      introApproaching: `With New Year's Day right around the corner, we verified the local games, outings, and gatherings to help you close out the year and welcome ${year} in person across Independence and Eastern Jackson County.`,
    },
    {
      date: nthWeekdayOfMonth(year, 1, 1, 3),
      name: 'Martin Luther King Jr. Day',
      tone: 'dignified',
      priority: 7,
      ribbonToday: {
        title: 'MLK DAY EDITION',
        body: 'Honoring Dr. Martin Luther King Jr.',
        note: 'Confirm civic and library holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'MLK DAY LONG WEEKEND',
        body: 'Honoring Dr. Martin Luther King Jr.',
        note: 'Confirm Monday civic and library holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `MLK Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `MLK Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `With Martin Luther King Jr. Day ahead, here is our verified short list of community gatherings and long-weekend plans across Independence and Eastern Jackson County.`,
      introApproaching: `Ahead of the Martin Luther King Jr. Day long weekend, we verified the local events, civic tributes, and community gatherings worth showing up for across Independence and Eastern Jackson County.`,
    },
    {
      date: isoDate(year, 2, 14),
      name: "Valentine's Day",
      tone: 'witty',
      priority: 8,
      ribbonToday: {
        title: "VALENTINE'S DAY EDITION",
        body: 'Still need evening plans? Verified local picks are below.',
        note: '',
      },
      ribbonApproaching: {
        title: "VALENTINE'S WEEKEND AHEAD",
        body: 'Real local plans for date night, friends, or family below.',
        note: '',
      },
      subjectToday: (n, shortDate) => `Happy Valentine's Day, Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Valentine's weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy Valentine's Day, Independence. Whether you planned weeks ago or are quietly improvising before dinner, here are the verified local stops worth stepping out for across town.`,
      introApproaching: `Valentine's Day is right around the corner, which makes this a great excuse to trade the couch for an actual night out around Independence and Eastern Jackson County.`,
    },
    {
      date: nthWeekdayOfMonth(year, 2, 1, 3),
      name: "Presidents' Day",
      tone: 'warm',
      priority: 6,
      ribbonToday: {
        title: "PRESIDENTS' DAY WEEKEND",
        body: "Always fitting in Harry Truman's hometown.",
        note: 'Confirm Monday holiday hours before driving.',
      },
      ribbonApproaching: {
        title: "PRESIDENTS' DAY LONG WEEKEND",
        body: "Always worth noting in Harry Truman's hometown.",
        note: 'Confirm Monday holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Presidents' Day weekend in Independence: ${n} verified picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Presidents' Day weekend in Independence: ${n} verified picks (${shortDate})`,
      introToday: `Presidents' Day weekend hits a little closer to home in Harry Truman's hometown. Here is our verified short list of what is happening across Independence and Eastern Jackson County.`,
      introApproaching: `With Presidents' Day weekend coming up in Harry Truman's hometown, here are the verified local stops worth leaving the house for between now and Monday.`,
    },
    {
      date: isoDate(year, 3, 17),
      name: "St. Patrick's Day",
      tone: 'witty',
      priority: 7,
      ribbonToday: {
        title: "ST. PATRICK'S DAY EDITION",
        body: 'Wear something green and step out around town.',
        note: '',
      },
      ribbonApproaching: {
        title: "ST. PATRICK'S DAY AHEAD",
        body: 'Parades, music, and local festivities around Independence & Sugar Creek.',
        note: '',
      },
      subjectToday: (n, shortDate) => `Happy St. Patrick's Day, Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `St. Patrick's weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy St. Patrick's Day, Independence. Put on something green and trade the screen for some real-world company at our verified local picks across town.`,
      introApproaching: `With St. Patrick's Day just ahead, parades and neighborhood gatherings are ramping up across Independence and Eastern Jackson County. Here is what we verified for the days ahead.`,
    },
    {
      date: easterSundayIso(year),
      name: 'Easter Sunday',
      tone: 'warm',
      priority: 9,
      ribbonToday: {
        title: 'EASTER WEEKEND EDITION',
        body: 'Wishing Independence a warm Easter weekend.',
        note: 'Confirm Sunday holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'EASTER WEEKEND AHEAD',
        body: 'Egg hunts, spring outings, and family picks across Independence.',
        note: 'Confirm Sunday holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Easter weekend in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Easter weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Wishing a warm Easter weekend to everyone across Independence and Eastern Jackson County. Here are our verified local gatherings and spring outings between now and Monday.`,
      introApproaching: `With Easter weekend arriving in a few days, here is our verified short list of local outings, family stops, and community gatherings across Independence and Eastern Jackson County. Double-check Sunday holiday hours before heading out.`,
    },
    {
      date: nthWeekdayOfMonth(year, 5, 0, 2),
      name: "Mother's Day",
      tone: 'warm',
      priority: 8,
      ribbonToday: {
        title: "MOTHER'S DAY WEEKEND",
        body: 'Friendly Thursday reminder so nobody scrambles on Sunday morning.',
        note: '',
      },
      ribbonApproaching: {
        title: "MOTHER'S DAY THIS SUNDAY",
        body: 'Friendly Thursday heads-up with verified local ideas below.',
        note: '',
      },
      subjectToday: (n, shortDate) => `Mother's Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Mother's Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy Mother's Day weekend, Independence. Consider this your Thursday heads-up with verified local stops worth sharing with Mom across Independence and Eastern Jackson County.`,
      introApproaching: `Mother's Day is this Sunday, so consider this your friendly Thursday reminder before brunch tables fill up. Here are the verified local events and outings worth planning around Independence and Eastern Jackson County.`,
    },
    {
      date: lastWeekdayOfMonth(year, 5, 1),
      name: 'Memorial Day',
      tone: 'dignified',
      priority: 10,
      ribbonToday: {
        title: 'MEMORIAL DAY WEEKEND',
        body: 'Remembering those who served.',
        note: 'Confirm Monday holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'MEMORIAL DAY WEEKEND',
        body: 'Honoring those who served.',
        note: 'Confirm Monday civic and venue holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Memorial Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Memorial Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `As Independence enters Memorial Day weekend, we pause to remember the service members who gave everything. Below are our verified local tributes, community gatherings, and long-weekend happenings across Eastern Jackson County.`,
      introApproaching: `As Memorial Day weekend approaches, we honor those who served and share our verified short list of local remembrance events, parks, and community gatherings across Independence and Eastern Jackson County.`,
    },
    {
      date: isoDate(year, 6, 19),
      name: 'Juneteenth',
      tone: 'dignified',
      priority: 8,
      ribbonToday: {
        title: 'JUNETEENTH EDITION',
        body: 'Commemorating Freedom Day across Independence.',
        note: 'Confirm local civic and library holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'JUNETEENTH AHEAD',
        body: 'Local celebrations and history programs across Independence.',
        note: 'Confirm local civic and library holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Juneteenth in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Juneteenth weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Today is Juneteenth. Here is our verified short list of local commemorations, history programs, and neighborhood gatherings across Independence and Eastern Jackson County.`,
      introApproaching: `With Juneteenth coming up in the days ahead, here are the verified community gatherings, history events, and weekend picks across Independence and Eastern Jackson County.`,
    },
    {
      date: nthWeekdayOfMonth(year, 6, 0, 3),
      name: "Father's Day",
      tone: 'warm',
      priority: 8,
      ribbonToday: {
        title: "FATHER'S DAY WEEKEND",
        body: 'Verified local plans worth more than another novelty mug.',
        note: '',
      },
      ribbonApproaching: {
        title: "FATHER'S DAY THIS SUNDAY",
        body: 'Verified local outings and events around Independence below.',
        note: '',
      },
      subjectToday: (n, shortDate) => `Father's Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Father's Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy Father's Day weekend, Independence. Skip the guesswork and pick one of our verified local outings to spend real time together across Independence and Eastern Jackson County.`,
      introApproaching: `Father's Day is this Sunday, which beats another last-minute gift card if you plan an actual outing together. Here is our verified weekend short list across Independence and Eastern Jackson County.`,
    },
    {
      date: isoDate(year, 7, 4),
      name: 'Independence Day',
      tone: 'warm',
      priority: 10,
      ribbonToday: {
        title: 'HAPPY FOURTH OF JULY, INDEPENDENCE',
        body: 'Fireworks, parades, and neighborhood celebrations verified below.',
        note: 'Confirm venue holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'FOURTH OF JULY WEEK',
        body: 'Celebrating Independence Day in a town literally named Independence.',
        note: 'Confirm venue holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Happy Fourth of July, Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Fourth of July in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy Fourth of July from a town that carries the name year-round. Here are our verified Independence Day celebrations, fireworks, and neighborhood gatherings across Eastern Jackson County.`,
      introApproaching: `Fourth of July week hits a little differently in a town literally named Independence. Here are our verified fireworks, parades, and summer gatherings across Independence and Eastern Jackson County.`,
    },
    {
      date: nthWeekdayOfMonth(year, 9, 1, 1),
      name: 'Labor Day',
      tone: 'warm',
      priority: 9,
      ribbonToday: {
        title: 'LABOR DAY WEEKEND',
        body: 'Last long weekend of summer across Independence.',
        note: 'Confirm Monday holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'LABOR DAY LONG WEEKEND',
        body: 'Santa-Cali-Gon and end-of-summer picks across Independence.',
        note: 'Confirm Monday holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Labor Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Labor Day weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy Labor Day weekend, Independence. Make the most of the long weekend with our verified local festivals, live music, and community gatherings across Independence and Eastern Jackson County.`,
      introApproaching: `Labor Day weekend is here, which is Independence's unofficial high holiday of late summer. Below is our verified short list of local festivals, gatherings, and Monday-friendly plans across town.`,
    },
    {
      date: isoDate(year, 10, 31),
      name: 'Halloween',
      tone: 'witty',
      priority: 9,
      ribbonToday: {
        title: 'HAPPY HALLOWEEN, INDEPENDENCE',
        body: 'Costumes, candy, and fall gatherings verified below.',
        note: '',
      },
      ribbonApproaching: {
        title: 'HALLOWEEN WEEKEND AHEAD',
        body: 'Trunk-or-treats, haunted tours, and fall picks around town.',
        note: '',
      },
      subjectToday: (n, shortDate) => `Happy Halloween, Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Halloween weekend in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy Halloween, Independence. Before you inspect the kids' candy stash for quality control, here is our verified short list of fall happenings and weekend gatherings across town.`,
      introApproaching: `With Halloween right around the corner, neighborhoods and venues across Independence and Eastern Jackson County are leaning into fall. Here is what we verified for the days ahead.`,
    },
    {
      date: isoDate(year, 11, 11),
      name: 'Veterans Day',
      tone: 'dignified',
      priority: 9,
      ribbonToday: {
        title: 'VETERANS DAY EDITION',
        body: 'Thanking our Independence veterans and military families.',
        note: 'Confirm civic and library holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'VETERANS DAY AHEAD',
        body: 'Local ceremonies and tributes honoring those who served.',
        note: 'Confirm civic and library holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Veterans Day in Independence: ${n} verified local picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Veterans Day week in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Today is Veterans Day, and we are grateful for every veteran and military family across Independence and Eastern Jackson County. Below are our verified local ceremonies and community gatherings for the days ahead.`,
      introApproaching: `With Veterans Day approaching, we extend our gratitude to local veterans and share our verified guide to remembrance ceremonies and community gatherings across Independence and Eastern Jackson County.`,
    },
    {
      date: nthWeekdayOfMonth(year, 11, 4, 4),
      name: 'Thanksgiving',
      tone: 'warm',
      priority: 10,
      ribbonToday: {
        title: 'HAPPY THANKSGIVING, INDEPENDENCE',
        body: 'Grateful for our neighbors across town.',
        note: 'Confirm venue holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'THANKSGIVING WEEK AHEAD',
        body: 'Holiday lights, markets, and long-weekend picks for visiting family.',
        note: 'Confirm venue holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Happy Thanksgiving, Independence: ${n} verified long-weekend picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Thanksgiving week in Independence: ${n} verified local picks (${shortDate})`,
      introToday: `Happy Thanksgiving from The Independence Sentinel. Whenever everyone is ready to walk off the pie and get out of the house this long weekend, here are our verified local picks across Independence and Eastern Jackson County.`,
      introApproaching: `With Thanksgiving right around the corner, here is your verified short list of local outings, holiday lights, and places worth taking visiting family across Independence and Eastern Jackson County.`,
    },
    {
      date: isoDate(year, 12, 24),
      name: 'Christmas Eve',
      tone: 'warm',
      priority: 10,
      ribbonToday: {
        title: 'MERRY CHRISTMAS EVE, INDEPENDENCE',
        body: 'Wishing you a warm holiday with family and neighbors.',
        note: 'Confirm venue holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'CHRISTMAS WEEK IN INDEPENDENCE',
        body: 'Holiday lights, historic tours, and festive local picks below.',
        note: 'Confirm venue holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Merry Christmas Eve, Independence: ${n} verified holiday-week picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Christmas week in Independence: ${n} verified holiday picks (${shortDate})`,
      introToday: `Merry Christmas Eve to you and yours from The Independence Sentinel. Whether you are hosting out-of-town family or looking for a breather between gatherings, here are the verified holiday-week stops still open across Independence and Eastern Jackson County.`,
      introApproaching: `Christmas is right around the corner, and Independence is glowing. Below is our verified holiday-week lineup. Double-check Christmas Eve and Christmas Day hours before heading out.`,
    },
    {
      date: isoDate(year, 12, 25),
      name: 'Christmas Day',
      tone: 'warm',
      priority: 10,
      ribbonToday: {
        title: 'MERRY CHRISTMAS, INDEPENDENCE',
        body: 'Wishing our neighbors peace and joy this holiday.',
        note: 'Confirm venue holiday hours before driving.',
      },
      ribbonApproaching: {
        title: 'CHRISTMAS WEEK IN INDEPENDENCE',
        body: 'Holiday tours, lights, and family outings verified below.',
        note: 'Confirm venue holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Merry Christmas, Independence: ${n} verified holiday-weekend picks (${shortDate})`,
      subjectApproaching: (n, shortDate) => `Christmas week in Independence: ${n} verified holiday picks (${shortDate})`,
      introToday: `Merry Christmas from all of us at The Independence Sentinel. Once the wrapping paper settles and folks are ready to stretch their legs this weekend, here are the verified local events across Independence and Eastern Jackson County.`,
      introApproaching: `With Christmas just days away, here is our verified short list of festive stops, light displays, and post-Christmas outings around Independence and Eastern Jackson County. Confirm venue holiday hours before driving.`,
    },
    {
      date: isoDate(year, 12, 31),
      name: "New Year's Eve",
      tone: 'warm',
      priority: 10,
      ribbonToday: {
        title: `HAPPY NEW YEAR'S EVE, INDEPENDENCE`,
        body: `Wishing you a bright ${nextYear}.`,
        note: 'Confirm venue holiday hours before driving.',
      },
      ribbonApproaching: {
        title: `NEW YEAR'S WEEK IN INDEPENDENCE`,
        body: `Local ways to close out ${year} and welcome ${nextYear}.`,
        note: 'Confirm venue holiday hours before driving.',
      },
      subjectToday: (n, shortDate) => `Happy New Year's Eve, Independence: ${n} verified picks to ring in ${nextYear} (${shortDate})`,
      subjectApproaching: (n, shortDate) => `New Year's week in Independence: ${n} verified picks to welcome ${nextYear} (${shortDate})`,
      introToday: `Happy New Year's Eve, Independence. Whether you are catching tonight's hockey game, squeezing in one last holiday light drive, or kicking off ${nextYear} early, here are our verified picks across Independence and Eastern Jackson County.`,
      introApproaching: `With New Year's Eve just days away, here is our verified guide to local games, family countdowns, and ways to welcome ${nextYear} in person across Independence and Eastern Jackson County.`,
    },
  ]
}

function dayDiffIso(fromIso, toIso) {
  const a = Date.parse(`${fromIso}T12:00:00Z`)
  const b = Date.parse(`${toIso}T12:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b)) return 999
  return Math.round((b - a) / 86400000)
}

function formatHolidayWeekday(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)))
}

/**
 * Returns the most relevant holiday context for a given YYYY-MM-DD issue date,
 * checking today (daysUntil === 0) and approaching holidays within 1..7 days.
 */
export function getHolidayContextForDate(issueDateIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(issueDateIso || ''))) return null
  const year = parseInt(issueDateIso.slice(0, 4), 10)
  const candidates = [...buildYearHolidays(year), ...buildYearHolidays(year + 1)]

  const matches = candidates
    .map((h) => ({ ...h, daysUntil: dayDiffIso(issueDateIso, h.date) }))
    .filter((h) => h.daysUntil >= 0 && h.daysUntil <= 7)

  if (matches.length === 0) return null

  matches.sort((a, b) => {
    const aToday = a.daysUntil === 0 ? 0 : 1
    const bToday = b.daysUntil === 0 ? 0 : 1
    if (aToday !== bToday) return aToday - bToday
    if (b.priority !== a.priority) return b.priority - a.priority
    return a.daysUntil - b.daysUntil
  })

  const primary = matches[0]
  const isToday = primary.daysUntil === 0
  const secondary = matches.find((m) => m.name !== primary.name && m.daysUntil <= 2) || null
  const whenLabel = isToday
    ? 'today'
    : primary.daysUntil === 1
      ? 'tomorrow'
      : `on ${formatHolidayWeekday(primary.date)}`

  const toneNote =
    primary.tone === 'dignified'
      ? 'Keep the holiday mention warm, sincere, and dignified (no jokes, no emojis, and never use em-dashes).'
      : 'Keep the holiday mention warm, neighborly, and grounded in Sentinel broadsheet wit (never corny, no emojis, and never use em-dashes).'

  const promptContext = isToday
    ? `Holiday context: Today (${issueDateIso}) is ${primary.name}${secondary ? ` (with ${secondary.name} ${secondary.daysUntil === 1 ? 'tomorrow' : 'right ahead'})` : ''}. Naturally acknowledge ${primary.name} in your opening sentence. ${toneNote}`
    : `Holiday context: ${primary.name} is approaching ${whenLabel} (${primary.date}). Naturally mention the upcoming ${primary.name} holiday in your intro. ${toneNote}`

  const ribbon = isToday ? primary.ribbonToday : primary.ribbonApproaching
  const ribbonText = [
    `${ribbon.title} · ${ribbon.body}`,
    ...(ribbon.note ? [ribbon.note] : []),
  ].join('\n')

  return {
    name: primary.name,
    date: primary.date,
    daysUntil: primary.daysUntil,
    isToday,
    tone: primary.tone,
    whenLabel,
    ribbonTitle: ribbon.title,
    ribbonBody: ribbon.body,
    ribbonNote: ribbon.note,
    ribbonText,
    subject: (eventCount, shortDate) =>
      isToday ? primary.subjectToday(eventCount, shortDate) : primary.subjectApproaching(eventCount, shortDate),
    fallbackIntro: isToday ? primary.introToday : primary.introApproaching,
    promptContext,
  }
}
