import { getJson, SourceError } from './http.js';

const SITE = 'https://www.gov.uk';
const mh = (path, title) => ({ title: `MoneyHelper: ${title}`, url: `https://www.moneyhelper.org.uk/en/${path}` });

/** `govuk` pages are read and quoted. `links` are only pointed to: MoneyHelper's terms do not allow its content to be reused here. */
export const TOPICS = {
  emergency_savings: { links: [mh('savings/types-of-savings/emergency-savings-how-much-is-enough', 'how much to save for an emergency')] },
  how_to_save: { links: [mh('savings/how-to-save', 'how to save'), mh('savings', 'savings')] },
  budgeting: { links: [mh('everyday-money/budgeting', 'budgeting')] },
  isas: { govuk: 'individual-savings-accounts', links: [mh('savings', 'savings')] },
  lifetime_isa: { govuk: 'lifetime-isa' },
  junior_isa: { govuk: 'junior-individual-savings-accounts' },
  help_to_save: { govuk: 'get-help-savings-low-income' },
  tax_on_savings_interest: { govuk: 'apply-tax-free-interest-on-savings' },
  tax_on_dividends: { govuk: 'tax-on-dividends' },
  state_pension: { govuk: 'new-state-pension', links: [mh('pensions-and-retirement', 'pensions and retirement')] },
  workplace_pensions: { govuk: 'workplace-pensions', links: [mh('pensions-and-retirement', 'pensions and retirement')] },
  tax_on_private_pensions: { govuk: 'tax-on-your-private-pension' },
  pension_credit: { govuk: 'pension-credit' },
  universal_credit: { govuk: 'universal-credit' },
  tax_free_childcare: { govuk: 'tax-free-childcare' },
  marriage_allowance: { govuk: 'marriage-allowance' },
  inheritance_tax: { govuk: 'inheritance-tax' },
  debt_help: { govuk: 'options-for-dealing-with-your-debts', links: [mh('money-troubles/dealing-with-debt/debt-advice-locator', 'find free debt advice')] },
  buying_a_home: { links: [mh('homes/buying-a-home', 'mortgages and buying a home')] },
  scams: { links: [
    { title: 'FCA: protect yourself from scams', url: 'https://www.fca.org.uk/consumers/protect-yourself-scams' },
    { title: 'FCA: report a scam', url: 'https://www.fca.org.uk/consumers/report-scam' },
    mh('money-troubles/scams', 'scams'),
  ] },
  savings_protection: { links: [{ title: 'FSCS: what is covered if a bank fails', url: 'https://www.fscs.org.uk/what-we-cover/' }] },
};

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£', euro: '€', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', times: '×', frac12: '½' };

function decode(text) {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec, hex, name) => {
    if (name) return ENTITIES[name] ?? whole;
    const point = dec ? Number(dec) : parseInt(hex, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

export function toText(html) {
  const text = String(html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<br\b[^>]*>|<\/(p|h[1-6]|ul|ol|div|tr|table|blockquote)>/gi, '\n')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decode(text).split('\n').map((l) => l.replace(/ {2,}/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function createGuidance({ fetch, now = () => new Date() } = {}) {
  async function get({ topic, section }) {
    const entry = Object.hasOwn(TOPICS, topic) ? TOPICS[topic] : null;
    if (!entry) throw new SourceError(`Unknown topic. Choose from: ${Object.keys(TOPICS).join(', ')}.`);
    const links = entry.links ?? [];
    if (!entry.govuk) return { topic, links, note: 'This server gives links only for this topic. Say where they lead, and do not claim to have read them.' };

    const pageUrl = `${SITE}/${entry.govuk}`;
    let page;
    try {
      page = await getJson(`${SITE}/api/content/${entry.govuk}`, { source: 'GOV.UK', fetch });
    } catch (e) {
      throw new SourceError(`${e.message} The page is ${pageUrl}`);
    }
    if (page.withdrawn_notice?.withdrawn_at || page.withdrawn_notice?.explanation) {
      throw new SourceError(`GOV.UK has withdrawn this page, so it is not quoted. See ${pageUrl}`);
    }
    const parts = page.details?.parts;
    if (!parts?.length) throw new SourceError(`GOV.UK has changed how this page is laid out. Read it at ${pageUrl}`);
    const part = section ? parts.find((p) => p.slug === section) : parts[0];
    if (!part) throw new SourceError(`No such section. Choose from: ${parts.map((p) => p.slug).join(', ')}.`);

    return {
      topic,
      title: `${page.title}: ${part.title}`,
      text: toText(part.body),
      source_url: `${pageUrl}/${part.slug}`,
      last_major_change: page.public_updated_at?.slice(0, 10),
      read_at: now().toISOString(),
      licence: 'Contains public sector information licensed under the Open Government Licence v3.0.',
      sections: parts.map((p) => ({ id: p.slug, title: p.title })),
      links,
    };
  }
  return { get };
}
