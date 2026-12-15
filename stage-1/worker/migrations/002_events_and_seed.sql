-- Migration 002: Community events board table + Sample Issue No. 1 seed rows
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  start_date TEXT NOT NULL,
  date_display TEXT NOT NULL,
  venue TEXT NOT NULL,
  price TEXT NOT NULL DEFAULT 'Check venue',
  category_slug TEXT NOT NULL DEFAULT 'community' CHECK (
    category_slug IN ('arts-culture', 'food-markets', 'family', 'outdoors', 'community', 'music', 'history', 'schools')
  ),
  verify_url TEXT NOT NULL,
  description TEXT,
  sentinel_take TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (
    source_type IN ('manual', 'submission', 'scraper')
  ),
  source_name TEXT,
  dedupe_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'quarantined')
  ),
  publish_to_site INTEGER NOT NULL DEFAULT 0 CHECK (publish_to_site IN (0, 1)),
  featured_in_newsletter INTEGER NOT NULL DEFAULT 0 CHECK (featured_in_newsletter IN (0, 1)),
  ai_flags TEXT,
  verified_by TEXT,
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (status != 'approved' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_events_public ON events(status, publish_to_site, start_date ASC);
CREATE INDEX IF NOT EXISTS idx_events_newsletter ON events(featured_in_newsletter, start_date ASC);
CREATE INDEX IF NOT EXISTS idx_events_category ON events(category_slug, start_date ASC);

-- Seed the 8 Sample Issue No. 1 Independence, MO events (Dec 17-20, 2026)
INSERT OR IGNORE INTO events
  (id, slug, title, start_date, date_display, venue, price, category_slug, verify_url, description, sentinel_take, source_type, source_name, dedupe_key, status, publish_to_site, featured_in_newsletter, verified_by, verified_at)
VALUES
  ('seed-01', 'englewood-3rd-friday-artwalk-2026-12-18', 'Englewood 3rd Friday Artwalk', '2026-12-18', 'Fri, Dec 18 · 6 p.m.', 'Englewood Arts District, Winner Rd', 'Free admission (canned good for sleigh ride)', 'arts-culture', 'https://www.englewoodarts.art/', 'Galleries open late, live performances, and Santa holding court at the Englewood Theater.', 'Bring a canned good and the sleigh ride is free, which is the best exchange rate you will see all month.', 'manual', 'City of Independence Holiday Guide', 'englewood-3rd-friday-artwalk|2026-12-18', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z'),
  ('seed-02', 'dungeons-and-donuts-club-2026-12-19', 'Dungeons and Donuts Club', '2026-12-19', 'Sat, Dec 19 · 9 a.m.', 'DeWitt Hall, George Owens Nature Park', 'Confirm with Parks & Rec', 'family', 'https://www.independencemo.gov/events', 'Role-playing games and pastry before noon at George Owens Nature Park.', 'If you have a teenager who has not seen daylight since Thanksgiving, this is your opening.', 'manual', 'City of Independence Parks & Rec', 'dungeons-and-donuts-club|2026-12-19', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z'),
  ('seed-03', 'wreaths-across-america-2026-12-19', 'Wreaths Across America', '2026-12-19', 'Sat, Dec 19 · 11 a.m.', 'Woodlawn Cemetery, Independence, MO', 'Free', 'community', 'https://www.independencemo.gov/events', 'Neighbors laying wreaths on the graves of local veterans.', 'Quiet, short, and worth more than most things you will do in December.', 'manual', 'City of Independence Holiday Guide', 'wreaths-across-america|2026-12-19', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z'),
  ('seed-04', 'holiday-on-strings-littlest-angel-2026-12-19', 'Holiday on Strings: The Littlest Angel', '2026-12-19', 'Sat, Dec 19 · 11 a.m.', 'Puppetry Arts Institute, 11025 E Winner Rd', 'Tickets required', 'arts-culture', 'https://puppetryartsinstitute.org/', 'A classic holiday marionette performance at Independence''s own Puppetry Arts Institute.', 'A marionette show in a town that has its own puppetry institute, a fact too few residents brag about. Same hour as the wreath-laying, so split the household.', 'manual', 'Puppetry Arts Institute', 'holiday-on-strings-the-littlest-angel|2026-12-19', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z'),
  ('seed-05', 'native-animals-of-independence-2026-12-19', 'Native Animals of Independence', '2026-12-19', 'Sat, Dec 19 · 1 p.m.', 'DeWitt Hall, George Owens Nature Park', 'Confirm with Parks & Rec', 'outdoors', 'https://www.independencemo.gov/events', 'A parks naturalist program on the wildlife that lives in Independence besides us.', 'Pair it with the Winter Trails walk and you have an afternoon.', 'manual', 'City of Independence Parks & Rec', 'native-animals-of-independence|2026-12-19', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z'),
  ('seed-06', 'victorian-fairytale-christmas-vaile-mansion-2026-12-17', 'A Victorian Fairytale Christmas at Vaile Mansion', '2026-12-17', 'Thu–Sat 10 a.m.–4 p.m., Sun 1–4 p.m. · Thru Dec 30', 'Vaile Mansion, 1500 N Liberty St', 'Admission at door', 'history', 'https://www.vailemansion.org/events', 'Holiday tours of the decorated 1881 Vaile Victorian Mansion through December 30.', 'The Vaile was never a subtle house and Christmas does not calm it down. Take the out-of-town relatives. It does the talking for you.', 'manual', 'Vaile Victorian Society', 'a-victorian-fairytale-christmas-at-vaile-mansion|2026-12-17', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z'),
  ('seed-07', 'holiday-tours-bingham-waggoner-2026-12-17', 'Holiday Tours at the Bingham-Waggoner Estate', '2026-12-17', 'Thu–Sat 10 a.m.–3 p.m., Sun 1–3 p.m. · Thru Dec 30', 'Bingham-Waggoner Estate, 313 W Pacific Ave', 'Admission at door', 'history', 'https://www.bwestate.net/events', 'Guided holiday tours of the historic Bingham-Waggoner Mansion and grounds.', 'The more restrained of our two decorated mansions. Do both in one day and settle the argument over which family had better taste.', 'manual', 'Bingham-Waggoner Estate', 'holiday-tours-at-the-bingham-waggoner-estate|2026-12-17', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z'),
  ('seed-08', 'winter-trails-george-owens-2026-12-17', 'Winter Trails', '2026-12-17', 'Thu–Sun · Park Hours', 'George Owens Nature Park, 1601 S Speck Rd', 'Free', 'outdoors', 'https://www.independencemo.gov/events', 'Community-decorated park trails lined with handmade holiday reindeer displays.', 'Decorated trails lined with reindeer built by the community, with all the range in craftsmanship that implies. Walk off the cookies.', 'manual', 'City of Independence Parks & Rec', 'winter-trails|2026-12-17', 'approved', 1, 1, 'editorial-seed', '2026-12-15T00:00:00Z');
