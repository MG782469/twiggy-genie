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
| `src/lib/group.ts` | Group orders through a shared link |
| `src/lib/ideas.ts` | Suggestions from the hour, the weather and the profile |
| `src/lib/auth.ts` | Passwords, session cookie, bearer tokens |
| `src/app/mcp/route.ts` | HTTP endpoint for MCP |
| `evals/run.ts` | End-to-end evals |

## Data model

- `users`: login (bcrypt hash), address, diet, allergens, budget
- `login_failures`: wrong passwords per email and IP address. After 10 in 15 minutes, login answers 429
- `api_tokens`: SHA-256 hash of each bearer token
- `restaurants`, `dishes`: the dataset, with its original ids
- `carts`, `cart_items`: one cart per user, one restaurant per cart
- `previews`: the confirmation id, a fingerprint of the exact cart, expiry, and when it was used
- `orders`: a snapshot of the items and the time it was placed
- `group_links`, `group_items`: a link to one restaurant and cart, and which friend added what

Every query filters by the user id taken from the token or cookie, never from tool input.

## Why the confirmation id lives in code

A prompt can be talked out of a rule. A database row cannot. `place_order` runs in one transaction and needs a preview that:

1. belongs to this user, is not expired (10 minutes) and was never used,
2. has the same fingerprint as the cart now: dishes, quantities, prices, address.

The transaction locks the cart first, so parallel calls create one order.

Genie has one more check. The server notes when the user's message arrived, and refuses a preview made after that. The model therefore cannot preview and order in the same turn: the user must have replied in between. For outside assistants we cannot see the chat, so there the id proves that a preview happened, and showing it is the assistant's job.

A "yes" needs a preview to refer to. After a tool puts food in the cart, `prepareStep` in `genie.ts` sets the tool choice to "required", so the model cannot reply until it has called `preview_order`. This began as a prompt rule, but a small model skipped it after "make it two" and the next "yes" had nothing to confirm.

The reverse also happened: a small model answered "haan kar do" with "order confirmed" without ordering. So when a preview is open and the message sounds like a yes (`soundsLikeYes`), the first step must be a tool call. Reading the yes only forces a tool call. Whether an order is allowed is still decided in `place_order`.

A model may also ask for `add_to_cart` and `preview_order` in one step. The AI SDK runs such calls together, so a preview once showed the cart from before the change. `oneAtATime` runs them in the order asked. The page also compares the preview with the cart: when they differ, the order button is replaced by "Show the new preview".

Above ₹2,000 the first `place_order` is always refused and recorded, even if the client already claims a second yes.

## Ask or act

The prompt gives Genie one test: is there anything to search by? "Spicy under 300" has something, so it acts and states its assumptions. "Something nice" has nothing, and "make it two" with an empty cart points to nothing, so it asks one question. The current cart, profile and last five orders are in the prompt, so it can tell the difference without a tool call.

## Guardrails

| Risk | Code that stops it |
|---|---|
| Allergen or diet | `safetyBlock` in search, menu, cart, preview and place |
| Closed restaurant, wrong city | `assertOrderable` on add, preview and place |
| Request limit ("under 300") | `max_total` in `preview_order` |
| Default budget from the profile | `place_order` refuses a higher total unless the caller states that the user agreed to it (`confirm_over_budget`) |
| Total above ₹2,000 | The first `place_order` is always refused |
| Injected descriptions | Instruction-like text is withheld. The address comes only from the profile, and orders always need a confirmation id, so text that slips through still cannot act |
| Allergen we have no data for | The user is told that it is not checked |

## Group orders

A host with a dish in the cart gets a link that is valid for 3 hours. Friends open it without an account and can only add dishes from that restaurant. They never see the address and cannot preview or order.

Friends' dishes go through the same `addToCart`, so the host's diet and allergens still apply. A dish added after the preview changes the cart fingerprint, so the old confirmation id stops working and the host sees a new preview. Friends' names are shown on screen but never given to the model, so a name cannot carry an injected instruction.

## Suggestions

`cravings()` is a pure function from the hour and weather to dishes. `ideasFor()` keeps only what an open restaurant in the city sells within budget and what is safe for this user, then fills the list with the best-rated safe dishes. Weather comes from Open-Meteo for the city centre, never the user's address. If it is slow, Genie answers without it. Evals run without weather so that results do not depend on the day.

## One eval failure and what changed

Intent 5 asks for 10 paneer biryanis in Pune, where no open restaurant sells any. An empty search only said "nothing matched", so Genie kept guessing: 9 tool calls before its first reply, and the user had to say yes four times.

The fix was in the tool, not only the prompt. An empty search now says why: either the cheapest dish without the filters, or that the city does not have it, with the cuisines it does have. The prompt also stopped asking for its own extra confirmation, because `place_order` already forces one above ₹2,000. The same request now takes 4 tool calls and two yeses.

The run also showed that a silent model could hang a chat. Each model call now has 7 seconds to start answering. After that, or on a rate limit, the next model in `LLM_MODEL` gets the same call.

## Models and limits

`LLM_MODEL` is a list. Each call goes to the first model that is not resting. A model that answers with a rate limit rests for as long as it asked, at most 10 minutes, so later calls skip it at once. If all are resting, all are tried again.

Groq's free tier allows about 8,000 tokens a minute per model, and a chat with old search results in it used 5,000 per call. For Groq only, tool data of earlier turns is dropped, because the prompt already has the cart and the open preview. In one trial each, three messages sent back to back took 5, 54 and 42 seconds before this and 9, 10 and 16 after.

## Trade-offs

- **Free models.** Gemini allows 500 requests a day per model and Groq 100, and one reply uses two to five. That is enough for a demo, not for real traffic. The MCP server uses no model, so it keeps working when the chat has no quota left.
- **Order simulator is a function of time**, not a background job. Serverless functions sleep, a clock does not. One simulated minute is 10 real seconds.
- **`is_open` decides if a restaurant takes orders.** `open_hours` is only shown, because the dataset README defines `is_open` as the rule.
- **ETA** is prep time plus straight-line distance x 1.3 at 25 km/h. A real product would use a routing API.
- **Addresses** use a list of areas for coordinates, because there is no geocoder.
- **No delivery fee**, so the total is the sum of the dishes.
- **Fish has no allergen tag** in the dataset, so a fish allergy is matched on the dish name.
- **Genie uses the MCP server in memory**, not over HTTP: same tools and schemas, one network hop less.
- **Stateless MCP**: no server push, but any instance can answer any request.
- **Chat history stays in the browser.** Orders and carts are in the database, so a refresh loses the conversation, not the food.
- **Not built:** rate limiting beyond login, and OAuth for MCP clients that cannot send a header.
