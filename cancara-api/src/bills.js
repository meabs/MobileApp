import { Problem } from './problem.js';

/**
 * Is there a cheaper deal for a household bill? Only energy has prices that are free, current and the suppliers' own:
 * some publish their rates at an open address. For broadband and mobile there is no such source, so none are given.
 * Only half a postcode leaves here, and nothing is kept.
 */
const ANSWER_WITHIN = 10_000;
const MAX_DEALS = 3;
const DAY = 86_400_000;
const REGIONS = 'https://api.octopus.energy/v1/industry/grid-supply-points/';

// Only plain fixed deals that anyone can take: the suppliers' other names need an electric car, a heat pump or a smart meter.
// Not here: EDF, whose website terms do not let others use its name or prices without written permission.
const SUPPLIERS = {
  octopus: { name: 'Octopus Energy', api: 'https://api.octopus.energy/v1/products/', starts: 'OE-FIX-', plain: /^OE-FIX-\d+M-[\d-]+$/, url: 'https://octopus.energy/' },
  eon: { name: 'E.ON Next', api: 'https://api.eonnext-kraken.energy/v1/products/', starts: 'NEXT_FIXED_', plain: /^NEXT_FIXED_\d+M_V[\d_]+$/, url: 'https://www.eonnext.com/' },
};

// Ofgem's price cap for one-rate electricity and gas by Direct Debit, in pence: electricity unit and daily, gas unit and daily.
// Gas includes 5% VAT. Change this every quarter. https://www.ofgem.gov.uk/energy-price-cap
export const CAP = {
  from: '2027-01-01', to: '2027-03-31',
  rates: {
    A: ['Eastern England', 33.05, 51.76, 10.90, 29.28], B: ['East Midlands', 31.65, 51.38, 10.81, 29.37], C: ['London', 33.08, 42.88, 11.14, 30.19],
    D: ['Merseyside and Northern Wales', 34.44, 67.59, 10.90, 30.06], E: ['West Midlands', 32.00, 57.16, 10.89, 29.68], F: ['North Eastern England', 31.69, 61.51, 10.92, 29.77],
    G: ['North Western England', 32.85, 45.62, 10.85, 29.78], H: ['Southern England', 32.78, 47.74, 11.16, 29.10], J: ['South Eastern England', 33.29, 52.25, 11.04, 29.21],
    K: ['Southern Wales', 32.92, 55.35, 11.08, 29.94], L: ['South Western England', 32.86, 55.51, 11.11, 29.26], M: ['Yorkshire', 32.11, 61.59, 10.89, 29.73],
    N: ['Southern Scotland', 32.57, 61.33, 10.86, 29.86], P: ['Northern Scotland', 32.40, 55.07, 10.86, 29.84],
  },
};
const VAT = 0.05;
const NO_VAT = [Date.parse('2026-10-01'), Date.parse('2027-07-01')]; // on household electricity; gas always has it

const LINKS = [
  { label: 'Ofcom’s approved comparison sites', url: 'https://www.ofcom.org.uk/phones-telecoms-and-internet/advice-for-consumers/costs-and-billing/price-comparison' },
  { label: 'Ofcom’s list of cheaper deals for people on some benefits', url: 'https://www.ofcom.org.uk/phones-and-broadband/saving-money/social-tariffs' },
];

const bad = (message) => new Problem(400, 'bad_request', message);
const down = () => new Problem(502, 'unavailable', 'The energy suppliers could not be reached.');
const pounds = (pence) => Math.round(pence) / 100;

// E.ON Next refuses a request that doesn't say what sent it, and a Worker says nothing by default.
async function get(url) {
  const r = await fetch(url, { redirect: 'manual', headers: { accept: 'application/json', 'user-agent': 'bill-check/1.0' }, signal: AbortSignal.timeout(ANSWER_WITHIN) });
  if (!r.ok) throw new Error(`status ${r.status}`); // the address and body are never shown
  return r.json();
}

/** The share of electricity's VAT to add over the year from now, as it comes back part way through. */
export const electricityVat = (now) => VAT * (1 - Math.max(0, Math.min(now + 365 * DAY, NO_VAT[1]) - Math.max(now, NO_VAT[0])) / (365 * DAY));

/** A year's cost in pence, VAT included. Rates come in without it. */
function year(use, rates, now) {
  const cost = (fuel, vat) => (use[fuel] ? (use[fuel].kwh_year * rates[fuel].unit + 365 * rates[fuel].daily) * (1 + vat) : 0);
  return cost('electricity', electricityVat(now)) + cost('gas', VAT);
}

const RANGES = { kwh_year: [50, 100_000], unit: [1, 200], daily: [0, 300] };
function readFuel(name, fuel) {
  if (fuel === undefined || fuel === null) return null;
  const clean = {};
  for (const [key, [min, max]] of Object.entries(RANGES)) {
    const n = fuel?.[key];
    if (!Number.isFinite(n) || n < min || n > max) throw bad(`"${name}.${key}" must be a number from ${min} to ${max}.`);
    clean[key] = n;
  }
  return clean;
}

/** The price regions for half a postcode. A few postcodes sit across two. */
async function regionsOf(area) {
  const named = Object.keys(CAP.rates).find((k) => CAP.rates[k][0].toLowerCase() === area.toLowerCase());
  if (named) return [named];
  const { results } = await get(`${REGIONS}?${new URLSearchParams({ postcode: area.toUpperCase() })}`);
  return [...new Set(results.map((r) => String(r.group_id).replace('_', '')))].filter((k) => Object.hasOwn(CAP.rates, k));
}

/** The fee for leaving, in pence for each fuel. The lists only give it in words. */
function feeIn(words) {
  const [, before, after] = /£(\d+)(?: early)? exit fee per fuel|exit fee of £(\d+) per fuel/i.exec(words ?? '') ?? [];
  return before || after ? Number(before || after) * 100 : null;
}

/** The one price in force now for people who pay by Direct Debit, without VAT. Anything unclear is an error, never a guess. */
async function priceOf(url, now) {
  const { results } = await get(url);
  const fits = results.filter((x) => (x.payment_method === null || x.payment_method === 'DIRECT_DEBIT') && Date.parse(x.valid_from) <= now && !(x.valid_to && Date.parse(x.valid_to) <= now));
  if (fits.length !== 1 || !(fits[0].value_exc_vat > 0)) throw new Error('no clear price');
  return fits[0].value_exc_vat;
}

/** One supplier's newest plain fixed deal of each length, priced for the region. */
async function dealsFrom({ name, api, starts, plain, url }, region, use, now) {
  const open = (p) => plain.test(p.code) && p.direction === 'IMPORT' && !p.is_variable && !p.is_restricted && !p.is_business && !p.is_prepay
    && Date.parse(p.available_from) <= now && !(p.available_to && Date.parse(p.available_to) <= now);
  const newest = new Map(); // by length in months
  let next = `${api}?${new URLSearchParams({ is_business: 'false', is_variable: 'false', is_prepay: 'false', page_size: '100' })}`;
  for (let page = 0; next && page < 4; page += 1) {
    if (new URL(next).origin !== new URL(api).origin) throw new Error('odd next page');
    const { results, next: more } = await get(next);
    for (const p of results) if (open(p) && !(Date.parse(newest.get(p.term)?.available_from) >= Date.parse(p.available_from))) newest.set(p.term, p);
    next = results.at(-1)?.code > `${starts}~` ? null : more; // the lists are in order of code, and each page is big
  }
  const vatNow = now >= NO_VAT[0] && now < NO_VAT[1] ? 0 : VAT;
  const priced = await Promise.allSettled([...newest.values()].map(async (p) => {
    const fee = feeIn(p.description);
    if (!Number.isInteger(p.term) || fee === null) throw new Error('unclear deal');
    const read = async (fuel, letter, vat) => {
      if (!use[fuel]) return null;
      const at = `${api}${p.code}/${fuel}-tariffs/${letter}-1R-${p.code}-${region}`;
      const [unit, daily] = await Promise.all(['standard-unit-rates', 'standing-charges'].map((x) => priceOf(`${at}/${x}/`, now)));
      return { unit, daily, show: { unit: Math.round(unit * (1 + vat) * 100) / 100, daily: Math.round(daily * (1 + vat) * 100) / 100 } };
    };
    const [electricity, gas] = await Promise.all([read('electricity', 'E', vatNow), read('gas', 'G', VAT)]);
    return {
      supplier: name, name: String(p.display_name || p.full_name).slice(0, 80), months: p.term, electricity: electricity?.show ?? null, gas: gas?.show ?? null,
      exit_fee: pounds(fee * [electricity, gas].filter(Boolean).length), cost: year(use, { electricity, gas }, now), url,
    };
  }));
  return priced.flatMap((x) => (x.status === 'fulfilled' ? x.value : []));
}

/** Checks the request, then returns the function that does the comparing. */
export function cheaper(body, env, now = Date.now()) {
  const checked = new Date(now).toISOString();
  if (body.kind === 'broadband' || body.kind === 'mobile') return async () => ({ checked, kind: body.kind, deals: null, why: 'no_source', links: LINKS });
  if (body.kind !== 'energy') throw bad('"kind" must be energy, broadband or mobile.');
  const area = typeof body.area === 'string' ? body.area.trim() : '';
  if (!/^[a-z]{1,2}\d[a-z\d]?$/i.test(area) && !Object.values(CAP.rates).some(([n]) => n.toLowerCase() === area.toLowerCase())) throw bad('"area" must be the first half of a postcode, such as SW1A.');
  const use = { electricity: readFuel('electricity', body.electricity), gas: readFuel('gas', body.gas) };
  if (!use.electricity && !use.gas) throw bad('Send "electricity", "gas" or both.');
  if (body.tariff !== 'fixed' && body.tariff !== 'variable') throw bad('"tariff" must be fixed or variable.');
  if (typeof body.vat_included !== 'boolean') throw bad('"vat_included" must be true or false: do the printed rates include VAT?');
  const fee = body.exit_fee ?? 0;
  if (!Number.isFinite(fee) || fee < 0 || fee > 1000) throw bad('"exit_fee" must be a number of pounds.');
  const suppliers = Object.entries(SUPPLIERS).filter(([id]) => env.ENERGY_SUPPLIERS.split(',').map((s) => s.trim()).includes(id)).map(([, s]) => s);

  return async () => {
    let regions;
    try { regions = await regionsOf(area); } catch { throw down(); }
    if (!regions.length) throw new Problem(400, 'area_unknown', 'That postcode area isn’t one this can check. Northern Ireland has its own suppliers.');
    if (regions.length > 1) throw new Problem(400, 'area_unclear', `That postcode area is in two price regions. Ask which: ${regions.map((k) => CAP.rates[k][0]).join(' or ')}.`);
    const [region] = regions;
    const [label, unit, daily, gasUnit, gasDaily] = CAP.rates[region];
    const capped = { electricity: { unit, daily }, gas: { unit: gasUnit / (1 + VAT), daily: gasDaily / (1 + VAT) } };
    // The cap for next quarter is known a month ahead. After its last day it says nothing.
    const cap = now < Date.parse(CAP.to) + DAY && now > Date.parse(CAP.from) - 40 * DAY ? { year: pounds(year(use, capped, now)), from: CAP.from, to: CAP.to } : null;

    // A variable tariff moves with the cap, so the rates on an old bill would hide a rise that is already announced.
    const onCap = body.tariff === 'variable';
    if (onCap && !cap) throw new Problem(502, 'unavailable', 'The latest price cap isn’t in yet.');
    const less = (fuel, vat) => use[fuel] && { unit: use[fuel].unit / vat, daily: use[fuel].daily / vat };
    const electricityHadVat = body.vat_included && !(now >= NO_VAT[0] && now < NO_VAT[1]);
    const printed = { electricity: less('electricity', electricityHadVat ? 1 + VAT : 1), gas: less('gas', body.vat_included ? 1 + VAT : 1) };
    const present = year(use, onCap ? capped : printed, now);

    const found = await Promise.allSettled(suppliers.map((s) => dealsFrom(s, region, use, now)));
    const reached = suppliers.filter((_, i) => found[i].status === 'fulfilled' && found[i].value.length);
    if (!reached.length) throw down();
    const deals = found.flatMap((f) => f.value ?? []).map(({ cost, ...d }) => ({ ...d, year: pounds(cost), saving: pounds(present - cost - fee * 100) }))
      .filter((d) => d.saving > 0).sort((a, b) => b.saving - a.saving).slice(0, MAX_DEALS);
    return { checked, kind: 'energy', area: label, suppliers: reached.map((s) => s.name), now: { year: pounds(present), basis: onCap ? 'cap' : 'bill' }, cap, deals };
  };
}
