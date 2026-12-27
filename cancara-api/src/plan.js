/**
 * The shape of a screen plan, and the check that a model's answer has it. The model is asked for this shape, but never trusted to keep to it:
 * a plan is rebuilt here from the approved parts, so nothing outside them reaches the app.
 */
export const S = { type: 'string' };
export const N = { type: 'number' };
export const all = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
export const of = (...x) => ({ type: 'string', enum: x });
export const many = (items) => ({ type: 'array', items });

/** The first version is what the first build of the agent-first app reads. The second adds everyday banking, and the app has to ask for it.
 * `market` adds the agents that can be hired to look things up, for an app that lists them.
 * `haggles` adds haggling over a price, for an app that says it can. */
const MARKET = ['Switcher', 'Claims', 'Shopper', 'Guard'];
const shape = (two, market, haggles) => all({
  values: many(all({
    id: S, kind: of('find', 'work', 'assume'), label: S, unit: of('pounds', 'percent', 'count', 'months', 'days', ...(two ? [] : ['minutes'])),
    source: of('', 'payments', 'regular', 'balances', 'goals', 'jobs', ...(two ? ['rewards', 'planned', 'cards'] : ['offers'])), field: of('amount', 'old_price', 'rise', 'target', 'each_month', ...(two ? [] : ['minutes_away'])),
    measure: of('sum', 'average', 'largest', 'smallest', 'count', 'monthly_average'), category: S, name: S, ...(two && { about: N }), direction: of('any', 'in', 'out'), period: S,
    by: of('none', 'month', 'week', 'weekday', 'category', 'name', 'each'), formula: S, guess: N, low: N, high: N,
  })),
  headline: all({ test: S, yes: S, no: S }),
  widgets: many(all({
    kind: of('figure', 'compare', 'breakdown', 'trend', 'list', 'slider', 'progress', 'job', 'note', 'nearby', ...(two ? ['details'] : [])), title: S, text: S, values: many(S), agent: of('', 'Bills', 'Cash', 'Goals', 'Perks', ...(market ? MARKET : [])),
    ...(two && { what: S, where: S }), // the kind of place and the town, for the phone to look up
  })),
  // Who does what. The app checks each one against that agent's limits, and asks the person when it must.
  // The second version can propose a payment or a change to a card. The app never does one without a tap.
  steps: many(all({
    agent: S, say: S, tool: of('look', 'cancel', 'switch', 'save', 'goal', 'hire', ...(two ? ['pay', 'move', 'request', 'change', 'set', 'replace'] : []), ...(market ? ['work'] : []), ...(haggles ? ['haggle'] : [])), name: S, formula: S, values: many(S),
    ...(two && { from: S, when: S, every: of('once', 'week', 'month'), setting: of('', 'frozen', 'online', 'abroad', 'contactless', 'cash_limit'), on: of('yes', 'no'), note: S }),
    ...(market && { amount: N }), // the price a shop asked
  })),
  missing: S,
});
export const SHAPES = { 1: shape(false), 2: shape(true), market: shape(true, true), haggle: shape(true, true, true) };
/** Does this app know the agents that can be hired? `names` is what it sent. */
export const hasMarket = (names) => MARKET.every((a) => new RegExp(`^agents:.*\\b${a}\\b`, 'm').test(names));
/** Which shape this app gets. Haggling is only for one that knows the hired agents too, and says it can. */
export const shapeFor = (version, names) => (version !== 2 || !hasMarket(names) ? version : /^can:.*\bhaggle\b/m.test(names) ? 'haggle' : 'market');

const MOST = { values: 24, widgets: 4, steps: 6, text: 400, place: 40, product: 120 };
const FORMULA = /^[\w\s+\-*/().,{}]*$/;
const CALLS = new Set(['min', 'max', 'take_home']);
// Words on the screen are plain text: no links, addresses or code. A payee's name, such as Booking.com, is fine.
export const NOT_PLAIN = /https?:|www\.|\w@\w|[<>`]|\]\(/i;

const bad = (why) => { throw new Error(`plan: ${why}`); }; // never the words, which may be about the question

/** Copies only what the shape names. */
export function copy(shape, v) {
  if (shape.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) bad('object');
    return Object.fromEntries(Object.entries(shape.properties).map(([k, s]) => [k, Object.hasOwn(v, k) ? copy(s, v[k]) : bad('missing part')]));
  }
  if (shape.type === 'array') return Array.isArray(v) && v.length <= MOST.values ? v.map((x) => copy(shape.items, x)) : bad('list');
  if (shape.type === 'number') return Number.isFinite(v) ? v : bad('number');
  if (typeof v !== 'string' || v.length > MOST.text) bad('text');
  return !shape.enum || shape.enum.includes(v) ? v : bad('not approved');
}

const bare = (id) => id.replace(/^\{(.*)\}$/, '$1');

export function checkPlan(answer, kind = 1) {
  const market = kind === 'market' || kind === 'haggle';
  const version = market ? 2 : kind;
  const plan = copy(SHAPES[kind], answer);
  const { values, headline, widgets, steps, missing } = plan;
  // Models sometimes write an id as they would in text, {like_this}.
  for (const x of [...widgets, ...steps]) x.values = x.values.map(bare);
  for (const w of widgets) {
    if (w.kind === 'nearby') w.text = ''; // the phone finds the places, so a model can't say what is near
    if (version === 2 && w.kind !== 'nearby') w.what = w.where = '';
    if (version === 2 && ((w.kind === 'nearby' && !w.what.trim()) || w.what.length > MOST.place || w.where.length > MOST.place)) bad('place');
  }
  if (widgets.length > MOST.widgets) bad('too many widgets');
  if (steps.length > MOST.steps) bad('too many steps');
  if (!widgets.length && !missing.trim() && !(version === 2 && steps.length)) bad('empty'); // the app draws the screen for a banking step
  if (![...values.map((v) => v.id), ...steps.flatMap((s) => s.values)].every((id) => /^\w{1,40}$/.test(id)) || new Set(values.map((v) => v.id)).size !== values.length) bad('ids');
  for (const f of [headline.test, ...[...values, ...steps].map((v) => v.formula)]) {
    if (!FORMULA.test(f) || [...f.matchAll(/([A-Za-z_]\w*)\s*\(/g)].some(([, name]) => !CALLS.has(name))) bad('formula');
  }
  for (const w of widgets) if (w.kind !== 'job') w.agent = ''; else if (!w.agent) bad('agent');
  // Agents can be hired and sacked, so the app checks that this one exists.
  if (!steps.every((s) => s.agent.trim() && s.say.trim())) bad('step');
  if (steps.some((s) => s.when && !/^\d{4}-\d\d-\d\d$/.test(s.when))) bad('day');
  if (market) for (const s of steps) {
    if (s.tool === 'haggle') {
      if (!['Bills', 'Shopper'].includes(s.agent) || s.name.length > MOST.product || s.amount < 0 || !/^(\d+(\.\d+)?)?$/.test(s.formula)) bad('haggle');
      continue;
    }
    if (s.tool !== 'work') { s.amount = 0; continue; }
    if (!['Switcher', 'Claims', 'Shopper'].includes(s.agent) || s.name.length > MOST.product || s.amount < 0) bad('work');
    if (s.agent === 'Claims') s.name = '';
    if (s.agent !== 'Shopper') s.amount = 0;
  }
  if ([headline.yes, headline.no, missing, ...values.map((v) => v.label), ...widgets.flatMap((w) => [w.title, w.text, w.what ?? '', w.where ?? '']), ...steps.flatMap((s) => [s.agent, s.say, s.name, s.from ?? '', s.note ?? ''])].some((t) => NOT_PLAIN.test(t))) bad('not plain text');
  return plan;
}
