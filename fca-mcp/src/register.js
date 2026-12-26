import { getJson, SourceError } from './http.js';

const BASE = 'https://register.fca.org.uk/services/V0.1';
const SOURCE = 'The FCA Register';
const MAX_PAGES = 10;

const lowerKeys = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k.toLowerCase().trim(), v]));
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);

const tidyName = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, '')
    .replace(/\blimited\b/g, 'ltd').replace(/\bpublic ltd company\b/g, 'plc').replace(/\s+/g, ' ').trim();

const tidyPhone = (s) => String(s).replace(/\(0\)/g, '').replace(/[^\d+]/g, '').replace(/^(\+|00)44/, '0').replace(/^00+/, '0');

function tidySite(s) {
  const text = String(s).trim();
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function standingOf(status) {
  const s = String(status ?? '').toLowerCase().trim();
  if (s === 'authorised') return 'authorised';
  if (s === 'registered') return 'registered only';
  if (/no longer|unauthorised|not authorised|cancelled|revoked|former/.test(s)) return 'not current';
  return 'unclear';
}

const STANDING_WARNING = {
  'registered only': 'Registered is not the same as authorised: the FCA supervises registered firms for fewer things.',
  'not current': 'This firm is not currently authorised by the FCA.',
  unclear: 'The Register gives a status this server does not recognise. Read the record itself before relying on it.',
};

export function createRegister({ email, key, fetch } = {}) {
  /** Returns { rows, total }. No match gives no rows; every other problem throws. */
  async function read(path, params = {}) {
    if (!email || !key) {
      throw new SourceError('The FCA Register is not connected. Set FCA_REGISTER_EMAIL and FCA_REGISTER_KEY for this server. Nothing was checked.');
    }
    const rows = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const query = new URLSearchParams(page > 1 ? { ...params, pgnp: page } : params).toString();
      const reply = await getJson(`${BASE}${path}${query ? `?${query}` : ''}`, {
        source: SOURCE, fetch, headers: { 'X-AUTH-EMAIL': email, 'X-AUTH-KEY': key },
      });
      const code = /^FSR-API-(\d\d-\d\d)-(\d\d)$/.exec(reply?.Status ?? '');
      if (!code) throw new SourceError(`${SOURCE} sent a reply this server did not understand. Nothing was checked.`);
      const [, area, result] = code;
      if (area === '01-01' && result !== '00') throw new SourceError(`${SOURCE} refused the email or key. Nothing was checked.`);
      if (result === '11') return { rows, total: rows.length };
      if (result !== '00') throw new SourceError(`${SOURCE} could not answer that request (${reply.Status}). Nothing was checked.`);

      rows.push(...asList(reply.Data));
      const info = lowerKeys(reply.ResultInfo);
      const total = Number(info.total_count) || rows.length;
      const size = Number(info.per_page) || total;
      // Searches can be long, and only the first page is useful.
      if (path === '/Search' || page * size >= total) return { rows, total };
    }
    throw new SourceError(`${SOURCE} has more entries for this firm than this server reads.`);
  }

  async function search(name) {
    const { rows, total } = await read('/Search', { q: name, type: 'firm' });
    const firms = rows.map(lowerKeys).map((r) => ({ name: r.name, frn: String(r['reference number'] ?? ''), status: r.status }));
    return { firms, total };
  }

  async function check({ frn, name, phone, website }) {
    if (!/^\d{6,7}$/.test(String(frn))) throw new SourceError('A firm reference number is six or seven digits. Use find_firm to look one up.');
    const main = await read(`/Firm/${frn}`);
    const record = lowerKeys(main.rows[0]);
    if (!main.rows.length) {
      return { found: false, frn, warnings: ['No firm on the FCA Register has this reference number. If a financial firm gave it to you, treat that as a warning sign.'] };
    }

    const [names, addresses, permissions] = await Promise.all(
      ['Names', 'Address', 'Permissions'].map((part) => read(`/Firm/${frn}/${part}`).catch((e) => {
        if (e instanceof SourceError) return null;
        throw e;
      })),
    );

    const warnings = [];
    const standing = standingOf(record.status);
    if (STANDING_WARNING[standing]) warnings.push(STANDING_WARNING[standing]);
    for (const notice of asList(record['exceptional info details'])) {
      const text = typeof notice === 'string' ? notice : Object.values(notice ?? {}).filter((v) => typeof v === 'string').join(': ');
      if (text) warnings.push(`Notice on the Register: ${text}`);
    }

    const current = [record['organisation name']];
    const previous = [];
    for (const group of (names?.rows ?? []).map(lowerKeys)) {
      current.push(...asList(group['current names']).map((n) => lowerKeys(n).name));
      previous.push(...asList(group['previous names']).map((n) => lowerKeys(n).name));
    }
    const contacts = (addresses?.rows ?? []).map(lowerKeys).map((a) => ({
      type: a['address type'],
      phone: a['phone number'] || undefined,
      website: a['website address'] || undefined,
      address: [...Object.keys(a).filter((k) => k.startsWith('address line')).sort().map((k) => a[k]), a.town, a.county, a.postcode, a.country].filter(Boolean).join(', '),
    }));

    const comparison = {};
    const compare = (given, listed, tidy) => {
      if (!addresses) return 'not checked';
      const known = listed.filter(Boolean).map(tidy).filter(Boolean);
      if (!known.length) return 'not listed';
      return known.includes(tidy(given)) ? 'matches' : 'different';
    };
    if (name) {
      const same = (n) => n && tidyName(n) === tidyName(name);
      if (current.some(same)) comparison.name = 'matches';
      else if (!names) comparison.name = 'not checked';
      else if (previous.some(same)) comparison.name = 'former name';
      else comparison.name = 'different';
    }
    if (phone) comparison.phone = compare(phone, contacts.map((c) => c.phone), tidyPhone);
    if (website) comparison.website = compare(website, contacts.map((c) => c.website), tidySite);

    if (comparison.name === 'different') warnings.push('The name given is not one the Register lists for this reference number.');
    if (comparison.name === 'former name') warnings.push('The name given is a former name of this firm.');
    if (comparison.phone === 'different' || comparison.website === 'different') {
      warnings.push('The contact details given are not the ones on the Register. Clone firms copy a real firm\'s name and number, so use the contact details on the Register instead.');
    }
    if (Object.values(comparison).includes('not listed')) warnings.push('The Register lists nothing to compare for at least one detail.');
    if (Object.values(comparison).includes('not checked')) warnings.push('Some details could not be checked because the Register did not answer. This is not a match.');

    return {
      found: true,
      frn: String(frn),
      name: record['organisation name'],
      status: record.status,
      status_since: record['status effective date'],
      standing,
      comparison,
      warnings,
      other_names: names ? current.slice(1).filter(Boolean) : undefined,
      register_contacts: contacts,
      permissions: permissions
        ? { checked: true, items: permissions.rows.flatMap((r) => Object.keys(r)) }
        : { checked: false, items: [] },
    };
  }

  return { search, check };
}
