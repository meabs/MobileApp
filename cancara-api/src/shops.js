import { Problem } from './problem.js';

/**
 * What the same thing costs at other UK shops, through Brave Search.
 * https://api-dashboard.search.brave.com/api-reference/web/search/get
 * Brave gives the price it read from the shop's own product data when it last visited the page, so each price has the date it was seen.
 * Only the product's name leaves here. Nothing is kept: Brave's terms do not allow results to be stored.
 */
const SEARCH = 'https://api.search.brave.com/res/v1/web/search';
const ANSWER_WITHIN = 15_000;
const MAX_OFFERS = 6;
const MAX_ITEM = 120;
const TOO_CHEAP = 0.6; // of the price on the page they are looking at
const FAR_BELOW = 0.7; // of the usual price among the shops found
const MAX_AGE = 14 * 86_400_000;
// Places that sell other people's or used goods, or only list other shops' prices.
const NOT_A_SHOP = /(^|\.)(ebay|idealo|pricespy|pricerunner|kelkoo|pricehunter|google|bing|backmarket|webuy|cex|musicmagpie|gumtree|facebook|vinted|etsy|aliexpress|temu|dealmonday|hotukdeals|camelcamelcamel)\./;

const bad = (message) => new Problem(400, 'bad_request', message);
const down = () => new Problem(502, 'unavailable', 'The shops could not be checked.');
const clean = (s, max) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/* Is it clearly the same thing? Any doubt means no. */
const NOT_NEW = /\b(refurb\w*|renewed|used|pre-?owned|second ?hand|open box|ex-?display|graded?)\b/i;
const EXTRA = /\b(cases?|covers?|sleeves?|chargers?|straps?|protectors?|compatible|replacement|spares?|parts?|accessor\w+|for|fits|bundle|kits?|\d+ ?pack|pack of)\b/i;
// Words that make it another model when only one of the two has them.
const MODEL = new Set(['absolute', 'pro', 'plus', 'max', 'ultra', 'mini', 'lite', 'slim', 'se', 'fe', 'animal', 'submarine', 'extra', 'complete', 'origin', 'oled', 'digital', 'junior', 'kids']);
const FILLER = new Set(['the', 'a', 'an', 'and', 'with', 'in', 'of', 'new', 'uk', 'by']);
const UNITS = 'gb|tb|cm|mm|m|inch|in|ml|l|litres?|kg|g|w|seater';
const plain = (s) => s.toLowerCase().replace(/(\d+)(?:\.\d+)?\s*(?:"|”|″|-?\s?inch(?:es)?\b)/g, '$1inch').replace(new RegExp(`(\\d)[\\s-]+(${UNITS})\\b`, 'g'), '$1$2').replace(/(?<=[a-z\d])-(?=[a-z\d])/g, '');
const tokens = (s) => new Set((plain(s).match(/[\p{L}\d]+(?:\.\d+)?/gu) ?? []).filter((w) => !FILLER.has(w)));
const sizes = (words) => [...words].filter((w) => new RegExp(`^\\d+(?:\\.\\d+)?(?:${UNITS})$`).test(w));

export function isSame(item, title) {
  const wanted = tokens(item);
  const found = tokens(title);
  if (wanted.size < 2 || NOT_NEW.test(title)) return false;
  if (EXTRA.test(title) && !EXTRA.test(item)) return false;
  return [...wanted].every((w) => found.has(w)) && sizes(found).every((s) => wanted.has(s)) && [...found].every((w) => !MODEL.has(w) || wanted.has(w));
}

const ENTITIES = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ' };
const address = (s) => { try { return new URL(s); } catch { return null; } };

/** One search result as an offer, or null unless the shop's own product data gives one price in pounds, seen recently. */
function readOffer(result, item, seen, now) {
  const product = result?.product;
  const url = address(result?.url);
  if (!product || url?.protocol !== 'https:' || url.username || NOT_A_SHOP.test(url.hostname)) return null;
  if (!Array.isArray(product.offers) || product.offers.length !== 1) return null; // several prices: no telling which is meant
  const [offer] = product.offers;
  const price = Number(offer?.price || NaN);
  const title = clean(clean(product.name, 400).replace(/&\w+;|&#x?\w+;/g, (e) => ENTITIES[e] ?? ' '), 200);
  const at = result.fetched_content_timestamp * 1000;
  if (!title || offer?.priceCurrency !== 'GBP' || !(price > 0) || !(at > now - MAX_AGE)) return null;
  // The page may be a list that only mentions this product. Some shops give a picture's address here instead.
  const own = address(product.url);
  if (own && own.pathname !== url.pathname && !/\.(png|jpe?g|webp|gif)$/i.test(own.pathname)) return null;
  if (NOT_NEW.test(`${title} ${clean(result.title, 300)} ${url.pathname.replace(/[-_/]/g, ' ')}`)) return null;
  return {
    shop: url.hostname.replace(/^www\./, ''), title, price: Math.round(price * 100) / 100, delivery: null, url: url.href,
    // Far cheaper than the page they are looking at is more likely to be a part, a different thing or a scam.
    same: isSame(item, title) && !(seen && price < seen * TOO_CHEAP),
    seen: new Date(Math.min(at, now)).toISOString(),
  };
}

async function search(q, env) {
  let answer;
  let found;
  try {
    const query = new URLSearchParams({ q, country: 'GB', search_lang: 'en', count: '20', result_filter: 'web', text_decorations: 'false', extra_snippets: 'false', include_fetch_metadata: 'true' });
    answer = await fetch(`${SEARCH}?${query}`, { redirect: 'manual', signal: AbortSignal.timeout(ANSWER_WITHIN), headers: { accept: 'application/json', 'x-subscription-token': env.SHOP_SEARCH_KEY } });
    if (answer.ok) found = await answer.json();
  } catch { throw down(); }
  if (!answer.ok) {
    console.error('Price search failed', answer.status); // never the body
    if (answer.status === 429) throw new Problem(429, 'slow_down', 'Price search is busy. Try again in a minute.', { 'retry-after': '60' });
    throw down();
  }
  const results = found?.web?.results ?? [];
  if (found?.type !== 'search' || !Array.isArray(results)) throw down();
  return results;
}

/** Checks the request, then gives back the search to run once the allowance is taken. */
export function shops(body, env) {
  if (!env.SHOP_SEARCH_KEY) throw new Problem(404, 'not_found', 'Price search isn’t switched on.');
  const item = clean(body.item, MAX_ITEM + 1);
  if (!item || item.length > MAX_ITEM) throw bad(`"item" must be the product’s name, up to ${MAX_ITEM} characters.`);
  if (/@|\d{9,}/.test(item)) throw bad('"item" must only be the product’s name.');
  if (body.price !== undefined && !(Number.isFinite(body.price) && body.price > 0)) throw bad('"price" must be a number of pounds.');
  return async () => {
    // The two wordings find different shops, for one more of the month's searches.
    const pages = await Promise.all([item, `${item} buy`].map((q) => search(q, env)));
    const results = pages.flat();
    const now = Date.now();
    const all = results.map((r) => readOffer(r, item, body.price, now)).filter(Boolean).sort((a, b) => b.same - a.same || Date.parse(b.seen) - Date.parse(a.seen));
    const each = all.filter((o, i) => all.findIndex((x) => x.shop === o.shop) === i); // one from each shop
    // Fake shops show up with prices far below everyone else's, so those are left out.
    const usual = each.map((o) => o.price).sort((a, b) => a - b)[Math.floor(each.length / 2)];
    const offers = each.filter((o) => each.length < 3 || o.price >= usual * FAR_BELOW).slice(0, MAX_OFFERS);
    return { checked: new Date(now).toISOString(), offers };
  };
}
