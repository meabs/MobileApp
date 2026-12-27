import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createTestHarness } from 'wrangler';

const root = fileURLToPath(new URL('..', import.meta.url));
const passFor = (name, code) => `${name}.${createHmac('sha256', 'test-pass-key').update(`pass|${name}|${code}`).digest('base64url')}`;
export const PASS = passFor('garry', '482913');
export const OTHER_PASS = passFor('sam', '007341');
export const CLIENT = 'cancara-poc-1';
export const HEADERS = { 'x-cancara-client': CLIENT, authorization: `Bearer ${PASS}` };

// The Worker's outside calls come through this process's fetch. Only calls to the Worker itself are let through.
const realFetch = globalThis.fetch;
let active = null;
const readSent = (text) => (text.startsWith('{') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text)));
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (new URL(request.url).hostname === '127.0.0.1') return realFetch(input, init);
  const call = { url: request.url, headers: Object.fromEntries(request.headers), method: request.method, body: request.method === 'POST' ? readSent(await request.text()) : null };
  active.calls.push(call);
  return active.outside(call, active.calls.length);
};

/** Runs the built Worker in Cloudflare's own runtime. Its outside calls go to `outside`, never to the internet. */
export async function start({ outside = () => new Response('unexpected call', { status: 599 }), env = {} } = {}) {
  const server = createTestHarness({
    root,
    workers: [{
      configPath: './wrangler.jsonc',
      prebuiltWorkerDir: './dist',
      vars: { TEXT_MODELS: 'test-text, test-spare', LIVE_MODEL: 'test-live' },
      // Set here so that nothing from a developer's own .dev.vars is used.
      secrets: {
        ALLOWED_ORIGINS: 'capacitor://localhost,https://localhost', GEMINI_API_KEY: 'test-key', FCA_LOOKUPS: 'off', FCA_REGISTER_EMAIL: '', FCA_REGISTER_KEY: '', TRUELAYER_CLIENT_ID: '', TRUELAYER_CLIENT_SECRET: '', BANK_SEAL: '', SHOP_SEARCH_KEY: '', OPENROUTER_API_KEY: '', NIGHT_TEAM: 'off', NIGHT_GAP_MS: '0',
        PASS_KEY: 'test-pass-key', TESTER_GARRY: '482913', TESTER_SAM: '007341', ...env,
      },
    }],
  });
  const url = String((await server.listen()).url).replace(/\/$/, '').replace('localhost', '127.0.0.1');
  const worker = { url, outside, calls: [], stop: () => server.close(), nightfall: () => { active = worker; return server.getWorker().scheduled({ cron: '0 3 * * *' }); } };
  worker.send = (path, { body, headers = HEADERS, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    active = worker;
    return realFetch(url + path, { method, redirect: 'manual', headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  };
  active = worker;
  return worker;
}

const part = (parts, finishReason) => ({ candidates: [{ content: { role: 'model', parts }, ...(finishReason && { finishReason }) }] });

/** Gemini's answer as server-sent events, cut into awkward pieces the way a phone connection would. */
export function streamed(parts, finish = 'STOP', piece = 23) {
  const events = [...parts.map((p) => part([p])), part([], finish)];
  const bytes = new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(''));
  return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += piece) c.enqueue(bytes.slice(i, i + piece)); c.close(); } }), { headers: { 'content-type': 'text/event-stream', 'x-account': 'private' } });
}
