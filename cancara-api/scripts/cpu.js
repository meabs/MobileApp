// Measures the CPU time each kind of request uses, against the free plan's 10 ms. Linux only.
// It reads the whole local runtime's CPU time, so it includes work that Cloudflare would not count: treat it as an upper estimate.
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { BANK, fakeBank } from '../test/bank.js';
import { start, streamed } from '../test/helpers.js';

const page = { title: 'ISAs', details: { parts: Array.from({ length: 8 }, (_, i) => ({ slug: `p${i}`, title: 'Part', body: '<p>Save &pound;20,000 a year</p><ul><li>One</li></ul>'.repeat(100) })) } };
// Three accounts with 500 payments each is a heavy test bank.
const bank = fakeBank({ accounts: Number(process.env.ACCOUNTS ?? 3), payments: Number(process.env.PAYMENTS ?? 500) });
const w = await start({
  env: { ...BANK, PER_MINUTE: '1000000', PER_DAY: '1000000', ALL_PER_DAY: '1000000', LIVE_PER_DAY: '1000000', ALL_LIVE_PER_DAY: '1000000' },
  outside: (call) => (call.url.includes('truelayer') ? bank.outside(call) : answer(call)),
});
function answer({ url }) {
  return (url.includes('gov.uk') ? Response.json(page) : url.includes('auth_tokens') ? Response.json({ name: 'auth_tokens/x' }) : streamed(Array.from({ length: 200 }, () => ({ text: 'Some words here. ' })), 'STOP', 400));
}
const parent = (pid) => { try { return Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[1]); } catch { return 0; } };
const mine = (pid) => { for (let p = pid; p > 1; p = parent(p)) if (p === process.pid) return true; return false; };
const pids = readdirSync('/proc').filter((p) => /^\d+$/.test(p) && mine(Number(p)) && readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('workerd'));
const tick = 1000 / Number(execSync('getconf CLK_TCK'));
const cpu = () => pids.reduce((sum, p) => { const f = readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return sum + (Number(f[11]) + Number(f[12])) * tick; }, 0);

const post = async (path, body) => (await w.send(path, { body })).json();
const { state } = await post('/v1/banks/start', {});
let { link } = await post('/v1/banks/finish', { code: 'good-code', state });
const turn = (n) => [{ role: 'user', parts: [{ text: 'x'.repeat(n) }] }];
for (const [name, path, body] of [
  ['a wrong path (the least any request costs)', '/v1/none', {}],
  ['checking a code', '/v1/me'],
  ['a voice pass', '/v1/live', {}],
  ['a chat turn, 5 KB', '/v1/chat', { contents: turn(5_000) }],
  ['a chat turn, 200 KB', '/v1/chat', { contents: turn(200_000) }],
  ['a chat turn with the largest picture', '/v1/chat', { contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: `/9j/${'Ab+/'.repeat(74_000)}` } }, { text: 'What is this?' }] }] }],
  ['a one-off question', '/v1/jobs/fall', { input: { life: 'x'.repeat(1000), facts: 'x'.repeat(2000), options: 'x'.repeat(1000) } }],
  ['starting a bank sign-in', '/v1/banks/start', {}],
  ['the way back from the bank', `/v1/banks/back?${new URLSearchParams({ code: 'c', state })}`],
  ['reading the test bank', '/v1/banks/accounts', null],
  ['GOV.UK guidance', '/v1/lookup/money_guidance', { topic: 'isas' }],
]) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  const go = async () => { const r = await w.send(path, { body: body === null ? { link } : body }); const text = await r.text(); if (body === null) ({ link } = JSON.parse(text)); if (![200, 302].includes(r.status) && path !== '/v1/none') throw new Error(`${name}: ${r.status}`); };
  const N = 200;
  let from = cpu();
  await go();
  const first = cpu() - from;
  for (let i = 0; i < 30; i += 1) await go();
  from = cpu();
  for (let i = 0; i < N; i += 1) await go();
  console.log(`${name.padEnd(45)} ${((cpu() - from) / N).toFixed(1)} ms   first time ${first.toFixed(0)} ms`);
}
await w.stop();
process.exit(0);
