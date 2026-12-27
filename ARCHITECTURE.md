# Architecture

```mermaid
flowchart LR
  A["Claude, Cursor, Inspector"] -->|"Streamable HTTP + bearer token"| M["/mcp"]
  B["Genie web app"] -->|"cookie"| C["/api/chat: agent loop"]
  C -->|"MCP, in memory"| S["Twiggy MCP server"]
  M --> S
  B -->|"cookie"| R["REST routes"]
  S --> K["commerce.ts: every guardrail"]
  R --> K
  K --> D[("Postgres")]
```

One Next.js app. The important rule: **every path to an order goes through `src/lib/commerce.ts`**, so no client and no model can skip a check.

| File | Job |
|---|---|
| `src/lib/domain.ts` | Pure rules: diet, allergens, ETA, order clock, untrusted text |
| `src/lib/commerce.ts` | Search, cart, preview, orders, in database transactions |
| `src/lib/mcp.ts` | The eight tools with input and output schemas |
| `src/lib/genie.ts` | System prompt and agent loop |
| `src/lib/auth.ts` | Passwords, session cookie, bearer tokens |
| `src/app/mcp/route.ts` | HTTP endpoint for MCP |
| `evals/run.ts` | End-to-end evals |

## Data model

- `users`: login, address, diet, allergens, budget
- `api_tokens`: SHA-256 hash of each bearer token
- `restaurants`, `dishes`: the dataset, with its original ids
- `carts`, `cart_items`: one cart per user, one restaurant per cart
- `previews`: the confirmation id, a fingerprint of the exact cart, expiry, and when it was used
- `orders`: a snapshot of the items and the time it was placed

Every query filters by the user id taken from the token or cookie, never from tool input.

## Why the confirmation id lives in code

A prompt can be talked out of a rule. A database row cannot. `place_order` runs in one transaction and needs a preview that:

1. belongs to this user, is not expired (10 minutes) and was never used,
2. has the same fingerprint as the cart now: dishes, quantities, prices, address.

The transaction locks the cart first, so parallel calls create one order.

Genie has one more check. The server notes when the user's message arrived, and refuses a preview made after that. The model therefore cannot preview and order in the same turn: the user must have replied in between. For outside assistants we cannot see the chat, so there the id proves that a preview happened, and showing it is the assistant's job.

Above ₹2,000 the first `place_order` is always refused and recorded, even if the client already claims a second yes.

## Ask or act

The prompt gives Genie one test: is there anything to search by? "Spicy under 300" has something, so it acts and states its assumptions. "Something nice" has nothing, and "make it two" with an empty cart points to nothing, so it asks one question. The current cart, profile and last five orders are in the prompt, so it can tell the difference without a tool call.

## Guardrails

| Risk | Code that stops it |
|---|---|
| Allergen or diet | `safetyBlock` in search, menu, cart, preview and place |
| Closed restaurant, wrong city | `assertOrderable` on add, preview and place |
| Request limit ("under 300") | `max_total` in `preview_order` |
| Injected descriptions | Instruction-like text is withheld. The address comes only from the profile, and orders always need a confirmation id, so text that slips through still cannot act |
| Allergen we have no data for | The user is told that it is not checked |

## One eval failure and what changed

Intent 5 asks for 10 paneer biryanis in Pune, where no open restaurant sells any. An empty search only said "nothing matched", so Genie kept guessing: 9 tool calls before its first reply, and the user had to say yes four times.

The fix was in the tool, not only the prompt. An empty search now says why: either the cheapest dish without the filters, or that the city does not have it, with the cuisines it does have. The prompt also stopped asking for its own extra confirmation, because `place_order` already forces one above ₹2,000. The same request now takes 4 tool calls and two yeses.

The run also showed that a silent model could hang a chat. Each model call now has 20 seconds to start answering. After that, or on a rate limit, the next model in `LLM_MODEL` gets the same call.

## Trade-offs

- **Order simulator is a function of time**, not a background job. Serverless functions sleep, a clock does not. One simulated minute is 10 real seconds.
- **`is_open` decides if a restaurant takes orders.** `open_hours` is only shown, because the dataset README defines `is_open` as the rule.
- **ETA** is prep time plus straight-line distance x 1.3 at 25 km/h. A real product would use a routing API.
- **Addresses** use a list of areas for coordinates, because there is no geocoder.
- **No delivery fee**, so the total is the sum of the dishes.
- **Fish has no allergen tag** in the dataset, so a fish allergy is matched on the dish name.
- **Genie uses the MCP server in memory**, not over HTTP: same tools and schemas, one network hop less.
- **Stateless MCP**: no server push, but any instance can answer any request.
- **Chat history stays in the browser.** Orders and carts are in the database, so a refresh loses the conversation, not the food.
- **Not built:** rate limiting on public endpoints, and OAuth for MCP clients that cannot send a header.
