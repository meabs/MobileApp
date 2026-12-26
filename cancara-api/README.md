# Cancara API

The one server the Cancara app talks to. It is a Cloudflare Worker that holds the Gemini key, checks who is calling and limits how much each person can use. It has been live since 26 December 2026 at `https://cancara-api.garrymeaburn.workers.dev`, and nobody gets in without a personal code.

## How it is kept safe
- **A client ID and a personal code.** The client ID is inside the app, so anyone could copy it: it is a label, not a lock. Each tester has a 6-digit code, typed once on each phone. The API swaps it for a long signed pass, and the app keeps and sends only the pass. Codes live only in Cloudflare's secrets. Changing or removing a code signs out every phone that used it.
- **Guessing is locked out.** Five wrong codes in an hour from one connection, or 30 in a day from everyone, and no code is accepted until the time is up. Phones already signed in carry on. That gives a guesser about a 1 in 33,000 chance a day for each tester, so change codes now and then. The cost is that someone could block new sign-ins for a day; raise `ALL_WRONG_PER_DAY` and deploy to lift it. This suits a proof of concept. A store release should add App Attest and Play Integrity.
- **Limits.** 30 requests a minute and 300 a day each, 1,000 a day for everyone, and 30 voice connections a day each, 100 for everyone. They are in `wrangler.jsonc`, and one Durable Object counts them so that they hold everywhere.
- **Only Cancara's jobs.** The instructions, tools and models are fixed here. The app cannot send its own, so a stolen code does not give free use of Gemini for anything else, though someone could still chat to Cancara with it.
- **Pictures are kept narrow.** One JPEG, beside the latest message only. Everything else in the request still has to fit 256 KB, so a picture's room can't carry text. Pictures are not logged or stored here. Each request counts towards the same limits.
- **Secrets stay here.** The app never sees the Gemini key. For voice it gets a pass that works once, starts within a minute, ends after 30 minutes and has the whole setup locked inside.
- **No request logs.** Google handles what is said under its own terms (below).

## Processor time
The free plan allows 10 ms of processor time a request. Waiting for Gemini does not count, and answers are passed through unread. Cloudflare's own figures for the live copy, 26 December 2026:

| Requests | Middle | Most |
|---|---|---|
| 57 of every kind but pictures | 2.4 ms | 8.1 ms |
| 21 with a picture of 290,000 characters | 4.5 to 7.5 ms | 14 ms |
| 18 with a picture of 145,000 characters | 2.8 to 5.6 ms | 15 ms |
| 29 with a picture of 580,000 characters | 15 to 17 ms | 26 ms |

That is why pictures stop at 300,000 characters of base64, and why the app should aim for under 200,000. Cloudflare let every one of these through. Its [limits page](https://developers.cloudflare.com/workers/platform/limits/) says a Worker may go over now and then, but is stopped if it does so constantly.

`npm run cpu` measures each kind of request locally and reads higher, because it includes the local runtime's own work. If long chats ever go over, the $5 a month plan removes the problem.

## Before UK testers use it
- **Turn on billing for the Gemini key.** [Google's terms](https://ai.google.dev/gemini-api/terms) allow only the paid service for apps offered to people in the UK, the EEA or Switzerland, and need users to be 18 or over. On the free tier Google can use what is sent to improve its products, and people may read it, so send made-up data only.
- Set a monthly spend cap in AI Studio under Spend.

## Set up
```sh
npm install
npm run prompt -- /path/to/cancara                                   # builds private/chat.md from the app
npm run tester -- add me --local                                     # prints a line for .dev.vars
cp .dev.vars.example .dev.vars                                       # then add the key, a PASS_KEY and that line
npm run dev
```
Without the app's files the build uses `prompts/chat.sample.md`, which is enough for the tests. `private/` and `.dev.vars` are ignored by git and must stay out of this public repository.

## Put it online
```sh
npm run ready                                          # refuses if the real instructions are missing
npx wrangler login                                     # or set CLOUDFLARE_API_TOKEN
npx wrangler deploy                                    # the first time, add --secrets-file <file with GEMINI_API_KEY and PASS_KEY>
npm run tester -- add sam                              # a new code for someone. Also: remove sam, list
npx wrangler secret put GEMINI_API_KEY                 # when the key changes
```

## Checks
- `npm test`: 25 tests of the built Worker and the app's client, with made-up Google replies.
- `npm run live -- <address>`: every call against the real services, with made-up money. All passed on the live copy on 26 December 2026. The minute limit held there too: of 36 requests at once, 30 were allowed.
- Moving a live conversation to a new connection was also tried by hand against Google: 0.2 seconds, and it remembered what had been said.
- **Not tried:** a real phone or microphone, a conversation longer than ten minutes, and the FCA lookups with real keys.

## Good to know
- Google's free tier is often overloaded. `TEXT_MODELS` is a list in order of preference, and the next model answers when one fails or takes 8 seconds to start.
- The FCA Register and Handbook lookups are written but switched off. To bring them back, set `FCA_LOOKUPS` to `on` and add `FCA_REGISTER_EMAIL` and `FCA_REGISTER_KEY` as secrets.
- `client/cancara.js` is the file the app uses.
- The first 16-character code still works until the `TESTERS` secret is deleted.
