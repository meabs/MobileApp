import { Problem } from './problem.js';

/** Access codes ignore case, spaces and dashes, so they are easy to type on a phone. */
export const tidyCode = (code) => String(code).toUpperCase().replace(/[^0-9A-Z]/g, '');

export async function hashCode(code) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tidyCode(code)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Who is calling. The client ID is public and only turns away strays; the tester's own code is the real check.
 * TESTERS is a secret that maps the hash of each code to a name, so the codes themselves are stored nowhere.
 */
export async function whoIs(request, env) {
  const refused = new Problem(401, 'not_allowed', 'That access code isn’t valid.');
  const code = /^Bearer (.{8,64})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!env.CLIENT_ID || request.headers.get('x-cancara-client') !== env.CLIENT_ID || !code) throw refused;
  const testers = JSON.parse(env.TESTERS || '{}');
  const hash = await hashCode(code);
  if (!Object.hasOwn(testers, hash)) throw refused;
  return testers[hash];
}
