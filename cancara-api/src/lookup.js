import { createGuidance } from '../../fca-mcp/src/guidance.js';
import { ruleLink } from '../../fca-mcp/src/handbook.js';
import { SourceError } from '../../fca-mcp/src/http.js';
import { createRegister } from '../../fca-mcp/src/register.js';
import { Problem } from './problem.js';
import { lookupsFor } from './tools.js';

const LIMITS = 'This does not show that a payment is safe, or that the person in contact really works for the firm. Most shops, trades and people are not on the Register at all.';

// Workers cannot refuse a redirect outright, so it is not followed, and its 3xx status then counts as a failure.
const noRedirects = (url, init) => fetch(url, { ...init, redirect: 'manual' });

/** Checks the request now, and returns the function that does the looking up. */
export function lookup(name, input, env) {
  const spec = lookupsFor(env).find((l) => l.name === name);
  if (!spec) throw new Problem(404, 'not_found', 'There is no such lookup.');
  const { properties, required } = spec.parametersJsonSchema;
  const args = {};
  for (const key of Object.keys(properties)) {
    const value = input?.[key];
    if (value === undefined && !required.includes(key)) continue;
    if (typeof value !== 'string' || !value.trim() || value.length > 300) throw new Problem(400, 'bad_request', `"${key}" must be text of up to 300 characters.`);
    args[key] = value.trim();
  }
  const register = () => createRegister({ email: env.FCA_REGISTER_EMAIL, key: env.FCA_REGISTER_KEY, fetch: noRedirects });
  return async () => {
    try {
      if (name === 'find_firm') return { ...(await register().search(args.name)), limits: LIMITS };
      if (name === 'check_firm') return { ...(await register().check(args)), source_url: 'https://register.fca.org.uk/', limits: LIMITS };
      if (name === 'find_rule') return ruleLink(args.reference);
      return await createGuidance({ fetch: noRedirects }).get(args);
    } catch (e) {
      if (e instanceof SourceError) throw new Problem(502, 'unavailable', e.message);
      throw e;
    }
  };
}
