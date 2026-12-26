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
    for (const l of t.links ?? []) assert.match(l.url, /^https:\/\/www\.(moneyhelper\.org\.uk|fca\.org\.uk|fscs\.org\.uk)\//);
  }
});
