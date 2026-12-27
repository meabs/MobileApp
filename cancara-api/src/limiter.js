import { DurableObject } from 'cloudflare:workers';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Counts requests in one place, so the limits hold whichever Cloudflare location a phone reaches. */
export class Limiter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID');
  }

  count(key) {
    return this.sql.exec('SELECT n FROM hits WHERE k = ?', key).toArray()[0]?.n ?? 0;
  }

  /** Takes one request from the tester's allowance, or says why not. A refused request costs nothing. */
  take(who, { perMinute, perDay, allPerDay, allPerMonth }, now = Date.now()) {
    if (![perMinute, perDay, allPerDay, allPerMonth ?? 0].every(Number.isFinite)) throw new Error('A limit is not set');
    const minute = Math.floor(now / MINUTE);
    const day = Math.floor(now / DAY);
    const windows = [
      { key: `m${minute}:${who}`, limit: perMinute, until: (minute + 1) * MINUTE, code: 'slow_down' },
      { key: `d${day}:${who}`, limit: perDay, until: (day + 1) * DAY, code: 'daily_limit' },
      { key: `d${day}*`, limit: allPerDay, until: (day + 1) * DAY, code: 'daily_limit' },
    ];
    if (allPerMonth !== undefined) {
      const date = new Date(now);
      windows.push({ key: `month${date.toISOString().slice(0, 7)}*`, limit: allPerMonth, until: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1), code: 'monthly_limit' });
    }
    return this.spend(windows, now);
  }

  /** Counts a try at a code as wrong. codeWasRight takes it back. */
  tryCode(from, { perHour, allPerDay }, now = Date.now()) {
    if (![perHour, allPerDay].every(Number.isFinite)) throw new Error('A limit is not set');
    return this.spend([
      { key: `wrong:${from}`, limit: perHour, until: now + HOUR, code: 'slow_down' },
      { key: 'wrong*', limit: allPerDay, until: now + DAY, code: 'slow_down' },
    ], now);
  }

  codeWasRight(from) {
    this.sql.exec('UPDATE hits SET n = n - 1 WHERE n > 0 AND k IN (?, ?)', `wrong:${from}`, 'wrong*');
  }

  /** Takes one from every window, or from none. A window runs from its first use, or to the end of the clock minute or day in its key. */
  spend(windows, now) {
    this.sql.exec('DELETE FROM hits WHERE until <= ?', now);
    const full = windows.filter((w) => this.count(w.key) >= w.limit).at(-1);
    if (full) return { ok: false, code: full.code, retryAfter: Math.ceil(((this.sql.exec('SELECT until FROM hits WHERE k = ?', full.key).toArray()[0]?.until ?? full.until) - now) / 1000) };
    for (const w of windows) this.sql.exec('INSERT INTO hits VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = n + 1', w.key, w.until);
    return { ok: true };
  }

  /** Sets aside the most something could cost, in dollars, or refuses if the day's stop could be passed. Counted in millionths. */
  hold(most, perDay, now = Date.now()) {
    if (![most, perDay].every(Number.isFinite)) throw new Error('A limit is not set');
    const day = Math.floor(now / DAY);
    const key = `spent${day}*`;
    const held = Math.ceil(most * 1e6);
    this.sql.exec('DELETE FROM hits WHERE until <= ?', now);
    if (this.count(key) + held > perDay * 1e6) return { ok: false, retryAfter: Math.ceil(((day + 1) * DAY - now) / 1000) };
    this.sql.exec('INSERT INTO hits VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET n = n + excluded.n', key, held, (day + 1) * DAY);
    return { ok: true, key, held };
  }

  /** Swaps what was set aside for what it really cost. */
  settle({ key, held }, cost) {
    this.sql.exec('UPDATE hits SET n = MAX(0, n - ? + ?) WHERE k = ?', held, Math.ceil(cost * 1e6), key);
  }

  /** The day's spending so far, in dollars, with what is set aside for answers still being made. */
  spent(now = Date.now()) {
    return this.count(`spent${Math.floor(now / DAY)}*`) / 1e6;
  }

  left(who, { perDay, allPerDay }, now = Date.now()) {
    const day = Math.floor(now / DAY);
    return Math.max(0, Math.min(perDay - this.count(`d${day}:${who}`), allPerDay - this.count(`d${day}*`)));
  }
}
