# Cancara API

The one server the Cancara app talks to. It is a Cloudflare Worker that holds the Gemini key, checks who is calling and limits how much each person can use. **It is not deployed yet.** It has only run in Cloudflare's local runtime.

## How it is kept safe
- **A client ID and a personal code.** The client ID is inside the app, so anyone could copy it: it is a label, not a lock. The lock is an access code for each tester (about 78 bits). Only the SHA-256 of each code is stored, and removing a tester stops their code. This suits a proof of concept. A store release should add App Attest and Play Integrity.
- **Limits.** 30 requests a minute and 300 a day each, 1,000 a day for everyone, and 30 voice connections a day each, 100 for everyone. They are in `wrangler.jsonc`, and one Durable Object counts them so that they hold everywhere.
- **Only Cancara's jobs.** The instructions, tools and models are fixed here. The app cannot send its own, so a stolen code does not give free use of Gemini for anything else, though someone could still chat to Cancara with it.
- **Secrets stay here.** The app never sees the Gemini key. For voice it gets a pass that works once, starts within a minute, ends after 30 minutes and has the whole setup locked inside.
- **No request logs.** Google handles what is said under its own terms (below).

## Processor time
The free plan allows 10 ms of processor time a request. Waiting for Gemini does not count, and answers are passed through unread. `npm run cpu` gave these averages on the local runtime. They include the runtime's own work, so expect lower, but check the real figure in the dashboard after deploying.

| Request | Average |
|---|---|
| The least any request costs | 3.8 ms |
| Checking a code | 4.8 ms |
| Voice pass | 6.3 ms |
| Chat, 5 KB / 200 KB | 6.5 ms / 8.7 ms |
| One-off question, GOV.UK guidance | 6.2 ms |

If long chats go over, the $5 a month plan removes the problem.

## Before UK testers use it
- **Turn on billing for the Gemini key.** [Google's terms](https://ai.google.dev/gemini-api/terms) allow only the paid service for apps offered to people in the UK, the EEA or Switzerland, and need users to be 18 or over. On the free tier Google can use what is sent to improve its products, and people may read it, so send made-up data only.
- Set a monthly spend cap in AI Studio under Spend.

## Set up
```sh
npm install
npm run prompt -- /path/to/cancara                                   # builds private/chat.md from the app
npm run tester -- add garry                                          # shows the code once
cp .dev.vars.example .dev.vars                                       # then add the key and private/testers.json
npm run dev
```
Without the app's files the build uses `prompts/chat.sample.md`, which is enough for the tests. `private/` and `.dev.vars` are ignored by git and must stay out of this public repository.

## Put it online (not done)
```sh
npm run ready                                          # refuses if the real instructions are missing
npx wrangler login
npx wrangler deploy --secrets-file <file with GEMINI_API_KEY and TESTERS>
npx wrangler secret put TESTERS < private/testers.json # later, when testers change
```

## Checks
- `npm test`: 20 tests of the built Worker and the app's client, with made-up Google replies.
- `npm run live`: every call against the real services, with made-up money. Each check has passed on 26 December 2026, though not all in one run: Google's free tier cut one answer off, which the client now asks for again.
- Moving a live conversation to a new connection was also tried by hand against Google: 0.2 seconds, and it remembered what had been said.
- **Not tried:** a real Cloudflare deployment, a real phone or microphone, a conversation longer than ten minutes, and the FCA lookups with real keys.

## Good to know
- Google's free tier is often overloaded. `TEXT_MODELS` is a list in order of preference, and the next model answers when one fails or takes 8 seconds to start.
- The FCA Register and Handbook lookups are written but switched off. To bring them back, set `FCA_LOOKUPS` to `on` and add `FCA_REGISTER_EMAIL` and `FCA_REGISTER_KEY` as secrets.
- `client/cancara.js` is the file the app uses.
