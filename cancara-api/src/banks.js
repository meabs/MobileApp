import { Problem } from './problem.js';

/**
 * Reading a test bank through TrueLayer's sandbox. Read-only: nothing here can move money.
 * Nothing is stored. The app keeps the connection as a "link", which is TrueLayer's refresh token encrypted so that only this Worker,
 * for the same tester, can use it.
 * https://docs.truelayer.com/docs/create-a-connection-v1 and https://docs.truelayer.com/docs/account-data-requests
 */
const AUTH = 'https://auth.truelayer-sandbox.com';
const DATA = 'https://api.truelayer-sandbox.com/data/v1';
const APP = 'cancara-native://bank';
const SIGN_IN_WITHIN = 10 * 60_000;
const ANSWER_WITHIN = 20_000;
const MAX_ACCOUNTS = 5; // each one costs two more calls, and the free plan allows 10 ms of processor time
const MAX_PAYMENTS = 50;
const DAYS = 90;
const DAY = 86_400_000;

const bad = (message) => new Problem(400, 'bad_request', message);
const down = () => new Problem(502, 'unavailable', 'The test bank did not answer.');
const expired = () => new Problem(401, 'bank_expired', 'The link to the test bank has ended. Connect it again.');
// TrueLayer gives sandbox clients this prefix, so a live client's keys can't switch this on by mistake.
const isOn = (env) => env.TRUELAYER_CLIENT_ID?.startsWith('sandbox-') && env.TRUELAYER_CLIENT_SECRET && env.BANK_SEAL && env.BANK_REDIRECT;

/* Encryption. "purpose" is checked when it is opened, so a sign-in can't be passed off as a link, nor one tester's link as another's. */
const bytes = (s) => new TextEncoder().encode(s);
const sealKey = async (env) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bytes(`cancara-bank|${env.BANK_SEAL}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(env, purpose, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const hidden = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(purpose) }, await sealKey(env), bytes(JSON.stringify(value))));
  return btoa(String.fromCharCode(...iv, ...hidden)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
async function open(env, purpose, sealed) {
  if (typeof sealed !== 'string' || !/^[\w-]{40,8000}$/.test(sealed)) return null;
  try {
    const all = Uint8Array.from(atob(sealed.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const shown = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: bytes(purpose) }, await sealKey(env), all.subarray(12));
    return JSON.parse(new TextDecoder().decode(shown));
  } catch { return null; }
}
const openState = async (env, state) => { const s = await open(env, 'sign-in', state); return s?.until > Date.now() ? s : null; };

async function ask(url, init) {
  let answer;
  try {
    answer = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(ANSWER_WITHIN) });
    if (answer.ok) return init.method === 'DELETE' ? null : await answer.json();
  } catch { throw down(); }
  const { error } = await answer.json().catch(() => ({}));
  if (['invalid_grant', 'invalid_authorization_code', 'invalid_token', 'access_denied', 'sca_exceeded'].includes(error)) throw expired();
  console.error('TrueLayer call failed', answer.status, /^\w{1,40}$/.test(error) ? error : ''); // never the body: it can hold account details
  if (answer.status === 429) throw new Problem(429, 'slow_down', 'The test bank is busy. Try again in a minute.', { 'retry-after': '60' });
  throw down();
}
const token = (env, fields) => ask(`${AUTH}/connect/token`, { method: 'POST', body: new URLSearchParams({ client_id: env.TRUELAYER_CLIENT_ID, client_secret: env.TRUELAYER_CLIENT_SECRET, ...fields }) });
const makeLink = (env, who, refresh) => seal(env, `link|${who}`, { refresh });

/** Opens a link and swaps it for an access token. TrueLayer may change the refresh token each time, so the new link replaces the old. */
async function connect(env, who, link) {
  const held = await open(env, `link|${who}`, link);
  if (!held?.refresh) throw expired();
  const { access_token: access, refresh_token: next } = await token(env, { grant_type: 'refresh_token', refresh_token: held.refresh });
  if (!access) throw down();
  return { access, link: await makeLink(env, who, next ?? held.refresh) };
}

const short = (s, max = 80) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** Hides sort codes, account and card numbers that banks write into a payment's description. */
const hideNumbers = (s) => s.replace(/\d(?:[ -]?\d){5,}/g, '…');
const words = (s) => { const t = short(s, 40).replaceAll('_', ' ').toLowerCase(); return t && t[0].toUpperCase() + t.slice(1); };

const payment = (t) => ({
  id: t.normalised_provider_transaction_id ?? t.transaction_id,
  date: t.timestamp,
  name: short(hideNumbers(t.merchant_name || t.description || 'Payment')),
  amount: t.transaction_type === 'DEBIT' ? -Math.abs(t.amount) : t.transaction_type === 'CREDIT' ? Math.abs(t.amount) : t.amount,
  category: short(t.transaction_classification?.[0], 40) || words(t.transaction_category) || 'Other',
});

async function readBank(env, who, body) {
  const { access, link } = await connect(env, who, body.link);
  try {
    const get = async (path) => (await ask(DATA + path, { headers: { authorization: `Bearer ${access}` } })).results ?? [];
    const day = (ms) => new Date(ms).toISOString().slice(0, 10);
    const range = `from=${day(Date.now() - DAYS * DAY)}&to=${day(Date.now())}`;
    const found = (await get('/accounts')).slice(0, MAX_ACCOUNTS);
    const accounts = await Promise.all(found.map(async (a) => {
      const path = `/accounts/${encodeURIComponent(a.account_id)}`;
      const [[balance], payments] = await Promise.all([get(`${path}/balance`), get(`${path}/transactions?${range}`)]);
      // Dates are ISO 8601, so they sort as text.
      const latest = payments.sort((x, y) => (x.timestamp < y.timestamp ? 1 : x.timestamp > y.timestamp ? -1 : 0)).slice(0, MAX_PAYMENTS);
      return {
        id: a.account_id, name: short(hideNumbers(a.display_name || 'Account')), kind: /SAVINGS/.test(a.account_type) ? 'savings' : 'current',
        currency: a.currency, balance: balance?.current ?? null, available: balance?.available ?? null, payments: latest.map(payment),
      };
    }));
    return { bank: short(found[0]?.provider?.display_name) || 'Test bank', test: true, link, accounts };
  } catch (e) {
    // The old link may already be used up, so the app needs the new one even when the reading fails.
    const p = e instanceof Problem ? e : down();
    if (p.code !== 'bank_expired') p.more = { link };
    throw p;
  }
}

/** Checks a request, then gives back the work to do once the allowance is taken. */
export async function banks(name, body, env, who) {
  if (!isOn(env)) throw new Problem(404, 'not_found', 'Connecting a bank isn’t switched on.');
  if (name === 'start') {
    return async () => {
      const state = await seal(env, 'sign-in', { who, until: Date.now() + SIGN_IN_WITHIN });
      const query = { response_type: 'code', client_id: env.TRUELAYER_CLIENT_ID, redirect_uri: env.BANK_REDIRECT, scope: 'accounts balance transactions offline_access', providers: 'uk-cs-mock', state };
      return { url: `${AUTH}/?${Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`, state };
    };
  }
  if (name === 'finish') {
    if (typeof body.code !== 'string' || !body.code || body.code.length > 4096) throw bad('"code" is missing.');
    if ((await openState(env, body.state))?.who !== who) throw new Problem(400, 'bad_request', 'That sign-in has expired. Start again.');
    return async () => {
      const { refresh_token: refresh } = await token(env, { grant_type: 'authorization_code', code: body.code, redirect_uri: env.BANK_REDIRECT });
      if (!refresh) throw down();
      return { link: await makeLink(env, who, refresh) };
    };
  }
  if (typeof body.link !== 'string') throw bad('"link" is missing.');
  if (name === 'accounts') return () => readBank(env, who, body);
  if (name === 'forget') {
    return async () => {
      try {
        const { access } = await connect(env, who, body.link);
        await ask(`${AUTH}/api/delete`, { method: 'DELETE', headers: { authorization: `Bearer ${access}` } });
        return { revoked: true };
      } catch { return { revoked: false }; } // the app forgets its copy either way
    };
  }
  throw new Problem(404, 'not_found', 'There is nothing here.');
}

/**
 * Where TrueLayer sends the browser after signing in. It has no pass, so it does as little as possible: it reads no secret out, calls nobody,
 * and only ever opens the app's own fixed address, and only for a sign-in this Worker started in the last ten minutes.
 * The code it carries is useless without the pass of the tester who started.
 */
export async function bankBack(url, env) {
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  const headers = { 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'" };
  if (!isOn(env) || !await openState(env, state) || (!code && !error) || code?.length > 4096) {
    return new Response('This sign-in has expired. Go back to Cancara and try again.', { status: 400, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
  }
  const back = new URLSearchParams({ state, ...(error ? { error: /^\w{1,60}$/.test(error) ? error : 'failed' } : { code }) });
  return new Response(null, { status: 302, headers: { ...headers, location: `${APP}?${back}` } });
}
