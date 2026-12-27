import { first, list, mostOf } from './openrouter.js';
import { Problem } from './problem.js';

/**
 * Asks the cheap models one thing, inside a time limit and a day's spending stop.
 * `purse` holds the day's spending: the most this could cost is set aside first, so many at once can't pass the stop.
 */
export function within(ask, { models, stop, purse, all, each, tooLate, sorry }, env) {
  const names = list(models);
  if (!env.OPENROUTER_API_KEY || !names.length) throw new Problem(503, 'unavailable', 'This isn’t set up yet.');
  return async () => {
    const held = await purse.hold(mostOf(ask, env) * names.length, Number(stop));
    if (!held.ok) throw new Problem(429, 'daily_limit', 'Today’s allowance is used up. It starts again at midnight UTC.', { 'retry-after': String(held.retryAfter) });
    const until = Date.now() + all;
    let spent = 0;
    const inTime = () => { const left = until - Date.now(); return left > tooLate && { ...ask, within: Math.min(left, each) }; }; // leaves time for the spare model
    try {
      return await first(names, inTime, env, fetch, (cost) => { spent += cost; }, ask.check);
    } catch {
      throw new Problem(503, 'unavailable', sorry);
    } finally {
      await purse.settle(held, spent);
    }
  };
}
