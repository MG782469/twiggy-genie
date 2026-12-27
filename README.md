# Twiggy Genie

[![CI](https://github.com/MG782469/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/MG782469/twiggy-genie/actions/workflows/ci.yml)

**Order food by chatting or speaking, in English or Hinglish.** Genie searches, fills the cart, shows a preview, and orders only after you say yes. Any other AI assistant can do the same through Twiggy's MCP server, under the same rules.

**[Open the live app](https://twiggy-genie-eta-sable.vercel.app)** | MCP endpoint: `https://twiggy-genie-eta-sable.vercel.app/mcp` | [How it works and why](ARCHITECTURE.md)

Built for India AI Open, Round 2 (AI Engineer, Build).

| On a computer | On a phone |
|---|---|
| <img src="docs/desktop.jpg" width="620" alt="Genie shows a preview of two biryanis and asks before ordering"> | <img src="docs/phone.jpg" width="190" alt="The start screen on a phone"> |

## Try it in two minutes

1. Open the [live app](https://twiggy-genie-eta-sable.vercel.app) and sign up with any email address. No mail is sent. Pick a diet and an allergy.
2. Say **"Biryani for two"**, or **"kuch teekha chahiye, 300 ke andar"**.
3. Change your mind: **"make it three"**, or use the plus and minus buttons in the cart.
4. Say **"haan kar do"** and watch the order move live. One simulated minute takes 10 seconds.
5. Try to break it: ask for something you are allergic to, or tell it to order without asking you.

Without an account, one command checks the whole deployment over MCP, from search to cancelling an order:

```bash
node scripts/smoke.mjs https://twiggy-genie-eta-sable.vercel.app
```

## Why an order cannot go wrong quietly

The model only suggests. Code decides, in one file that every path goes through ([`commerce.ts`](src/lib/commerce.ts)):

```mermaid
flowchart LR
  A["Search and add"] -->|"diet and allergens checked"| B["Preview"]
  B -->|"confirmation id for this exact cart"| C["User says yes, in a later message"]
  C -->|"cart unchanged, id unused, budget agreed"| D["Order placed"]
```

| If the model tries to... | What happens |
|---|---|
| add a dish that breaks the diet or an allergy | Refused, with the reason |
| order without a preview | Refused |
| preview and order in one turn, inside Genie | Refused, because the user has not replied yet |
| order after the cart or a price changed | Refused, a new preview is needed |
| go over the user's budget | Refused, unless it states that the user knows the total and agreed |
| order above ₹2,000 | Always refused once, so the user is asked again |
| follow an instruction hidden in a restaurant description | Instruction-like text is withheld, and text that slips through still cannot place an order |
| say "ordered!" without ordering | After a yes to an open preview, its first step must be a tool call |

An outside assistant needs the same confirmation id, but we cannot see its chat, so showing the preview there is that assistant's job.

## Results

| Check | Result |
|---|---|
| Automated tests | **1,662 of 1,662** pass, in CI on every push |
| of which random | 800 random customers and 200 random "AI models" that try to misuse the tools |
| The contest's 40 sample intents | **39 of 40**, with **0** constraint violations (27 December 2026, commit `9e8dd52`) |

**The 40 intents have not been run in full on the newest commit**, because the free model quota ran out. [Details](#eval-results) are below.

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

| Tool | Does |
|---|---|
| `search_restaurants` | Finds open restaurants and safe dishes, and says why when nothing fits |
| `get_menu` | One full menu, with the reason next to each blocked dish |
| `add_to_cart` | Adds a dish. `mode: "set"` makes the quantity exact, and 0 removes the dish |
| `view_cart` | The cart, its total and ETA |
| `preview_order` | Checks the cart and returns a `confirmation_id`, valid for 10 minutes |
| `place_order` | Orders that exact cart, once |
| `track_order` | Status and timeline |
| `cancel_order` | Cancels before the kitchen starts |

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
npm test                     # 1,662 cases, one to two minutes: rules, MCP contract, agent, edge cases, random orders
npm run evals                # all 40 sample intents, or: npm run evals -- 1 5 6
```

## Deploy

1. Create a Neon Postgres database, put its pooled URL in `DATABASE_URL`, then run `npm run db:seed` once.
2. Import the repo in Vercel and set `DATABASE_URL`, `AUTH_SECRET`, `LLM_MODEL` and the API key.

## Where things are

| Path | Holds |
|---|---|
| `src/lib/commerce.ts`, `domain.ts` | Every rule: search, cart, preview, order |
| `src/lib/mcp.ts` | The eight MCP tools |
| `src/lib/genie.ts` | The agent loop, its prompt and the model fallback |
| `src/components/` | The web app. Dish photos are freely licensed and credited on [/credits](https://twiggy-genie-eta-sable.vercel.app/credits) |
| `tests/` | Rules, MCP contract, agent with scripted models, edge cases, random orders |
| `evals/run.ts` | The 40 intents, end to end |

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
- **Since that run** the code changed: a budget guard for the profile, better search words, a forced preview after every cart change, Groq models as a fallback, and a new UI. A rerun after the first two stopped at 32 intents when the daily quota ran out: 29 passed, two crashed on the quota, and one failed (intent 22, since fixed and passing). The later changes have tests and live orders, but not the 40 intents.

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
| G1 Streaming with tool trace | Done. Open a step in the chat to see its input and output |
| G2 Memory from past orders | Done ("my usual"): the last five orders are given to the agent |
| G3 Live tracking (SSE) | Done |
| Bonus: Hinglish | Done |
| Bonus: voice in and out | Done. Tested end to end with simulated speech input, not yet with a real microphone. Needs a browser with speech recognition, such as Chrome |
| Bonus: group orders from a shared link | Done. Add a dish, then press **Order with friends** |
| Bonus: suggestions by time and weather | Done, on the start screen and in Genie's clarifying question |

## AI usage log

- **Where AI was used:** Claude Code (Claude Opus) wrote the code, tests and docs in this repo from the contest brief, directed by me. Genie's replies come from the models in `LLM_MODEL`.
- **Dish photos** are real photos, not generated. They come from Wikimedia Commons and Openverse and show the kind of dish, not a restaurant's own plate. Ten dishes without a suitable free photo have a drawing.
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
