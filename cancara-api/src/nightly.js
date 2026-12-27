import { DurableObject } from 'cloudflare:workers';
import { nameFinds, PAGES, readPage, scoutPage, teamOn } from './finds.js';

const DAY = 86_400_000;
const KEEP = 7 * DAY; // how long a page's finds may be shown after it was last read
const TRIES = 2;
const RULES = '2'; // change this when the instructions or the checks change, so that every page is read afresh
const noRedirects = (url, init) => fetch(url, { ...init, redirect: 'manual' });
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');

const modelsOf = (env) => `${RULES}:` + (teamOn(env) ? `${env.SCOUT_MODELS}|${env.CHECK_MODELS}` : env.NIGHT_MODELS);

/** One run a night for everyone. It does one page at a time, so that each stays small enough for the free plan's processor time. */
export class Nightly extends DurableObject {
  /** Starts a run, unless today's has already started. Other models or rules get their own run, up to NIGHT_RUNS in a day. */
  async begin(now = Date.now()) {
    const day = Math.floor(now / DAY);
    const models = modelsOf(this.env);
    const last = await this.ctx.storage.get('run');
    const today = last?.day === day;
    if (today && (last.models === models || (last.runs ?? 1) >= Number(this.env.NIGHT_RUNS))) return false;
    await this.ctx.storage.put('run', { day, models, started: now, left: Object.keys(PAGES), tries: 0, asked: 0, spent: 0, runs: today ? (last.runs ?? 1) + 1 : 1, missed: [] });
    await this.ctx.storage.setAlarm(now);
    return true;
  }

  async alarm() {
    const run = await this.ctx.storage.get('run');
    if (!run?.left.length) return;
    const [slug] = run.left;
    // Counted first, so that a page which breaks this can't hold up the rest for ever.
    run.tries += 1;
    await this.ctx.storage.put('run', run);
    let done = run.tries > TRIES;
    if (!done) try { await this.read(slug, run); done = true; } catch (e) { console.error('Night check failed', slug, String(e?.message).slice(0, 60)); }
    if (done || run.tries >= TRIES) {
      if (run.tries > TRIES || !done) run.missed.push(slug);
      run.left.shift();
      run.tries = 0;
    }
    if (!run.left.length) run.finished = Date.now();
    await this.ctx.storage.put('run', run);
    if (run.left.length) await this.ctx.storage.setAlarm(Date.now() + (teamOn(this.env) ? 0 : Number(this.env.NIGHT_GAP_MS)));
  }

  async read(slug, run) {
    const page = await readPage(slug, noRedirects);
    const mark = await hash([run.models, page.text].join('\n'));
    const before = await this.ctx.storage.get(`page:${slug}`);
    const read = Date.now();
    // Most nights a page hasn't changed, so no model is asked and nothing is spent.
    if (before?.mark === mark) return this.ctx.storage.put(`page:${slug}`, { ...before, read });
    const budget = Number(this.env.NIGHT_BUDGET);
    if (!Number.isFinite(budget) || run.spent >= budget) throw new Error('budget reached');
    const { finds, dropped } = await scoutPage(page, this.env, { fetch: noRedirects, spend: (cost) => { run.asked += 1; run.spent += cost; } });
    return this.ctx.storage.put(`page:${slug}`, { mark, read, dropped, ...nameFinds(slug, finds, before?.known) });
  }

  /** What there is to show. It starts a run if last night's never happened. */
  async finds(details, now = Date.now()) {
    const run = await this.ctx.storage.get('run');
    if (!run || now - run.started > DAY + 3_600_000 || run.models !== modelsOf(this.env)) await this.begin(now);
    const latest = (await this.ctx.storage.get('run')) ?? run;
    const pages = await this.ctx.storage.list({ prefix: 'page:' });
    const fresh = [...pages].filter(([key, p]) => Object.hasOwn(PAGES, key.slice(5)) && now - p.read < KEEP);
    return {
      state: latest.left.length ? 'working' : 'ready',
      checked: latest.finished ? new Date(latest.finished).toISOString() : null,
      pages: { read: Object.keys(PAGES).length - latest.left.length - latest.missed.length, missed: latest.missed.length, of: Object.keys(PAGES).length },
      finds: fresh.flatMap(([, p]) => p.finds.map((f) => ({ ...f, read: new Date(p.read).toISOString() }))),
      dropped: fresh.flatMap(([, p]) => p.dropped).reduce((all, { why }) => ({ ...all, [why]: (all[why] ?? 0) + 1 }), {}),
      ...(details && { models: latest.models, refused: fresh.flatMap(([key, p]) => p.dropped.map((d) => ({ page: key.slice(5), ...d }))) }),
      cost: { dollars: Math.round(latest.spent * 1e5) / 1e5, answers: latest.asked },
    };
  }
}
