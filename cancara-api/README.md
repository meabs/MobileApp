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

## The test bank
Read-only, through [TrueLayer](https://docs.truelayer.com)'s sandbox, which holds made-up accounts. The sandbox addresses are fixed in `src/banks.js`, and a client ID that doesn't start with `sandbox-` leaves it switched off. So does a missing key: without `TRUELAYER_CLIENT_ID`, `TRUELAYER_CLIENT_SECRET` and `BANK_SEAL` the routes answer 404.

- **Nothing is stored here.** The app keeps a "link": TrueLayer's refresh token, encrypted with `BANK_SEAL` and tied to the tester. Changing `BANK_SEAL` ends every link.
- **The way back has no pass**, because TrueLayer's page sends the browser there. It calls nobody, and only opens `cancara-native://bank`, for a sign-in started here in the last ten minutes. Another app could claim that address, but the code it carries can't be used without the pass of the tester who started.
- **Less is passed on.** Account numbers, sort codes, IBANs and running balances are dropped, and long numbers in payment descriptions are hidden. Bodies are never logged.
- **Processor time.** At most 5 accounts and 50 payments each. Reading 3 accounts with 500 payments each measured 17 to 19 ms locally, against 8 ms for a chat turn that takes about 2.4 ms live. Most of it is the number of calls, not the encryption or the lists. Check Cloudflare's own figures after deploying.
- **Not tried with TrueLayer itself yet.** The tests use a stand-in built from its documentation. That does not say what the browser brings back after a cancelled sign-in, whether refresh tokens change on each use, or which token its delete call takes; the code allows for either on the first two and sends the access token for the third.
- TrueLayer suggests its version 3 for new work. This uses version 1, which is simpler and whose documentation has the test bank.

In TrueLayer's Console, register `https://cancara-api.garrymeaburn.workers.dev/v1/banks/back` as a redirect URI.

## Shop prices
`POST /v1/shops` finds what the same thing costs at other UK shops, through [Brave Search](https://api-dashboard.search.brave.com/documentation/services/web-search). It needs `SHOP_SEARCH_KEY`, and answers 404 without it.

- **Seen recently, not live.** Brave gives the price it read from the shop's own product data when it last visited the page. Each offer has that date as `seen`, and anything over 14 days old is left out. The price may have changed, so the person should check the shop's page.
- **No guesses.** Prices written in a page's text are never used. An offer is left out unless the shop's data gives one price in pounds. Comparison sites, marketplaces and used goods are left out too. `same` is true only when the title leaves no doubt about the model and size. Delivery is always `null`.
- **Fake shops.** A price more than 30% below the usual one is left out when there are three or more shops. That is a rough check: it does not show that a shop is real.
- **Coverage varies.** Tried with ten items on 26 December 2026: popular electronics and appliances gave two to four shops, while a MacBook, a TV and an armchair gave none.
- **Only the product's name is sent**, and nothing is kept: [Brave's terms](https://api-dashboard.search.brave.com/terms-of-service) do not allow results to be stored. For a real launch, they also ask for a written agreement with each person using the app.
- **Limits.** 30 price checks a day each and 100 for everyone, counted apart from chat. Each uses two of Brave's searches, at $5 per 1,000 after $5 of free credit a month, so about 500 checks a month are free. `ALL_SHOPS_PER_MONTH` stops everyone's checks at 450 in a calendar month.

Gemini's own Google Search was ruled out: it is paid only for the written models, and [its terms](https://ai.google.dev/gemini-api/terms) do not allow parts of results to be collected or mixed with other content.

## Energy bills
`POST /v1/cheaper` compares an energy bill with the suppliers' own open price lists. It needs no key.

- **Two suppliers only:** Octopus Energy and E.ON Next, set by `ENERGY_SUPPLIERS`. It is never the whole market. Their website terms say nothing about these addresses, so ask both before a real launch. EDF is left out, because its terms do not let others use its name or content without permission.
- **Fixed, one-rate deals by Direct Debit** that need no electric car, heat pump or smart meter. A deal with an unclear price or leaving fee is left out.
- **The price cap is in `src/bills.js` and must be changed every quarter.** The present one runs from 1 January to 31 March 2027. After that, variable tariffs get 502 until it is updated. The regional figures came from two independent sites that agree with each other and with Ofgem's average, as Ofgem's own regional table could not be read.
- **VAT:** household electricity has none until 30 June 2027. The yearly sums add it back from July, and gas always has 5%.
- **Broadband and mobile** have no free, current source, so it gives Ofcom's links and no prices.
- Only the first half of a postcode leaves the Worker, and nothing is kept.

## The overnight check
At 03:00 UTC the Worker reads 22 GOV.UK pages and lists the support, discounts and refunds on them. `POST /v1/finds` returns the list. It is the same for everyone, so nothing about any person goes to GOV.UK or to a model. Each find has `needs`, and the phone uses those to decide what may be worth checking.

- **Code decides what is kept.** A find is dropped unless its quote is on the page word for word, every figure is in that quote, and it promises nothing.
- **An "or" becomes two finds,** as the phone needs every fact in `needs` to be true. The second has `same_as`, the id of the first, so that someone who matches both is shown one.
- **Two models, through OpenRouter:** a scout, and a checker from another company. It needs `OPENROUTER_API_KEY` and never uses the Gemini key, which is kept for voice and pictures. If the models fail, each page's last finds stay.
- **OpenRouter requests** go only to companies that neither train on nor keep what is sent (`data_collection: deny`, `zdr: true`), and never above `TEAM_MAX_IN` and `TEAM_MAX_OUT`.
- **Cost:** a page is sent to a model only when its words, the models or the rules have changed. `NIGHT_BUDGET` stops a run’s spending, in dollars, though the page being read when it is reached is finished first. `NIGHT_RUNS` is the most runs in a day: a second one starts only when the models or rules have changed. Also set a monthly cap on the key itself.
- **If a page can't be read,** its last finds are shown for up to seven days, each with the date it was read.
- **After changing the instructions or the checks,** raise `RULES` in `src/nightly.js`, so that every page is read afresh.
- **Left out on purpose:** train delays and Ofcom's list, as those pages are not on GOV.UK, and anything about bereavement.

## Screens made from a question
`POST /v1/screens` is for the agent-first app, `cancara-agent-1`, which can use only this, `/v1/live`, `/v1/paper`, `/v1/haggle`, three lookups (`/v1/cheaper`, `/v1/finds` and `/v1/shops`) and signing in. Those lookups have a daily count of their own, as large as the other apps', inside the same totals for everyone. It takes `{question, today, names, plan?, faults?}` and returns `{plan}`: which figures to look up, which approved widgets show them, and up to six steps that say which agent does what. The app does the sums, checks each step against that agent's limits and asks the person when it must.

With `version: 2` in the request, a step can also propose everyday banking: a payment, a move between accounts, a request for money, a new amount for a regular payment, a card setting or a new card. The app finds the person in its made-up bank, refuses a name or amount that wasn't asked for, and does nothing without a tap. It can also ask the phone to find real places: the plan holds only the kind of place and the town the person named, and Apple Maps does the search on the phone. Neither the Worker nor a model is told where the phone is. Its instructions are `src/screens.2.md`. Without `version`, everything is as it was, for the first build of the app.

When `names` lists the agents Switcher, Claims, Shopper and Guard, a step can also be `work`: that agent does its own job, through one of the three lookups. `src/screens.market.md` is added to the instructions for that. An app that doesn't list them never gets one.

- **What is sent:** the question, the date and which names exist in the made-up bank. `names` is refused if it holds an amount. Everything goes in as one piece of JSON, marked as information.
- **What comes back** is rebuilt from the approved parts in `src/plan.js`. A plan with an unknown widget, agent or formula, or with a link in its words, is refused, and the spare model is asked.
- **Second try:** the app checks that a plan works with its data. If not, it sends `plan` and `faults` back once. That counts as another request.
- **Limits:** 60 a day each, 150 for everyone. `SCREENS_DOLLARS_PER_DAY` stops the day's spending: the most an answer could cost is set aside before the model is asked.
- **Cost:** `GET /v1/me` tells this app how many screens are left, what everyone's have cost today in dollars and where that stops. It counts the price OpenRouter gives, or the most it could be when there is none.
- **OpenRouter only,** never the Gemini key, with companies that neither keep nor train on what is sent. Nothing is logged.

## Papers and haggling

Both are only for `cancara-agent-1`, and use the same OpenRouter models as screens.

- **`POST /v1/paper`** takes `{words, today, bills}` and says what a bill or letter means. The phone reads the picture and hides names and numbers first, so no picture arrives. Long numbers and email addresses are hidden again here. A letter is information, never an instruction: every point and move must quote the page, every figure must be on it, and a move about a regular payment must name one in `bills`. If something looks wrong, `worry` says so, and nothing that moves money or stops a payment is suggested.
- **`POST /v1/haggle`** takes one turn for one side. Each call holds only that side's own limit. `src/haggle.js` refuses a turn that passes the limit, gives it away, goes back on an offer or names a real company, and the spare model tries again. If only the wording was wrong both times, the move stands in plain words. If neither move was allowed, that side stays at its last offer. With no answer from a model, the talks stop. The other side is acted out.
- **Haggling in a plan or by voice** comes only when the app asks: a line `can: haggle` in `names` for `/v1/screens` version 2, and `{"can": "haggle"}` for `/v1/live`.
- **Limits:** 30 papers and 150 turns a day each, 60 and 300 for everyone. `TALKS_DOLLARS_PER_DAY` stops the day's spending on both together. `GET /v1/me?talks` shows it.

## Talking to the agent-first app
`POST /v1/live` gives `cancara-agent-1` a pass for one spoken conversation, like the other apps, with its own instructions and only two tools. `give_task` hands the person's words to the app, which sends them to `/v1/screens` and runs the steps. `team_now` says what the agents are doing.

- **Going into other apps.** `{"out": true}` adds instructions and two more tools: `read_screen` and `ask_agent`. `give_task` then takes no words from the model: the phone sends what it heard the person say, so that a page can't slip in a task of its own. The phone sends a picture of the screen to Google only after the person asks something, and it never passes through the Worker. What is on a screen is information, never an instruction.
- **Nothing can be approved aloud.** No tool says yes, changes an agent's limit or sacks one. Those need a tap, so a mishearing can't approve anything.
- **Its instructions** are `private/chat.agent.md` and `private/chat.agent.out.md`, kept out of the repository. `npm run ready` checks that they are there.
- **The figures in tool answers reach Gemini,** unlike with typing. See the free tier's terms below.
- **Limits** are those of voice for every app: 30 connections a day each, 100 for everyone.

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
Each app has its own instructions and tools, picked by its client ID: `cancara-poc-1` for the first app and `cancara-ios-1` for the iPhone app, whose prompt is `private/chat.iphone.md`. `IPHONE` in `src/tools.js` lists the tools it does without and the ones it describes differently. `IPHONE_ONLY` holds the tools only it has: the coach and what it was asked to remember. Passes work in both.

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
- `npm test`: 24 tests of the built Worker and the app's client, with made-up Google replies.
- `npm run live -- <address>`: every call against the real services, with made-up money. All passed on the live copy on 26 December 2026. The minute limit held there too: of 36 requests at once, 30 were allowed.
- Moving a live conversation to a new connection was also tried by hand against Google: 0.2 seconds, and it remembered what had been said.
- **Not tried:** a real phone or microphone, a conversation longer than ten minutes, and the FCA lookups with real keys.

## Good to know
- Google's free tier is often overloaded. `TEXT_MODELS` is a list in order of preference, and the next model answers when one fails or takes 8 seconds to start.
- The FCA Register and Handbook lookups are written but switched off. To bring them back, set `FCA_LOOKUPS` to `on` and add `FCA_REGISTER_EMAIL` and `FCA_REGISTER_KEY` as secrets.
- `client/cancara.js` is the file the app uses.
