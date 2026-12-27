/**
 * Asking a model through OpenRouter. The Gemini key is never used here: it is kept for voice, pictures and the written chat.
 * An ask is { system, user, shape, name, effort }, and may set `maxTokens` and `within` (milliseconds).
 */
const ANSWER_WITHIN = 45_000;
const MAX_TOKENS = 1_500;
const say = (o) => JSON.stringify(o);
const readJson = (text) => { try { return JSON.parse(String(text).replace(/^\s*```(?:json)?|```\s*$/g, '')); } catch { throw new Error('not JSON'); } };

async function post(url, headers, body, within, fetch) {
  const r = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(within), headers: { 'content-type': 'application/json', ...headers }, body: say(body) });
  if (!r.ok) throw new Error(`status ${r.status}`); // never the body, which can hold account details
  return r.json();
}

/** The most one answer can cost, in dollars. No text has more than one token for every two characters or so. */
export const mostOf = (ask, env) => (ask.system.length + ask.user.length + say(ask.shape).length) / 2e6 * Number(env.TEAM_MAX_IN) + (ask.maxTokens ?? MAX_TOKENS) / 1e6 * Number(env.TEAM_MAX_OUT);

/**
 * https://openrouter.ai/docs/guides/routing/provider-selection
 * Only companies that neither train on what is sent nor keep it, and never above the price set here (dollars for a million tokens).
 */
async function askOpenRouter(ask, model, env, fetch) {
  let r;
  try {
    r = await post('https://openrouter.ai/api/v1/chat/completions', { authorization: `Bearer ${env.OPENROUTER_API_KEY}` }, {
      model, max_tokens: ask.maxTokens ?? MAX_TOKENS, reasoning: { effort: ask.effort },
      messages: [{ role: 'system', content: ask.system }, { role: 'user', content: ask.user }],
      response_format: { type: 'json_schema', json_schema: { name: ask.name, strict: true, schema: ask.shape } },
      provider: { data_collection: 'deny', zdr: true, require_parameters: true, max_price: { prompt: Number(env.TEAM_MAX_IN), completion: Number(env.TEAM_MAX_OUT) } },
    }, ask.within ?? ANSWER_WITHIN, fetch);
  } catch (e) {
    // A refusal is free, but an answer that was cut off may still be charged for.
    throw Object.assign(new Error(String(e?.message)), { cost: /^status /.test(e?.message) ? 0 : mostOf(ask, env) });
  }
  // A missing cost is counted as the most it could have been, so that the budget still holds.
  const cost = Number.isFinite(r.usage?.cost) ? r.usage.cost : mostOf(ask, env);
  try { return { answer: readJson(r.choices?.[0]?.message?.content), cost }; } catch (e) { throw Object.assign(e, { cost }); }
}

export const list = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** The first model on the list whose answer passes `check`, which returns the answer to use or throws. */
export async function first(models, ask, env, fetch, spend, check = (answer) => answer) {
  let failure = new Error('no model');
  for (const model of models) {
    const now = typeof ask === 'function' ? ask() : ask;
    if (!now) break; // out of time
    try {
      const { answer, cost } = await askOpenRouter(now, model, env, fetch);
      spend(cost);
      return check(answer);
    } catch (e) { spend(e.cost ?? 0); failure = e; }
  }
  throw failure;
}
