import { Problem } from './problem.js';

/**
 * What the same thing costs at other UK shops, through Parallel's shopping search.
 * https://docs.parallel.ai/shopping-search/shopping-search-quickstart
 * Only the product's name leaves here. Nothing is kept: the provider's terms do not allow results to be stored or shown to anyone else.
 */
const SEARCH = 'https://api.parallel.ai/v1/shopping/search';
const ANSWER_WITHIN = 20_000;
const MAX_OFFERS = 6;
const MAX_ITEM = 120;

const bad = (message) => new Problem(400, 'bad_request', message);
const down = () => new Problem(502, 'unavailable', 'The shops could not be checked.');
const clean = (s, max) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/* Is it clearly the same thing? Any doubt means no. */
const NOT_NEW = /\b(refurb\w*|renewed|used|pre-?owned|second ?hand|open box|ex-?display|graded?)\b/i;
const EXTRA = /\b(cases?|covers?|sleeves?|chargers?|straps?|protectors?|compatible|replacement|spares?|parts?|accessor\w+|for|fits|bundle|\d+ ?pack|pack of)\b/i;
const FILLER = new Set(['the', 'a', 'an', 'and', 'with', 'in', 'of', 'new', 'uk', 'by']);
const UNITS = 'gb|tb|cm|mm|m|inch|in|ml|l|litres?|kg|g|w|seater';
const plain = (s) => s.toLowerCase().replace(/(\d)\s*(?:"|”|″|-?\s?inch(?:es)?\b)/g, '$1inch').replace(new RegExp(`(\\d)[\\s-]+(${UNITS})\\b`, 'g'), '$1$2').replace(/(?<=[a-z\d])-(?=[a-z\d])/g, '');
const tokens = (s) => new Set((plain(s).match(/[\p{L}\d]+(?:\.\d+)?/gu) ?? []).filter((w) => !FILLER.has(w)));
const sizes = (words) => [...words].filter((w) => new RegExp(`^\\d+(?:\\.\\d+)?(?:${UNITS})$`).test(w));

export function isSame(item, title, condition) {
  const wanted = tokens(item);
  const found = tokens(title);
  if (wanted.size < 2 || (condition && condition !== 'new') || NOT_NEW.test(title)) return false;
  if (EXTRA.test(title) && !EXTRA.test(item)) return false;
  return [...wanted].every((w) => found.has(w)) && sizes(found).every((s) => wanted.has(s));
}

function readOffer(o, item, seen) {
  const price = o?.price;
  const title = clean(o?.title, 200);
  let url;
  try { url = new URL(o.url); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || !title || o.currency !== 'GBP' || !Number.isFinite(price) || price <= 0) return null;
  if (o.availability === 'out_of_stock' || (o.condition && o.condition !== 'new') || NOT_NEW.test(title)) return null;
  return {
    shop: clean(o.merchant, 60) || url.hostname.replace(/^www\./, ''), title, price: Math.round(price * 100) / 100, delivery: null, url: url.href,
    // Far cheaper than the page they are looking at is more likely to be a part, a different thing or a scam.
    same: isSame(item, title, o.condition) && !(seen && price < seen * 0.4),
  };
}

/** Checks the request, then gives back the search to run once the allowance is taken. */
export function shops(body, env) {
  if (!env.SHOP_SEARCH_KEY) throw new Problem(404, 'not_found', 'Price search isn’t switched on.');
  const item = clean(body.item, MAX_ITEM + 1);
  if (!item || item.length > MAX_ITEM) throw bad(`"item" must be the product’s name, up to ${MAX_ITEM} characters.`);
  if (/@|\d{9,}/.test(item)) throw bad('"item" must only be the product’s name.');
  if (body.price !== undefined && !(Number.isFinite(body.price) && body.price > 0)) throw bad('"price" must be a number of pounds.');
  return async () => {
    let answer;
    let found;
    try {
      answer = await fetch(SEARCH, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(ANSWER_WITHIN), headers: { 'content-type': 'application/json', 'x-api-key': env.SHOP_SEARCH_KEY },
        body: JSON.stringify({ search_queries: [item], condition: 'new', advanced_settings: { location: 'gb', max_results: 20 } }),
      });
      if (answer.ok) found = await answer.json();
    } catch { throw down(); }
    if (!answer.ok) {
      console.error('Price search failed', answer.status); // never the body
      if (answer.status === 429) throw new Problem(429, 'slow_down', 'Price search is busy. Try again in a minute.', { 'retry-after': '60' });
      throw down();
    }
    if (!Array.isArray(found?.results)) throw down();
    const checked = new Date().toISOString();
    // Each result can list other shops' pages for the same product.
    const all = found.results.flatMap((r) => [r, ...(Array.isArray(r?.offers) ? r.offers : [])]).map((o) => readOffer(o, item, body.price)).filter(Boolean);
    const once = [...new Map(all.toReversed().map((o) => [`${o.shop.toLowerCase()}|${o.title.toLowerCase()}`, o])).values()].reverse();
    return { checked, offers: once.sort((a, b) => b.same - a.same).slice(0, MAX_OFFERS) };
  };
}
