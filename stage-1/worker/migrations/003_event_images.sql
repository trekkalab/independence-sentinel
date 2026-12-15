-- Migration 003: Add image_url column to events and backfill real source photos
ALTER TABLE events ADD COLUMN image_url TEXT;

-- Seeded homepage & weekend events (real source photos imported & optimized to WebP)
UPDATE events
   SET image_url = '/images/events/englewood-artwalk-independence-mo.webp'
 WHERE id = 'seed-01';

UPDATE events
   SET image_url = '/images/events/dungeons-and-donuts-george-owens-park.webp',
       verify_url = 'https://www.independencemo.gov/events/dungeons-and-donuts-club-4'
 WHERE id = 'seed-02';

UPDATE events
   SET image_url = '/images/events/wreaths-across-america-woodlawn-cemetery.webp',
       verify_url = 'https://www.independencemo.gov/events/wreaths-woodlawn-cemetery'
 WHERE id = 'seed-03';

UPDATE events
   SET image_url = '/images/events/puppetry-arts-institute-marionette-show.webp'
 WHERE id = 'seed-04';

UPDATE events
   SET image_url = '/images/events/native-animals-george-owens-nature-park.webp',
       verify_url = 'https://www.independencemo.gov/events/native-animals-independence-0'
 WHERE id = 'seed-05';

UPDATE events
   SET image_url = '/images/events/vaile-mansion-victorian-christmas.webp'
 WHERE id = 'seed-06';

UPDATE events
   SET image_url = '/images/events/bingham-waggoner-estate-holiday-tours.webp'
 WHERE id = 'seed-07' OR title LIKE '%Bingham-Waggoner%';

UPDATE events
   SET image_url = '/images/events/winter-trails-george-owens-nature-park.webp'
 WHERE id = 'seed-08';

-- Backfill real source images for existing scraped events in D1
UPDATE events
   SET image_url = 'https://www.independencemo.gov/sites/default/files/styles/max_900x600/public/2026-09/IMG_6254.jpg'
 WHERE title LIKE 'Toddler Town%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://www.independencemo.gov/sites/default/files/styles/max_900x600/public/2026-09/IMG_5455%20edited.jpg'
 WHERE title LIKE 'Let''s Build Club%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://www.cabledahmerarena.com/assets/img/1-6596541ad1.png'
 WHERE title LIKE '%Mavericks%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://www.cabledahmerarena.com/assets/img/Untitled-design-25-2101f9d8bc.png'
 WHERE title LIKE '%Comets%' AND title NOT LIKE '%MASL%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://www.cabledahmerarena.com/assets/img/masl-womens-web-image-e34e460bf8.png'
 WHERE title LIKE '%MASL Women%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://www.cabledahmerarena.com/assets/img/DATM-Independence-4c5e4d71c6.jpg'
 WHERE title LIKE '%Dexter and the Moonrocks%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://www.cabledahmerarena.com/assets/img/adidas-wrestling-nationals-70444fbe44.png'
 WHERE title LIKE '%Adidas Wrestling%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://www.cabledahmerarena.com/assets/img/wto27_kansas_840x630-381e471efb.jpg'
 WHERE title LIKE '%We Them Ones%' AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/e92aa62c-95d0-424f-b280-9599c9050559/image0+%2815%29.png'
 WHERE (title LIKE 'Stephanie S%Trio%' OR verify_url LIKE '%stephanie-sykes-trio%') AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/36d8d570-352b-4e6e-a27e-5b7c2b54e787/Art+Party.png'
 WHERE (title = 'Art Party' OR verify_url LIKE '%art-party-february-1%') AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/eeb7f598-9b22-4a6a-abb5-1456d92dd543/Caitlyn+Grace.png'
 WHERE (title = 'Caitlyn Grace' OR verify_url LIKE '%caitlyn-grace%') AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/f7321c81-3002-45e3-a106-91203dd99c24/The+Crossroad+Convergence+March+8.png'
 WHERE (title LIKE '%Crossroad Convergence%' OR verify_url LIKE '%crossroad-convergence%') AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/d7cdbbb2-20bb-4ab4-bee8-da057b533cce/Hudspeth+and+Taylor.png'
 WHERE (title LIKE '%Hudspeth%' OR verify_url LIKE '%hudspeth-taylor%') AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/c167553d-039e-4d9d-a700-2ef65cd92ded/The+Goldenberg+Duo.png'
 WHERE (title LIKE '%Goldenberg Duo%' OR verify_url LIKE '%goldenburg-duo%') AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/783c90b3-efcc-4262-9758-d7e620f6d251/Nick+May.png'
 WHERE (title LIKE '%I Exist Project%' OR verify_url LIKE '%i-exist-project%') AND image_url IS NULL;

UPDATE events
   SET image_url = 'https://images.squarespace-cdn.com/content/v1/5d9cba083ac6e1674c298f27/ec574c05-99d8-4c20-ab3b-c069228e1ff7/Mike+Paganova.png'
 WHERE (title LIKE '%Paganova%' OR verify_url LIKE '%paganova%') AND image_url IS NULL;
