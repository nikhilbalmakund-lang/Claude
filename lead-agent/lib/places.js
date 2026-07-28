// Lead finder built on the Google Places API (New) — Text Search.
// One request returns up to 20 businesses including whether they have a
// website (websiteUri), so a full search is at most 3 requests for 60
// businesses. Businesses whose only web presence is a social page are
// flagged separately: they're often the warmest leads for a website pitch.

const SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.googleMapsUri',
  'places.businessStatus',
  'nextPageToken'
].join(',');

// Hosts that count as "social media only" rather than a real website.
const SOCIAL_HOSTS = [
  'facebook.com',
  'm.facebook.com',
  'fb.com',
  'm.me',
  'instagram.com',
  'wa.me',
  'whatsapp.com',
  'api.whatsapp.com',
  'linktr.ee',
  'tiktok.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'business.site',
  'business.google.com'
];

export function classifyWebsite(uri) {
  if (!uri) return 'none';
  let host;
  try {
    host = new URL(uri).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 'none';
  }
  if (SOCIAL_HOSTS.some((h) => host === h || host.endsWith('.' + h))) return 'social';
  return 'website';
}

function normalize(place) {
  const website = place.websiteUri || '';
  return {
    placeId: place.id,
    name: place.displayName?.text || 'Unknown business',
    address: place.formattedAddress || '',
    phone: place.nationalPhoneNumber || place.internationalPhoneNumber || '',
    website,
    websiteStatus: classifyWebsite(website),
    rating: typeof place.rating === 'number' ? place.rating : null,
    reviews: place.userRatingCount || 0,
    mapsUrl: place.googleMapsUri || '',
    businessStatus: place.businessStatus || ''
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(apiKey, body) {
  const res = await fetch(SEARCH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELD_MASK
    },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.error?.message || `Google Places returned HTTP ${res.status}`;
    const err = new Error(detail);
    err.googleStatus = data?.error?.status || '';
    err.httpStatus = res.status;
    throw err;
  }
  return data;
}

// Google returns at most 60 businesses (3 pages) per text query. To reach a
// daily lead goal like 100, huntLeads sweeps every niche × area combination
// the user provides and stops as soon as enough NEW hot leads (no website or
// social-only, not already saved) have been found — so it never spends more
// API requests than the goal requires.
export async function huntLeads({ apiKey, niches, locations, target = 100, savedIds = new Set() }) {
  const MAX_COMBOS = 15;
  const combos = [];
  for (const niche of niches) {
    for (const location of locations) {
      combos.push({ niche, location });
      if (combos.length >= MAX_COMBOS) break;
    }
    if (combos.length >= MAX_COMBOS) break;
  }

  const seen = new Set();
  const all = [];
  const queries = [];
  let newHot = 0;

  for (const { niche, location } of combos) {
    if (newHot >= target) break;
    const { results } = await searchBusinesses({ apiKey, niche, location, maxPages: 3 });
    queries.push(`${niche} in ${location}`);
    for (const item of results) {
      if (seen.has(item.placeId)) continue;
      seen.add(item.placeId);
      const enriched = { ...item, niche, location, alreadySaved: savedIds.has(item.placeId) };
      all.push(enriched);
      if (!enriched.alreadySaved && enriched.websiteStatus !== 'website') newHot++;
    }
  }

  const summary = {
    searched: all.length,
    noWebsite: all.filter((r) => r.websiteStatus === 'none').length,
    socialOnly: all.filter((r) => r.websiteStatus === 'social').length,
    hasWebsite: all.filter((r) => r.websiteStatus === 'website').length,
    newHot,
    target,
    areasScanned: queries.length,
    areasGiven: combos.length
  };

  const order = { none: 0, social: 1, website: 2 };
  all.sort(
    (a, b) => order[a.websiteStatus] - order[b.websiteStatus] || b.reviews - a.reviews
  );

  return { queries, summary, results: all };
}

export async function searchBusinesses({ apiKey, niche, location, maxPages = 3 }) {
  if (!apiKey) {
    const err = new Error('Add your Google Maps API key in Settings before searching.');
    err.httpStatus = 400;
    throw err;
  }
  const textQuery = `${niche} in ${location}`;
  const seen = new Set();
  const results = [];
  let pageToken = null;

  for (let page = 0; page < maxPages; page++) {
    const body = { textQuery, pageSize: 20 };
    if (pageToken) body.pageToken = pageToken;

    let data;
    try {
      data = await fetchPage(apiKey, body);
    } catch (err) {
      // Page tokens can need a beat to become valid; retry once.
      if (pageToken && err.googleStatus === 'INVALID_ARGUMENT') {
        await sleep(1500);
        data = await fetchPage(apiKey, body);
      } else if (page > 0) {
        break; // keep what we already collected
      } else {
        throw err;
      }
    }

    for (const place of data.places || []) {
      const item = normalize(place);
      if (item.placeId && !seen.has(item.placeId)) {
        seen.add(item.placeId);
        results.push(item);
      }
    }

    pageToken = data.nextPageToken || null;
    if (!pageToken) break;
    await sleep(350);
  }

  const summary = {
    searched: results.length,
    noWebsite: results.filter((r) => r.websiteStatus === 'none').length,
    socialOnly: results.filter((r) => r.websiteStatus === 'social').length,
    hasWebsite: results.filter((r) => r.websiteStatus === 'website').length
  };

  // Leads first: no website, then social-only, then the rest; higher review
  // counts first inside each group (active businesses answer their phones).
  const order = { none: 0, social: 1, website: 2 };
  results.sort(
    (a, b) => order[a.websiteStatus] - order[b.websiteStatus] || b.reviews - a.reviews
  );

  return { query: textQuery, summary, results };
}
