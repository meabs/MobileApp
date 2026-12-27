# UK money facts: an MCP server

A small, read-only MCP server that lets an AI assistant check a UK financial firm, point to the right FCA rule, and give official money guidance with its source. It is independent: not made or approved by the FCA, GOV.UK or MoneyHelper.

| Tool | What it does | Source | Key needed |
| --- | --- | --- | --- |
| `find_firm` | Finds a firm's reference number and status by name | FCA Register API | Yes, free |
| `check_firm` | Checks a firm's status, and compares the name, phone and website a customer was given with the official ones | FCA Register API | Yes, free |
| `find_rule` | Gives the official page for a rule such as PRIN 2A.2. Link only, not the text | FCA Handbook website | No |
| `money_guidance` | Savings, ISAs, pensions, tax, Council Tax, benefits, debt, scams | GOV.UK text; MoneyHelper, FCA and FSCS links | No |

## What has been tested

- `npm test` runs against stand-in replies with a made-up firm.
- **The Register has not been tried live.** Its reply format is taken from the open-source `fca-api` Python client, because the FCA's own documentation could not be opened. Run `npm run live` once you have a key.
- **GOV.UK works live.** All 17 pages the server reads were fetched successfully on 27 December 2026. `npm run live` repeats that check.

## Set up

Needs Node 20 or later.

```
npm ci
npm test
FCA_REGISTER_EMAIL=... FCA_REGISTER_KEY=... npm run live
```

An assistant starts it with `node /path/to/fca-mcp/src/index.js`, with the two values in its environment. The server does not read `.env` by itself; use `node --env-file=.env src/index.js` for that. Never put the key in the phone app.

## How it behaves

- It only reads. It keeps no copies and writes no logs.
- A failed check is reported as "not checked", never as a pass or as "no firm found".
- It never says a payment is safe. A real firm's name and number can be copied by a scammer, and most ordinary payees are not on the Register at all.
- The phone, website and name to compare stay in this server. `find_firm` does send the search name to the FCA.

## Handbook text

The FCA's Handbook API needs a free account, and its list of addresses and fields is only shown after sign-in. This server therefore gives links and says it has not read the rule, instead of guessing at the API. With that documentation, reading the text can be added to `src/handbook.js`.

## Terms (read December 2026)

- **FCA Handbook:** its [terms](https://handbook.fca.org.uk/footer-widget/terms-and-conditions) allow use under the Open Government Licence v3.0, with the FCA named as the source (clauses 25 and 26). Software must use the API, not scrape the site (clause 35.3). Data must be deleted if access is withdrawn (clause 13.3).
- **FCA Register:** free, with [no promise of uptime](https://www.fca.org.uk/firms/financial-services-register). No reuse licence was found, so check with the FCA before storing or republishing its data.
- **GOV.UK:** [Content API](https://content-api.publishing.service.gov.uk/), Open Government Licence v3.0, up to 10 requests a second.
- **MoneyHelper:** its [terms](https://www.moneyhelper.org.uk/en/about-us/terms-and-conditions) need written consent for commercial reuse, so this server only links to it.

## Using it from Cancara

1. **Before a new payee is paid:** if the payee says it is a financial firm, call `check_firm` with the details the customer was given. Any warning pauses the payment and shows the Register's own contact details. No warning is not an all-clear.
2. **Savings questions:** call `money_guidance` before stating any allowance or limit, and show the source under the answer.
3. **"Why are you telling me this?":** use `find_rule` to link to the rule.

The demo is a web page, so it cannot start this server itself. It needs the server hosted at a web address behind a sign-in, which is not built yet. The demo's made-up companies are not on the Register, so the demo also needs a real firm to look up.
