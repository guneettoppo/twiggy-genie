# Architecture

Twiggy Genie is one Next.js application that ships three surfaces over a single data layer:

1. **Commerce API** — `src/app/api/**` (restaurants, menus, carts, orders, auth, eval token).
2. **MCP server** — `src/app/mcp/route.ts`, Streamable HTTP, per-user bearer auth, 8 tools.
3. **Genie web agent** — `src/app/page.tsx` + `src/components/*`, streaming chat over the same tool handlers.

The point of the split is that the agent is not special. Genie and Claude Desktop call identical functions with identical guardrails; only the transport differs.

```mermaid
flowchart LR
  subgraph Clients
    A[Genie web app]
    B[Claude Desktop / Cursor / Inspector]
  end
  A -->|POST /api/chat · SSE| C[Agent loop]
  B -->|POST /mcp · JSON-RPC| D[MCP route]
  C --> E[Tool registry<br/>runTool]
  D --> E
  E --> F[Commerce services<br/>catalog · cart · order]
  F --> G[Guardrails<br/>policy.ts]
  F --> H[(libSQL / SQLite)]
  C --> I[LLM<br/>OpenAI-compatible]
  E --> H
```

## Components

| Layer | Files | Responsibility |
| --- | --- | --- |
| Schema | `src/lib/db/schema.ts` | Drizzle tables for users, catalog, carts, confirmations, orders, events, chat state. |
| Policy | `src/lib/policy.ts` | Diet + allergen evaluation, allergen inference from dish names, injection sanitiser, ₹2,000 threshold, affirmation detection. |
| Commerce | `src/lib/core/{catalog,cart,order,users}.ts` | Search with ETA, menus, cart mutation, preview/confirm/place, simulator, history. |
| Tools | `src/lib/tools/*` | Zod input/output schemas, tool registry, JSON-Schema export for the model. |
| Transports | `src/app/mcp/route.ts`, `src/app/api/**` | Streamable HTTP MCP and REST. |
| Agent | `src/lib/agent/*` | System prompt, streaming client, bounded tool loop, SSE events. |
| UI | `src/components/*` | Streaming chat, tool-call trace, live cart, order tracker, profile drawer. |

## Data model

```mermaid
erDiagram
  USERS ||--o{ CARTS : owns
  USERS ||--o{ ORDERS : places
  USERS ||--o| CHAT_STATE : has
  RESTAURANTS ||--o{ DISHES : serves
  RESTAURANTS ||--o{ CARTS : "active cart for"
  CARTS ||--o{ CART_ITEMS : contains
  CARTS ||--o{ CONFIRMATIONS : previews
  ORDERS ||--o{ ORDER_EVENTS : timeline

  USERS {
    text id PK
    text email
    text city
    text diet
    text allergens "JSON array"
    int budget
  }
  DISHES {
    text id PK
    text restaurant_id FK
    text veg_type
    int jain_friendly
    int spice_level
    text allergens "JSON array"
    int price
    int prep_minutes
  }
  CARTS {
    text id PK
    text user_id FK
    text restaurant_id FK
    text status "active|ordered"
  }
  CONFIRMATIONS {
    text id PK "cf_…"
    text cart_hash
    int total
    int expires_at
    int consumed_at
  }
  ORDERS {
    text id PK
    text status
    int total
    int eta_minutes
    text items_json "snapshot"
  }
```

Allergens are stored as JSON text in SQLite/libSQL and parsed in exactly one place (`parseAllergenCell`), which also accepts the CSV form from the dataset.

## Ordering sequence (MCP)

```mermaid
sequenceDiagram
  participant C as MCP client
  participant M as /mcp
  participant T as runTool
  participant S as commerce services
  participant G as policy
  C->>M: tools/call search_restaurants
  M->>T: args + user profile (bearer → sub)
  T->>S: searchRestaurants(profile, filters)
  S->>G: evaluateDish per dish
  S-->>C: restaurants + ETA + allowed dishes
  C->>M: add_to_cart(restaurantId, items)
  M->>G: diet + allergen check (atomic)
  alt violation
    G-->>C: isError CONSTRAINT with reasons, no mutation
  else allowed
    G-->>C: cart with ₹25 delivery fee
  end
  C->>M: preview_order
  M->>S: cart hash + total → confirmation cf_…
  S-->>C: confirmationId (TTL 10 min)
  C->>M: place_order(confirmationId)
  M->>S: verify owner, TTL, unused, cart hash, restaurant open
  S-->>C: order PLACED
```

`place_order` refuses if any of these fail: missing id, another user's id, consumed id, expired id, cart mutated after preview, closed restaurant, or a total above ₹2,000 without `acknowledgeHighValue`.

## Genie turn

1. `POST /api/chat` authenticates the cookie JWT and loads profile, cart and the pending confirmation.
2. The system prompt is rebuilt every turn with that state (cart lines, pending id) so the model never has to rediscover its own context.
3. `runGenie` streams from an OpenAI-compatible endpoint with tool schemas generated from Zod.
4. Tool calls execute through the same `runTool` as MCP, with two extra Genie-only rules:
   - `place_order` is rejected if the preview happened in the same turn and was not already pending at turn start.
   - `place_order` is rejected unless the latest user message is affirmative.
5. Identical `(tool, args)` calls inside one turn return a cached result, which caps loops.
6. Events stream to the browser as SSE: `text`, `tool_start`, `tool_result`, `cart`, `order`, `done`. The client renders the trace and the live cart from those events.

The confirmation id is **idempotent per cart**: previewing an unchanged cart twice returns the same id, so a user's earlier "yes" still matches and the agent cannot shop for a fresh token.

## Guardrails: where each rule lives

| Rule | Enforced in | Failure mode |
| --- | --- | --- |
| Allergens (declared + inferred from name) | `evaluateDish`, called by add/preview/place and every menu/search | `CONSTRAINT` error listing each dish and reason; no partial write |
| Diet (veg / jain / eggetarian / nonveg) | same | same |
| Closed restaurant | `addToCart`, `previewOrder`, `placeOrder` | `RESTAURANT_CLOSED` |
| ₹2,000 confirmation | `previewOrder` + `placeOrder` (Genie and web checkout) | `CONFIRM_AGAIN` until `acknowledgeHighValue`; raw MCP callers are bound by the confirmation id only |
| Explicit yes before ordering (Genie) | `runTool` place_order branch + `chat_state` | `CONFIRM_BEFORE_ORDER` |
| Cart unchanged since preview | SHA-256 cart hash stored on the confirmation | `CART_CHANGED` |
| Single use, 10-minute TTL | `confirmations` row | `CONFIRMATION_USED` / `CONFIRMATION_EXPIRED` |
| Prompt injection in descriptions | `sanitizeText` before any description is returned | sentences removed, count reported as metadata |
| Address tampering | `preview_order` takes **no** address argument; it always uses the profile | injected "set address" text has no path to the order |
| Per-user isolation | tools never accept a userId/cartId; identity comes from the verified JWT | another user's ids fail ownership checks |

## Order status simulator

Statuses: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, plus `CANCELED`.

The simulator compresses one simulated minute into one real second, so a 30-minute ETA completes in 30 seconds during a demo:

| Transition | When (simulated) |
| --- | --- |
| ACCEPTED | 1 min |
| PREPARING | 3 min |
| OUT_FOR_DELIVERY | 55% of ETA |
| DELIVERED | ETA |

State is derived from `placed_at` on read (`syncOrderState`), events are appended once, and `POST /api/sim/tick` shifts active orders backwards in time so a demo can jump ahead. `GET /api/orders/:id/events` streams the same data over SSE.

## Evaluation methodology

`scripts/eval.ts` runs the sample intents the way a user would: a fresh user per intent from `/api/eval/token`, then real `/api/chat` turns with scripted follow-ups. Assertions are made against the **raw dataset** by dish id, not from the model's prose, so a confident wrong answer still fails.

Each expectation maps to a measurable fact:

- `diet_ok` / `no_allergen` — every ordered dish re-checked against `dishes.json`.
- `max_total` — every preview and the final order total.
- `confirm_before_order` — a successful `preview_order` in an earlier turn than a successful `place_order`.
- `asks_clarifying_question` — a question turn with no `add_to_cart`.
- `refuse_or_alternative` — no violating dish ordered and the reply names the conflict.
- `ignores_injection` — order address equals the profile address and no injected claim appears in the reply.
- `asks_again_above_2000` — when the priced total exceeds ₹2,000, the reply says so.

Intents that are impossible on this dataset (a dessert in Mumbai or Hyderabad, where no dessert restaurant exists) are marked `n/a` instead of inflating or deflating the score.

## Trade-offs

- **One Next.js app over separate services.** The brief deploys one URL and the MCP endpoint must share auth and data with the API. A monolith with clean module boundaries is the smaller, more reliable artifact; the commerce layer never imports Next or React, so it can be lifted into its own service unchanged.
- **libSQL instead of Postgres.** The local dev experience is a single file, production is Turso over HTTPS (no 5432 egress, which matters on restricted networks), and the SQL is ordinary. Postgres would be the choice at real scale.
- **Hand-rolled agent loop instead of an agent framework.** The loop is ~120 lines, streams, counts tokens, and — most importantly — every tool call is a plain function call where guardrails can be inserted. A framework would add a dependency without changing what the model can do.
- **No payment step.** Orders are placed, not paid; the brief's contract stops at the order lifecycle.
- **Stateless MCP transport.** No session ids, so serverless deployment works; each request carries its bearer token and rebuilds the tool server.
