/**
 * The shape of a screen plan, and the check that a model's answer has it. The model is asked for this shape, but never trusted to keep to it:
 * a plan is rebuilt here from the approved parts, so nothing outside them reaches the app.
 */
const S = { type: 'string' };
const N = { type: 'number' };
const all = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const of = (...x) => ({ type: 'string', enum: x });
const many = (items) => ({ type: 'array', items });

export const SHAPE = all({
  values: many(all({
    id: S, kind: of('find', 'work', 'assume'), label: S, unit: of('pounds', 'percent', 'count', 'months', 'days', 'minutes'),
    source: of('', 'payments', 'regular', 'balances', 'goals', 'jobs', 'offers'), field: of('amount', 'old_price', 'target', 'each_month', 'minutes_away'),
    measure: of('sum', 'average', 'largest', 'smallest', 'count', 'monthly_average'), category: S, name: S, direction: of('any', 'in', 'out'), period: S,
    by: of('none', 'month', 'week', 'weekday', 'category', 'name', 'each'), formula: S, guess: N, low: N, high: N,
  })),
  headline: all({ test: S, yes: S, no: S }),
  widgets: many(all({
    kind: of('figure', 'compare', 'breakdown', 'trend', 'list', 'slider', 'progress', 'job', 'note', 'nearby'), title: S, text: S, values: many(S), agent: of('', 'Bills', 'Cash', 'Goals', 'Perks'),
  })),
  missing: S,
});

const MOST = { values: 24, widgets: 4, text: 400 };
const FORMULA = /^[\w\s+\-*/().,{}]*$/;
const CALLS = new Set(['min', 'max', 'take_home']);
// Words on the screen are plain text: no links, addresses or code. A payee's name, such as Booking.com, is fine.
const NOT_PLAIN = /https?:|www\.|\w@\w|[<>`]|\]\(/i;

const bad = (why) => { throw new Error(`plan: ${why}`); }; // never the words, which may be about the question

/** Copies only what the shape names. */
function copy(shape, v) {
  if (shape.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) bad('object');
    return Object.fromEntries(Object.entries(shape.properties).map(([k, s]) => [k, Object.hasOwn(v, k) ? copy(s, v[k]) : bad('missing part')]));
  }
  if (shape.type === 'array') return Array.isArray(v) && v.length <= MOST.values ? v.map((x) => copy(shape.items, x)) : bad('list');
  if (shape.type === 'number') return Number.isFinite(v) ? v : bad('number');
  if (typeof v !== 'string' || v.length > MOST.text) bad('text');
  return !shape.enum || shape.enum.includes(v) ? v : bad('not approved');
}

export function checkPlan(answer) {
  const plan = copy(SHAPE, answer);
  const { values, headline, widgets, missing } = plan;
  if (widgets.length > MOST.widgets) bad('too many widgets');
  if (!widgets.length && !missing.trim()) bad('empty');
  if (!values.every((v) => /^\w{1,40}$/.test(v.id)) || new Set(values.map((v) => v.id)).size !== values.length) bad('ids');
  for (const f of [headline.test, ...values.map((v) => v.formula)]) {
    if (!FORMULA.test(f) || [...f.matchAll(/([A-Za-z_]\w*)\s*\(/g)].some(([, name]) => !CALLS.has(name))) bad('formula');
  }
  for (const w of widgets) if (w.kind !== 'job') w.agent = ''; else if (!w.agent) bad('agent');
  if ([headline.yes, headline.no, missing, ...values.map((v) => v.label), ...widgets.flatMap((w) => [w.title, w.text])].some((t) => NOT_PLAIN.test(t))) bad('not plain text');
  return plan;
}
