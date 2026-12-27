import { checkClient, pair, whoIs } from './access.js';
import { bankBack, banks } from './banks.js';
import { cheaper } from './bills.js';
import { chatRequest, jobRequest, livePass, liveSetup, pictureSize, ROOM_FOR_PICTURE, write } from './gemini.js';
import { haggle } from './haggle.js';
import { lookup } from './lookup.js';
import { paper } from './paper.js';
import { Problem } from './problem.js';
import { screens } from './screens.js';
import { shops } from './shops.js';

export { Limiter } from './limiter.js';
export { Nightly } from './nightly.js';

const MAX_BODY = 256 * 1024;

async function readBody(request, isChat) {
  const max = isChat ? MAX_BODY + ROOM_FOR_PICTURE : MAX_BODY;
  const tooBig = new Problem(413, 'too_big', 'That request is too big.');
  if (Number(request.headers.get('content-length')) > max) throw tooBig;
  const declared = Number(request.headers.get('content-length'));
  let size = declared || 0;
  let raw;
  if (declared) raw = await request.text(); // read in one go: collecting it piece by piece costs more processor time
  else {
    const chunks = [];
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength;
      if (size > max) throw tooBig;
      chunks.push(chunk);
    }
    raw = await new Blob(chunks).text();
  }
  let body;
  try { body = JSON.parse(raw); } catch { /* answered below */ }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Problem(400, 'bad_request', 'Send a JSON object.');
  if (isChat && size - pictureSize(body) > MAX_BODY) throw tooBig;
  return body;
}

// Spoken conversations, price searches and bill checks cost more than written answers, so each is counted apart.
const PREFIX = { written: '', live: 'LIVE_', shops: 'SHOPS_', cheaper: 'BILLS_', finds: 'FINDS_', screens: 'SCREENS_', paper: 'PAPER_', haggle: 'HAGGLE_' };
const limitsOf = (env, kind) => ({
  perMinute: Number(env.PER_MINUTE),
  perDay: Number(env[`${PREFIX[kind]}PER_DAY`]),
  allPerDay: Number(env[`ALL_${PREFIX[kind]}PER_DAY`]),
  ...(kind === 'shops' && { allPerMonth: Number(env.ALL_SHOPS_PER_MONTH) }), // Brave's free searches are counted by the month
});
// The agent-first app makes screens and talks, with its own instructions and tools, and its hired agents look things up. Screens, papers and haggling are only for it.
const HIRED = ['cheaper', 'finds', 'shops'];
const ITS_OWN = ['screens', 'paper', 'haggle'];
const mayUse = (app, area) => (app === 'agent' ? [...ITS_OWN, 'live', ...HIRED].includes(area) : !ITS_OWN.includes(area));
const nightly = (env) => env.NIGHTLY.get(env.NIGHTLY.idFromName('everyone'));
const limiter = (env, kind) => env.LIMITER.get(env.LIMITER.idFromName(kind));

async function answer(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;
  if (request.method === 'GET' && pathname === '/v1/banks/back') return bankBack(url, env); // opened by a browser, so no client ID or pass
  const app = checkClient(request, env);
  if (request.method === 'POST' && pathname === '/v1/pair') {
    return Response.json(await pair(await readBody(request), request, env, env.LIMITER.get(env.LIMITER.idFromName('signing-in'))));
  }
  const who = await whoIs(request, env);
  if (request.method === 'GET' && pathname === '/v1/me') {
    const [left, liveLeft] = await Promise.all(['written', 'live'].map((kind) => limiter(env, kind).left(who, limitsOf(env, kind))));
    if (app !== 'agent') return Response.json({ tester: who, left, liveLeft });
    const purse = limiter(env, 'screens');
    const [screensLeft, spentToday] = await Promise.all([purse.left(who, limitsOf(env, 'screens')), purse.spent()]);
    return Response.json({ tester: who, left, liveLeft, screens: { left: screensLeft, spentToday, stopsAt: Number(env.SCREENS_DOLLARS_PER_DAY) },
      // Only when asked for, so that a build already in use gets the answer it knows.
      ...(url.searchParams.has('talks') && { talks: { spentToday: await limiter(env, 'talks').spent(), stopsAt: Number(env.TALKS_DOLLARS_PER_DAY) } }) });
  }
  const [, area, name] = /^\/v1\/(chat|live|jobs|lookup|banks|shops|cheaper|finds|screens|paper|haggle)(?:\/(\w+))?$/.exec(pathname) ?? [];
  const named = area === 'jobs' || area === 'lookup' || area === 'banks';
  if (request.method !== 'POST' || !area || named !== Boolean(name) || !mayUse(app, area)) throw new Problem(404, 'not_found', 'There is nothing here.');

  // Everything is checked before the allowance is used, so a malformed request costs nothing.
  const body = await readBody(request, area === 'chat');
  const run = await {
    banks: async () => { const go = await banks(name, body, env, who); return async () => Response.json(await go()); },
    chat: () => { const r = chatRequest(body, env, app); return () => write(r, env); },
    jobs: () => { const r = jobRequest(name, body); return () => write(r, env); },
    live: () => { const s = liveSetup(body, env, app); return () => livePass(s, env); },
    lookup: () => { const find = lookup(name, body, env); return async () => Response.json({ result: await find() }); },
    cheaper: () => { const find = cheaper(body, env); return async () => Response.json(await find()); },
    // The answer is the same for everyone. "details" adds what was refused and why, for testing.
    finds: () => async () => Response.json(await nightly(env).finds(body.details === true)),
    screens: () => { const plan = screens(body, env, limiter(env, 'screens')); return async () => Response.json(await plan()); },
    // Papers and haggling share one day's spending stop, apart from the one for screens.
    paper: () => { const read = paper(body, env, limiter(env, 'talks')); return async () => Response.json(await read()); },
    haggle: () => { const turn = haggle(body, env, limiter(env, 'talks')); return async () => Response.json(await turn()); },
    shops: () => { const find = shops(body, env); return async () => Response.json(await find()); },
  }[area]();
  const kind = Object.hasOwn(PREFIX, area) ? area : 'written';
  const allowed = await limiter(env, kind).take(app === 'agent' && HIRED.includes(kind) ? `${who}+agent` : who, limitsOf(env, kind)); // its lookups have a day's count of their own, inside the same total for everyone
  if (!allowed.ok) {
    const message = { slow_down: 'That’s a lot at once. Try again in a minute.', monthly_limit: 'This month’s allowance is used up.' }[allowed.code] ?? 'Today’s allowance is used up. It starts again at midnight UTC.';
    // The apps already know daily_limit, so the month's stop is told the same way.
    throw new Problem(429, allowed.code === 'monthly_limit' ? 'daily_limit' : allowed.code, message, { 'retry-after': String(allowed.retryAfter) });
  }
  return run();
}

export default {
  async scheduled(_event, env) { await nightly(env).begin(); },
  async fetch(request, env) {
    const origin = request.headers.get('origin');
    const known = origin && env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).includes(origin);
    let response;
    try {
      // Browsers enforce this; other programs can send any origin, so it is tidiness and not a lock.
      if (origin && !known) throw new Problem(403, 'wrong_origin', 'This API is only for the Cancara app.');
      response = request.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await answer(request, env);
    } catch (e) {
      if (!(e instanceof Problem)) console.error('Unexpected failure', e?.name);
      const p = e instanceof Problem ? e : new Problem(503, 'unavailable', 'Something went wrong. Try again.');
      response = Response.json({ error: { code: p.code, message: p.message }, ...p.more }, { status: p.status, headers: p.headers });
    }
    const { headers } = response;
    headers.set('cache-control', 'no-store');
    headers.set('x-content-type-options', 'nosniff');
    headers.set('vary', 'origin');
    if (known) {
      headers.set('access-control-allow-origin', origin);
      headers.set('access-control-expose-headers', 'retry-after');
      if (request.method === 'OPTIONS') {
        headers.set('access-control-allow-headers', 'authorization, content-type, x-cancara-client');
        headers.set('access-control-allow-methods', 'GET, POST');
        headers.set('access-control-max-age', '86400');
      }
    }
    return response;
  },
};
