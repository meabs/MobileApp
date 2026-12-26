import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegister } from '../src/register.js';
import { fakeFetch, registerRoutes, ok, none } from './helpers.js';

const F = '/services/V0.1/Firm/999001';
const make = (over) => {
  const net = fakeFetch(registerRoutes(over));
  return { ...net, register: createRegister({ email: 'me@example.test', key: 'SECRET-KEY', fetch: net.fetch }) };
};

test('search returns name, reference number and status', async () => {
  const { register } = make();
  const r = await register.search('Fernway');
  assert.deepEqual(r.firms, [{ name: 'Fernway Insurance Limited (Postcode: ZZ1 1ZZ)', frn: '999001', status: 'Authorised' }]);
  assert.equal(r.total, 1);
});

test('a search with no match is an empty list, not an error', async () => {
  const { register } = make({ '/services/V0.1/Search?q=Nobody&type=firm': none('04-01') });
  assert.deepEqual((await register.search('Nobody')).firms, []);
});

test('sign-in headers go only to the Register', async () => {
  const { register, calls } = make();
  await register.search('Fernway');
  assert.equal(calls[0].host, 'register.fca.org.uk');
  assert.equal(calls[0].headers['X-AUTH-EMAIL'], 'me@example.test');
  assert.equal(calls[0].headers['X-AUTH-KEY'], 'SECRET-KEY');
  assert.equal(calls[0].options.redirect, 'error');
});

test('without a key it says so and makes no request', async () => {
  const net = fakeFetch({});
  const register = createRegister({ fetch: net.fetch });
  await assert.rejects(register.search('Fernway'), /FCA_REGISTER_EMAIL/);
  assert.equal(net.calls.length, 0);
});

test('a refused key is reported as a sign-in problem, never as "no firm found"', async () => {
  for (const code of ['11', '21']) {
    const { register } = make({ [F]: { Status: `FSR-API-01-01-${code}`, Message: 'Unauthorised' } });
    await assert.rejects(register.check({ frn: '999001' }), /refused the email or key/);
  }
});

test('errors never carry the key', async () => {
  const { register } = make({ [F]: new Error('connect failed SECRET-KEY') });
  await assert.rejects(register.check({ frn: '999001' }), (e) => !e.message.includes('SECRET-KEY'));
});

test('a reply that is not JSON is reported as the Register being unavailable', async () => {
  const register = createRegister({ email: 'a', key: 'b', fetch: async () => new Response('<html>maintenance</html>') });
  await assert.rejects(register.search('Fernway'), /unavailable/);
});

test('a reply with no known status is an error', async () => {
  const { register } = make({ [F]: { Data: null } });
  await assert.rejects(register.check({ frn: '999001' }), /did not understand/);
});

test('too many requests is reported plainly', async () => {
  const { register } = make({ [F]: { httpStatus: 429 } });
  await assert.rejects(register.check({ frn: '999001' }), /too many requests/i);
});

test('an authorised firm with matching details', async () => {
  const { register } = make();
  const r = await register.check({ frn: '999001', name: 'Fernway Insurance Ltd', phone: '020 7946 0000', website: 'https://fernway.example/pay' });
  assert.equal(r.found, true);
  assert.equal(r.standing, 'authorised');
  assert.deepEqual(r.comparison, { name: 'matches', phone: 'matches', website: 'matches' });
  assert.deepEqual(r.permissions.items, ['Effecting contracts of insurance']);
  assert.deepEqual(r.warnings, []);
});

test('trading names match, former names are called out', async () => {
  const { register } = make();
  assert.equal((await register.check({ frn: '999001', name: 'Fernway Direct' })).comparison.name, 'matches');
  const old = await register.check({ frn: '999001', name: 'Old Fern Cover' });
  assert.equal(old.comparison.name, 'former name');
  assert.equal(old.warnings.length, 1);
});

test('different contact details raise a clone-firm warning', async () => {
  const { register } = make();
  const r = await register.check({ frn: '999001', phone: '07700 900123', website: 'fernway.example.pay-now.test' });
  assert.deepEqual(r.comparison, { phone: 'different', website: 'different' });
  assert.match(r.warnings.join(' '), /clone/i);
});

test('a phone written with +44 (0) still matches', async () => {
  const { register } = make();
  assert.equal((await register.check({ frn: '999001', phone: '+44 (0)20 7946 0000' })).comparison.phone, 'matches');
});

test('only the exact status "Authorised" counts as authorised', async () => {
  const cases = { 'No longer authorised': 'not current', Unauthorised: 'not current', Cancelled: 'not current', Registered: 'registered only', 'Something new': 'unclear' };
  for (const [Status, standing] of Object.entries(cases)) {
    const { register } = make({ [F]: ok('02-01', [{ 'Organisation Name': 'Fernway', FRN: '999001', Status }]) });
    const r = await register.check({ frn: '999001' });
    assert.equal(r.standing, standing, Status);
    assert.ok(r.warnings.length > 0, Status);
  }
});

test('if a lookup fails the comparison says "not checked", not "different"', async () => {
  const { register } = make({ [`${F}/Address`]: { httpStatus: 500 } });
  const r = await register.check({ frn: '999001', phone: '07700 900123' });
  assert.equal(r.comparison.phone, 'not checked');
  assert.match(r.warnings.join(' '), /could not be checked/);
});

test('a firm with no listed phone gives "not listed"', async () => {
  const { register } = make({ [`${F}/Address`]: none('02-02') });
  assert.equal((await register.check({ frn: '999001', phone: '07700 900123' })).comparison.phone, 'not listed');
});

test('all pages are read before a name is called different', async () => {
  const { register } = make({
    [`${F}/Names`]: ok('02-04', [{ 'Current Names': [{ Name: 'A' }] }], { page: '1', per_page: '1', total_count: '2', Next: 'https://evil.test/' }),
    [`${F}/Names?pgnp=2`]: ok('02-04', [{ 'Current Names': [{ Name: 'Second Page Cover' }] }], { page: '2', per_page: '1', total_count: '2' }),
  });
  assert.equal((await register.check({ frn: '999001', name: 'Second Page Cover' })).comparison.name, 'matches');
});

test('special notices on the record become warnings', async () => {
  const { register } = make({ [F]: ok('02-01', [{ 'Organisation Name': 'Fernway', FRN: '999001', Status: 'Authorised', 'Exceptional Info Details': [{ 'Exceptional Info Title': 'Notice', 'Exceptional Info Body': 'This firm is in administration.' }] }]) });
  assert.match((await register.check({ frn: '999001' })).warnings.join(' '), /in administration/);
});

test('an unknown reference number', async () => {
  const { register } = make({ '/services/V0.1/Firm/111111': none('02-01') });
  const r = await register.check({ frn: '111111' });
  assert.equal(r.found, false);
  assert.ok(r.warnings.length > 0);
});

test('reference numbers must be six or seven digits', async () => {
  const { register, calls } = make();
  await assert.rejects(register.check({ frn: '../Search' }), /six or seven digits/);
  assert.equal(calls.length, 0);
});
