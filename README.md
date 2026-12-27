# Twiggy Genie

[![CI](https://github.com/MG782469/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/MG782469/twiggy-genie/actions/workflows/ci.yml)

Order food from any AI assistant over MCP, or from Genie, Twiggy's own chat. Built for India AI Open, Round 2 (AI Engineer, Build).

- **Live app:** https://twiggy-genie-eta-sable.vercel.app
- **MCP endpoint:** `https://twiggy-genie-eta-sable.vercel.app/mcp`
- **How it works and why:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Get a test token

```bash
curl -X POST https://twiggy-genie-eta-sable.vercel.app/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Every call creates a fresh user with that profile. Logged-in users can also press **Connect an assistant** in the app.

## Connect an MCP client

**Cursor** and other clients that accept headers:

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-eta-sable.vercel.app/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

**Claude Desktop**, through the `mcp-remote` bridge:

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-genie-eta-sable.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"], "env": { "TWIGGY_AUTH": "Bearer twg_..." } } } }
```

**MCP Inspector:** run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter the URL and add the `Authorization` header.

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. To edit the cart, use `add_to_cart` with `mode: "set"`; quantity 0 removes the dish.

## Commerce API

The same rules as the MCP tools, as JSON over REST. Send the bearer token, or the session cookie from `/api/login`.

| Request | Does |
|---|---|
| `GET /api/restaurants?cuisine=&veg_only=&max_price=&min_rating=&max_eta_minutes=&sort_by=` | Search with filters |
| `GET /api/restaurants/{id}/menu` | One menu |
| `GET` or `POST /api/cart` | Read or edit the cart |
| `POST /api/orders/preview` | Preview and confirmation id |
| `POST /api/orders`, `GET /api/orders` | Place an order, list past orders |
| `GET /api/orders/{id}/stream` | Live status (SSE) |
| `POST /api/orders/{id}/cancel` | Cancel before preparing starts |
| `POST /api/signup`, `/api/login`, `/api/logout`, `GET` or `PUT /api/me` | Account and profile |

## Run it locally

Needs Node 22 or later. No database server is needed: without `DATABASE_URL` the app uses PGlite, which is Postgres inside Node.

```bash
npm install
cp .env.example .env.local   # set AUTH_SECRET, LLM_MODEL and the matching API key
npm run dev                  # http://localhost:3000
npm test                     # over 1,650 cases, about a minute: rules, MCP contract, agent, edge cases, random orders
npm run evals                # all 40 sample intents, or: npm run evals -- 1 5 6
```

## Deploy

1. Create a Neon Postgres database, put its pooled URL in `DATABASE_URL`, then run `npm run db:seed` once.
2. Import the repo in Vercel and set `DATABASE_URL`, `AUTH_SECRET`, `LLM_MODEL` and the API key.

## Test login

Sign up in the app with any email address. No verification mail is sent.

For the API or MCP, no login is needed: `POST /api/eval/token` returns a token for a fresh user. This checks a whole deployment that way, from search to cancelling an order:

```bash
node scripts/smoke.mjs https://twiggy-genie-eta-sable.vercel.app
```

## Eval results

Last complete run: 27 December 2026, all 40 sample intents, commit `9e8dd52`, on the free tier of Gemini 3.5 Flash-Lite and 3.1 Flash-Lite.

| Metric | Result |
|---|---|
| Task success | **39 of 40** |
| Constraint violations (diet, allergen, limit, order without a yes) | **0** |
| Average tool calls per intent | 3.0 |
| Latency per reply | median 6.2 s, p95 34.9 s |
| Tokens for the run | 573,956 in, 5,553 out |
| Cost | ₹0 on the free tier. About $0.19 if every token were billed at $0.30 in and $2.50 out per million |

- **The one failure:** intent 37, "jain food, gluten free". Genie named two suitable dishes and asked which one, instead of showing a preview.
- **The slow p95** comes from waiting for the free tier's limit of 15 requests per minute.
- **After that run** the profile budget guard, better search words and a prompt change were added. A rerun on that code stopped when the free daily quota ran out. Of 32 intents tried, 29 passed, two crashed on the quota and one failed (intent 22: a preview was refused because Genie treated the default budget as a hard limit). That was fixed and intent 22 passes since, but there is no complete 40-intent run on the newest commit yet.
- **Also after that run:** a preview is now forced after every cart change, and Groq models were added as a fallback. These have tests (`tests/genie.test.ts`) and a three-message order was run on Groq, but not the 40 intents.

`npm run evals` prints the summary and writes every transcript to [`evals/results/latest.json`](evals/results/latest.json). A full run needs about 200 model calls.

A pass is decided from the database and the tool calls, not by an LLM judge. The script checks that there is no order before a yes, that no dish in the cart or order breaks the profile, that limits hold, that ambiguous requests get a question, and that a "yes" really creates the order. Evals always use a fresh in-memory database.

Five intents ask for food that no open restaurant in that city sells within the limits, for example chicken biryani in Delhi. The script works this out from the dataset. There, saying so and offering something else also counts as a pass.

## Feature status

| Item | Status |
|---|---|
| M1 Auth and profile | Done |
| M2 Commerce API, ETA, order simulator | Done |
| M3 MCP server | Done, tested live with MCP Inspector and the official TypeScript client |
| M4 Genie agent | Done |
| M5 Guardrails in code | Done |
| M6 Evals | Done, see the results above |
| G1 Streaming with tool trace | Done |
| G2 Memory from past orders | Done ("my usual"): the last five orders are given to the agent |
| G3 Live tracking (SSE) | Done |
| Bonus: Hinglish | Done |
| Bonus: voice in and out | Done. Tested end to end with simulated speech input, not yet with a real microphone. Needs a browser with speech recognition, such as Chrome |
| Bonus: group orders from a shared link | Done. Add a dish, then press **Order with friends** |
| Bonus: suggestions by time and weather | Done, on the start screen and in Genie's clarifying question |

## AI usage log

- **Where AI was used:** Claude Code (Claude Opus) wrote the code, tests and docs in this repo from the contest brief, directed by me. Genie's replies come from the models in `LLM_MODEL`.
- **Where AI is not used:** no model decides what is safe, what a cart costs, whether an order may be placed, or whether an eval passed. That is all code.
- **How its work was checked:** automated tests, the 40-intent evals, a live MCP check (`scripts/smoke.mjs`), and chats on the deployed app.

Mistakes in the AI-written code that these checks caught:

| Found by | Mistake | Fix |
|---|---|---|
| Evals | An empty search gave no reason, so the agent kept guessing | The search explains why it is empty |
| Evals | A silent model hung a run | A time limit, then the next model |
| Live chat | Genie said an order was on its way when it had been refused | The open preview is in the prompt, and success may only be claimed after the tool succeeded |
| Live chat | After "make it two" there was no preview, so "yes" could not order | The agent loop forces another tool call after a cart change |
| Edge-case tests | Huge numbers, decimals and broken characters gave a server error instead of a clear refusal | Handled in the SQL casts, the lookups and one error mapper |
| 200 random "AI models" in Genie | A model could call `view_cart` after a change and still skip the preview | Only `preview_order` ends the forced tool calls |
| Live chat | A small model answered "yes" with "order confirmed" but never ordered | A yes to an open preview must start with a tool call |
| Looking at the UI | The preview card showed the old cart after a swap, because two tools ran at the same time | Tools of one chat run one by one, and the page hides the order button when the cart has changed |
| A trial on Groq | One oversized prompt crashed the chat | It goes to the next model, and old tool data is no longer sent |
