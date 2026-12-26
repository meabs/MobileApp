import test from 'node:test';
import assert from 'node:assert/strict';
import { ruleLink } from '../src/handbook.js';

test('builds the official page address for a rule', () => {
  const cases = {
    'PRIN 2A': 'https://handbook.fca.org.uk/handbook/prin2a',
    'PRIN 2A.2': 'https://handbook.fca.org.uk/handbook/prin2a/prin2as2',
    'prin 2a.2.14r': 'https://handbook.fca.org.uk/handbook/prin2a/prin2as2',
    'ICOBS 2.7': 'https://handbook.fca.org.uk/handbook/icobs2/icobs2s7',
  };
  for (const [ref, url] of Object.entries(cases)) assert.equal(ruleLink(ref).url, url, ref);
});

test('says the rule text was not read', () => {
  const r = ruleLink('PRIN 2A.2');
  assert.equal(r.reference, 'PRIN 2A.2');
  assert.equal(r.text_available, false);
  assert.match(r.note, /do not quote/i);
});

test('rejects sourcebooks and references that are not real in form', () => {
  for (const bad of ['MADEUP 1.2', 'PRIN', '../../x', 'PRIN 2A.2/../..']) assert.throws(() => ruleLink(bad), /reference/i, bad);
});
