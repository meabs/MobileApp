/* How the app talks to its API. Works in a web view and in a browser.
     const api = createCancara({url, clientId, getPass: () => passFromTheKeychain});
     const {pass, tester} = await api.pair('123456')                  // once: swaps the 6-digit code for a pass to keep in the Keychain
     await api.me()                                                   // {tester, left, liveLeft}: is the pass still good?
     await api.job('fall', {life, facts, options}, {signal, onText})  // {text}
     await api.chat(messages, {tools, signal, onText})                // {text}; tools as today, each {name, execute}
     await api.chat([{role: 'user', content: 'What is this?', image}])   // image: a JPEG in base64, on the latest message only
     await api.lookup('money_guidance', {topic: 'isas'})
     const talk = await api.live({tools, context, onAudio, ...})      // a spoken conversation, see below
   Errors carry .code (see README). Aborting throws code "cancelled". */
const LOOKUPS = ['find_firm', 'check_firm', 'find_rule', 'money_guidance'];
const MAX_TURNS = 16;
const HOLD = 150;
const wait = ms => new Promise(r => setTimeout(r, ms));
const START_WITHIN = 15000;
const DECLINED = /SAFETY|PROHIBITED|BLOCK|SPII|RECITATION/;
const problem = (code, message, extra) => Object.assign(new Error(message), {code}, extra);
const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const fromBase64 = text => { const s = atob(text), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };

export function createCancara({url, clientId, getCode, getPass = getCode, fetch: send = (...a) => fetch(...a), WebSocket: Socket = globalThis.WebSocket}) {
  async function call(path, body, signal) {
    let r; const pass = path === '/v1/pair' ? null : await getPass();
    try {
      r = await send(url.replace(/\/$/, '') + path, {method: body ? 'POST' : 'GET', signal, body: body && JSON.stringify(body),
        headers: {'x-cancara-client': clientId, ...(pass && {authorization: `Bearer ${pass}`}), ...(body && {'content-type': 'application/json'})}});
    } catch (e) { throw signal?.aborted ? problem('cancelled', 'Stopped') : problem('unavailable', 'Cancara can’t reach its server.'); }
    if (r.ok) return r;
    const {error} = await r.json().catch(() => ({}));
    throw problem(error?.code || 'unavailable', error?.message || 'Cancara’s server had a problem.', {retryAfter: Number(r.headers.get('retry-after')) || undefined});
  }

  /* one streamed turn: calls ontext as words arrive and returns Gemini's parts exactly as sent, signatures included */
  async function turn(path, body, {signal, ontext}) {
    let shown = false; const once = () => stream(path, body, {signal, ontext: t => { shown = true; ontext(t); }});
    try { return await once(); } catch (e) { if (!e.partWay || shown) throw e; return once(); } // it broke before any words appeared, so ask once more
  }
  async function stream(path, body, {signal, ontext}) {
    const r = await call(path, body, signal), reader = r.body.getReader(), decode = new TextDecoder(), parts = [];
    let rest = '', finish = null;
    const take = e => {
      if (e.error) throw problem('unavailable', 'Gemini stopped part way.', {partWay: true});
      if (e.promptFeedback?.blockReason) throw problem('declined', 'Gemini would not answer that.');
      const c = e.candidates?.[0];
      for (const p of c?.content?.parts || []) { parts.push(p); if (p.text && !p.thought) ontext(p.text); }
      finish = c?.finishReason ?? finish;
    };
    try {
      for (;;) {
        const {done, value} = await reader.read();
        const lines = (rest + (done ? '\n' : decode.decode(value, {stream: true}))).split('\n'); rest = lines.pop();
        for (const l of lines) if (l.startsWith('data:')) take(JSON.parse(l.slice(5)));
        if (done) break;
      }
    } catch (e) { reader.cancel().catch(() => {}); throw signal?.aborted ? problem('cancelled', 'Stopped') : e.code ? e : problem('unavailable', 'The answer was cut off.', {partWay: true}); }
    if (DECLINED.test(finish)) throw problem('declined', 'Gemini would not answer that.');
    if (finish !== 'STOP') throw problem('unavailable', 'The answer was cut off.');
    return parts;
  }

  const lookup = async (name, input, signal) => (await (await call(`/v1/lookup/${name}`, input, signal)).json()).result;

  /* runs one tool: the app's own, or a lookup through the API. A failure is told to Gemini, never hidden. */
  const runner = (tools, signal) => async ({id, name, args = {}}) => {
    let response;
    try {
      const own = tools.find(t => t.name === name);
      if (own) response = {result: String(await own.execute(args))};
      else if (LOOKUPS.includes(name)) response = {result: await lookup(name, args, signal)};
      else throw new Error('The app has no such tool.');
    } catch (e) { if (signal?.aborted || e.code === 'cancelled') throw problem('cancelled', 'Stopped'); response = {error: String(e.message)}; }
    return {...(id && {id}), name, response};
  };

  async function chat(messages, {tools = [], signal, onText} = {}) {
    const contents = messages.map(({role, content, image}, i) => ({role: role === 'user' ? 'user' : 'model',
      parts: [...(image && i === messages.length - 1 ? [{inlineData: {mimeType: 'image/jpeg', data: image}}] : []), {text: content}]})), run = runner(tools, signal); let text = '';
    for (let i = 0; i < MAX_TURNS; i++) {
      const parts = await turn('/v1/chat', {contents}, {signal, ontext: t => { text += t; onText?.({text}); }}), calls = parts.filter(p => p.functionCall);
      if (!calls.length) return {text};
      const done = []; // one after another: the app's tools share one screen
      for (const c of calls) done.push({functionResponse: await run(c.functionCall)});
      contents.push({role: 'model', parts}, {role: 'user', parts: done});
    }
    return {text};
  }

  /* A spoken conversation. The API gives a short-lived pass and the phone then talks to Google directly.
       context        what Cancara should know first: the bank now, the goals, today's date
       onAudio        Int16Array of sound to play next, 24,000 samples a second, mono
       onInterrupted  the person spoke over Cancara: stop playing and drop what is queued
       onHeard/onSaid words as they are written down: the person's and Cancara's, a piece at a time
       onTurnEnd      Cancara has finished its reply
       onEnd          the conversation is over; gets an error if it was not stop() that ended it
     Returns {sendAudio, sendPicture, micOff, sendText, stop}. sendPicture takes one JPEG in base64, straight to Google. sendAudio takes an Int16Array, 16,000 samples a second, mono, about 40 ms at a time. */
  async function live({tools = [], context, onAudio, onInterrupted, onHeard, onSaid, onTurnEnd, onEnd} = {}) {
    const ending = new AbortController(), run = runner(tools, ending.signal), dropped = new Set();
    let socket = null, handle = null, safe = false, leaving = false, over = false, moving = false, more = false, since = 0, queue = Promise.resolve(), held = [];
    const tell = m => { // while moving to a new connection, keep the last few seconds of what is said
      if (over) return;
      if (!moving && socket?.readyState === 1) return socket.send(JSON.stringify(m));
      held.push(m); if (held.length > HOLD) held.splice(Math.max(0, held.findIndex(h => h.realtimeInput?.audio)), 1);
    };
    const finish = error => { if (over) return; over = true; ending.abort(); socket?.close(); onEnd?.(error); };

    function hear(m) {
      if (m.sessionResumptionUpdate) { const u = m.sessionResumptionUpdate; safe = !!(u.resumable && u.newHandle); if (safe) handle = u.newHandle; if (safe && leaving) move(); }
      const c = m.serverContent;
      if (c) {
        if (c.interrupted) onInterrupted?.();
        if (c.inputTranscription?.text) onHeard?.(c.inputTranscription.text);
        if (c.outputTranscription?.text) onSaid?.(c.outputTranscription.text);
        for (const p of c.modelTurn?.parts || []) if (p.inlineData?.data) { const b = fromBase64(p.inlineData.data); onAudio?.(new Int16Array(b.buffer, 0, b.length >> 1)); }
        if (c.turnComplete && !more) onTurnEnd?.(); if (c.turnComplete || c.interrupted) more = false;
      }
      for (const id of m.toolCallCancellation?.ids || []) dropped.add(id);
      if (m.toolCall) more = true; // Gemini ends the turn that asks for a tool, then answers in a new one
      for (const f of m.toolCall?.functionCalls || []) queue = queue.then(async () => {
        if (over || dropped.has(f.id)) return; // not started yet, and no longer wanted
        const answer = await run(f); if (!dropped.has(f.id)) tell({toolResponse: {functionResponses: [answer]}});
      }).catch(() => {});
      if (m.goAway) { leaving = true; if (safe) move(); } // mid-reply it isn't safe yet: move as soon as it is
    }

    async function connect(from) {
      const pass = await (await call('/v1/live', from ? {handle: from} : {}, ending.signal)).json();
      return new Promise((yes, no) => {
        const s = new Socket(pass.url); let ready = false, order = Promise.resolve();
        s.binaryType = 'arraybuffer';
        const timer = setTimeout(() => fail(), START_WITHIN), fail = () => { clearTimeout(timer); s.close(); no(problem(over ? 'cancelled' : 'unavailable', over ? 'Stopped' : 'The voice connection didn’t open.')); };
        ending.signal.addEventListener('abort', () => { if (!ready) fail(); });
        s.onopen = () => s.send(JSON.stringify({setup: {model: pass.model}})); // the rest is fixed inside the pass
        s.onmessage = ({data}) => { order = order.then(async () => {
          const m = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data instanceof ArrayBuffer ? data : await data.arrayBuffer()));
          if (m.setupComplete && !ready) { ready = true; clearTimeout(timer); yes(s); } if (!over) hear(m);
        }).catch(e => console.warn(e)); };
        s.onclose = () => { if (!ready) return fail(); if (s === socket && !over) move(); };
      });
    }

    /* Google ends each connection after about ten minutes, so carry the conversation over to a new one */
    async function move() {
      if (moving || over) return; moving = true; leaving = safe = false; const old = socket;
      try {
        if (!handle || Date.now() - since < 2000) throw problem('unavailable', 'The voice connection was lost.'); // a new connection that drops at once would go round for ever
        if (old.readyState !== 3) await Promise.race([new Promise(r => { old.onclose = r; old.close(); }), wait(3000)]); // Google allows one connection at a time
        for (let tries = 1; ; tries++) {
          try { socket = await connect(handle); break; } catch (e) { if (over || tries === 3 || e.code !== 'unavailable') throw e; await wait(500 * tries); }
        }
        if (over) return socket.close();
        since = Date.now(); moving = false; for (const m of held.splice(0)) tell(m);
        if (socket.readyState !== 1) move();
      } catch (e) { finish(e); }
    }

    socket = await connect();
    if (context) tell({clientContent: {turns: [{role: 'user', parts: [{text: context}]}], turnComplete: false}});
    return {
      sendAudio: pcm => tell({realtimeInput: {audio: {mimeType: 'audio/pcm;rate=16000', data: toBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength))}}}),
      sendPicture: jpeg => tell({realtimeInput: {video: {mimeType: 'image/jpeg', data: jpeg}}}),
      micOff: () => tell({realtimeInput: {audioStreamEnd: true}}),
      sendText: text => tell({realtimeInput: {text}}),
      stop: () => finish(),
    };
  }

  return {
    pair: async (code, signal) => (await call('/v1/pair', {code: String(code)}, signal)).json(),
    me: async signal => (await call('/v1/me', null, signal)).json(),
    async job(name, input, {signal, onText} = {}) { let text = ''; await turn(`/v1/jobs/${name}`, {input}, {signal, ontext: t => { text += t; onText?.({text}); }}); return {text}; },
    lookup, chat, live,
  };
}
