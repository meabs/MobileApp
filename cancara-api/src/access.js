import { Problem } from './problem.js';

/**
 * Who may use the API. Each tester has a secret named TESTER_<NAME> that holds their 6-digit code.
 * The code is typed once and swapped for a long pass, which the app keeps and sends from then on.
 * A pass is a signature over the tester's name and code, so nothing is stored, and changing or removing the code ends it.
 */
const text = (s) => new TextEncoder().encode(s);
const NAME = /^[a-z0-9_]{1,30}$/;
const codeOf = (name, env) => { const code = env[`TESTER_${name.toUpperCase()}`]; return /^\d{6}$/.test(code ?? '') ? code : null; };
const key = (env) => {
  if (!env.PASS_KEY) throw new Problem(503, 'unavailable', 'Signing in isn’t set up yet.');
  return crypto.subtle.importKey('raw', text(env.PASS_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
};
const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const sign = async (env, message) => base64url(new Uint8Array(await crypto.subtle.sign('HMAC', await key(env), text(message))));
const about = (name, code) => text(`pass|${name}|${code}`);

export function checkClient(request, env) {
  if (!env.CLIENT_ID || request.headers.get('x-cancara-client') !== env.CLIENT_ID) throw new Problem(401, 'not_allowed', 'This API is only for the Cancara app.');
}

/** One connection. A home or phone network owns a whole /64 of IPv6 addresses, so those count as one. */
export function connection(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const all = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end];
  return all.slice(0, 4).map((h) => parseInt(h, 16).toString(16)).join(':');
}

/** Swaps a code for a pass. Every try is counted as wrong before it is checked, so many at once can't slip past the lock. */
export async function pair(body, request, env, limiter) {
  const code = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(code)) throw new Problem(400, 'bad_request', 'The code is 6 digits.');
  const from = await sign(env, `from|${connection(request.headers.get('cf-connecting-ip') ?? 'unknown')}`); // so no address is stored
  const limits = { perHour: Number(env.WRONG_PER_HOUR), allPerDay: Number(env.ALL_WRONG_PER_DAY) };
  const allowed = await limiter.tryCode(from, limits);
  if (!allowed.ok) throw new Problem(429, 'slow_down', 'Too many wrong codes. Try again later.', { 'retry-after': String(allowed.retryAfter) });
  const names = Object.keys(env).filter((k) => k.startsWith('TESTER_')).map((k) => k.slice(7).toLowerCase()).filter((n) => NAME.test(n));
  const name = names.find((n) => codeOf(n, env) === code);
  if (!name) throw new Problem(401, 'not_allowed', 'That code isn’t right.');
  await limiter.codeWasRight(from);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await key(env), about(name, code)));
  return { tester: name, pass: `${name}.${base64url(signature)}` };
}

export async function whoIs(request, env) {
  const refused = new Problem(401, 'not_allowed', 'Enter your code again.');
  const bearer = /^Bearer (.{8,100})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!bearer) throw refused;
  if (!bearer.includes('.')) return oldCode(bearer, env, refused);
  const [, name, signature] = /^([a-z0-9_]{1,30})\.([\w-]{43})$/.exec(bearer) ?? [];
  const code = name && codeOf(name, env);
  if (!code) throw refused;
  const bytes = Uint8Array.from(atob(signature.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  if (!await crypto.subtle.verify('HMAC', await key(env), bytes, about(name, code))) throw refused;
  return name;
}

/** The first, 16-character codes. Delete the TESTERS secret, and then this, once the app has moved to passes. */
export async function hashCode(code) {
  const digest = await crypto.subtle.digest('SHA-256', text(String(code).toUpperCase().replace(/[^0-9A-Z]/g, '')));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function oldCode(code, env, refused) {
  const testers = JSON.parse(env.TESTERS || '{}');
  const hash = await hashCode(code);
  if (!Object.hasOwn(testers, hash)) throw refused;
  return testers[hash];
}
