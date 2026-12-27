# Twiggy Genie — Architecture

## System Overview
```text
Browser (Next.js / React)
   │  POST /api/chat (streaming UI messages + bearer token)
   ▼
Next.js API Route (web/app/api/chat/route.ts)
   │  Vercel AI SDK (gemini-3.5-flash-lite) + MCP Client
   │  Streamable HTTP + Authorization: Bearer <token>
   ▼
Express Commerce API + MCP Server (src/server.ts, port 3001)
   ├── src/routes/auth.ts         (signup, login, /api/eval/token)
   ├── src/services/guardrails.ts (diet, allergen, budget, confirmation, sanitization)
   └── src/db/store.ts            (in-memory store seeded from data/*.json)
```

## Key Design Decisions
1. **Deterministic Guardrails in Code (`src/services/guardrails.ts`):** Safety rules are never left to the LLM prompt alone. Every cart mutation checks diet compatibility, allergen overlap, restaurant open/closed status, and single-restaurant cart integrity on the server.
2. **Two-Step Order Confirmation:** `preview_order` generates a server-side `confirmation_id` tied to the current cart snapshot. `place_order` rejects any call without a valid `confirmation_id` (and requires `high_value_confirmed: true` if total exceeds ₹2,000).
3. **Prompt Injection Defense:** Restaurant and dish descriptions are sanitized before being returned to the LLM, and the system prompt explicitly treats catalog text as untrusted data.
4. **Per-User Isolation:** Every bearer token maps to an isolated user profile, cart, and order history.

## Failure Caught During Testing & Fix
- **Issue:** During multi-turn testing (*"make it two"* after adding 1 item), `add_to_cart` accumulated quantities (`1 + 2 = 3`) and Genie had no tool to set an exact quantity or clear the cart, causing repeated retries to inflate the cart to 7 items.
- **Fix:** Added `update_cart_item(dish_id, qty)` (with `qty: 0` removing the item) and `clear_cart()` to the MCP server so multi-turn edits are exact and idempotent.