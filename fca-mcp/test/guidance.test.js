import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuidance, TOPICS } from '../src/guidance.js';
import { fakeFetch } from './helpers.js';

const isa = {
  title: 'Individual Savings Accounts (ISAs)', base_path: '/individual-savings-accounts', document_type: 'guide',
  public_updated_at: '2024-01-02T00:00:00Z', withdrawn_notice: {},
  details: { parts: [
    { slug: 'overview', title: 'Overview', body: '<div class="govspeak"><p>You can save up to &pound;1 in <a href="/x">test</a>.</p><ul><li>one</li><li>two</li></ul></div>' },
    { slug: 'withdrawing-your-money', title: 'Withdrawing your money', body: '<p>Take it out.</p>' },
  ] },
};
const path = '/api/content/individual-savings-accounts';
const make = (page = isa) => { const net = fakeFetch({ [path]: page }); return { ...net, guidance: createGuidance({ fetch: net.fetch, now: () => new Date('2026-12-26T12:00:00Z') }) }; };

test('returns readable text with its source, dates and licence', async () => {
  const { guidance, calls } = make();
  const r = await guidance.get({ topic: 'isas' });
  assert.equal(calls[0].host, 'www.gov.uk');
  assert.match(r.text, /save up to £1 in test/);
  assert.match(r.text, /one\n.*two/);
  assert.doesNotMatch(r.text, /</);
  assert.equal(r.source_url, 'https://www.gov.uk/individual-savings-accounts/overview');
  assert.equal(r.last_major_change, '2024-01-02');
  assert.equal(r.read_at, '2026-12-26T12:00:00.000Z');
  assert.match(r.licence, /Open Government Licence v3\.0/);
  assert.deepEqual(r.sections.map((s) => s.id), ['overview', 'withdrawing-your-money']);
});

test('a named section returns that section', async () => {
  const r = await make().guidance.get({ topic: 'isas', section: 'withdrawing-your-money' });
  assert.match(r.text, /Take it out/);
  assert.match(r.source_url, /withdrawing-your-money$/);
});

test('an unknown section lists the real ones', async () => {
  await assert.rejects(make().guidance.get({ topic: 'isas', section: 'nope' }), /overview, withdrawing-your-money/);
});

test('the Council Tax discounts topic starts with living alone, and says which nations it covers', async () => {
  const page = { ...isa, title: 'How Council Tax works', details: { parts: [{ slug: 'working-out-your-council-tax', title: 'Working out', body: '<p>Bands.</p>' }, { slug: 'who-has-to-pay', title: 'Who has to pay', body: '<p>25% off if you live on your own.</p>' }] } };
  const guidance = createGuidance({ fetch: fakeFetch({ '/api/content/council-tax': page }).fetch });
  const r = await guidance.get({ topic: 'council_tax_discounts' });
  assert.match(r.text, /25% off/);
  assert.equal(r.source_url, 'https://www.gov.uk/council-tax/who-has-to-pay');
  assert.match(r.covers, /England and Wales.*Scotland.*Northern Ireland/);
  assert.match(r.covers_for_you, /England and Wales.*you live in Scotland.*Northern Ireland/);
  assert.match((await guidance.get({ topic: 'council_tax_discounts', section: 'working-out-your-council-tax' })).text, /Bands/);
  assert.equal((await make().guidance.get({ topic: 'isas' })).covers, undefined);
});

test('a page with no sections, for applying to a council, is read whole', async () => {
  const page = { title: 'Apply for Council Tax Reduction', document_type: 'local_transaction', public_updated_at: '2022-05-27T00:00:00Z', details: { introduction: '<p>Apply to your local council.</p>', need_to_know: '\n', more_information: '<p>There’s a different <a href="/x">scheme in Northern Ireland</a>.</p>' } };
  const from = (p) => createGuidance({ fetch: fakeFetch({ '/api/content/apply-council-tax-reduction': p }).fetch });
  const r = await from(page).get({ topic: 'council_tax_reduction' });
  assert.match(r.text, /^Apply to your local council\.\n+There’s a different scheme in Northern Ireland\.$/);
  assert.equal(r.title, 'Apply for Council Tax Reduction');
  assert.equal(r.source_url, 'https://www.gov.uk/apply-council-tax-reduction');
  assert.match(r.covers, /Not Northern Ireland/);
  assert.match(r.covers_for_you, /Northern Ireland has a different scheme.*you live/);
  await assert.rejects(from({ ...page, details: {} }).get({ topic: 'council_tax_reduction' }), /changed how this page is laid out/);
});

test('withdrawn pages are refused', async () => {
  const { guidance } = make({ ...isa, withdrawn_notice: { explanation: 'Old', withdrawn_at: '2025-01-01' } });
  await assert.rejects(guidance.get({ topic: 'isas' }), /withdrawn/);
});

test('if GOV.UK is down the error still gives the page link', async () => {
  const { guidance } = make({ httpStatus: 503 });
  await assert.rejects(guidance.get({ topic: 'isas' }), /https:\/\/www\.gov\.uk\/individual-savings-accounts/);
});

test('MoneyHelper-only topics return links and no copied text', async () => {
  const { guidance, calls } = make();
  const r = await guidance.get({ topic: 'emergency_savings' });
  assert.equal(calls.length, 0);
  assert.equal(r.text, undefined);
  assert.match(r.links[0].url, /^https:\/\/www\.moneyhelper\.org\.uk\//);
});

test('every topic leads somewhere official', () => {
  for (const [id, t] of Object.entries(TOPICS)) {
    assert.ok(t.govuk || t.links?.length, id);
    for (const l of t.links ?? []) assert.match(l.url, /^https:\/\/www\.(moneyhelper\.org\.uk|gov\.uk|fca\.org\.uk|fscs\.org\.uk)\//);
  }
});
