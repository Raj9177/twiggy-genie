# Twiggy Genie

An AI-powered food ordering platform built with a TypeScript/Express Commerce API, a Streamable HTTP MCP server, deterministic server-side safety guardrails, and a Next.js streaming Genie chat agent.

## Features
- **Auth & Profiles (M1):** User signup/login, session tokens, and `POST /api/eval/token` for automated evaluation with per-user cart/order isolation.
- **Commerce API (M2):** Seeded with 120 restaurants and 3,000 dishes, dynamic ETA calculation, closed-restaurant blocking, and order status progression.
- **MCP Server (M3):** Streamable HTTP endpoint at `/mcp` with bearer authentication and 10 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `update_cart_item`, `clear_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `get_profile`).
- **Genie Web App (M4):** Next.js + Vercel AI SDK (`gemini-3.5-flash-lite`) streaming chat with visible tool calls, multi-turn cart editing, and mandatory preview-before-order confirmation.
- **Server-Side Guardrails (M5):** Enforced in `src/services/guardrails.ts`—dietary & allergen blocking, closed-restaurant rejection, `confirmation_id` validation, high-value (>₹2,000) confirmation, and prompt-injection sanitization.
- **Automated Evals (M6):** `evals/run_evals.ts` runs 25 intents end-to-end against `/api/eval/token` and `/mcp`.

## Local Setup

### 1. Start the Commerce API + MCP Server
```bash
npm install
npx tsx src/server.ts
```
Runs on `http://localhost:3001` (MCP endpoint: `http://localhost:3001/mcp`).

### 2. Start the Genie Web App
```bash
cd web
npm install
```
Create `web/.env.local`:
```env
GOOGLE_GENERATIVE_AI_API_KEY=your_gemini_api_key
MCP_SERVER_URL=http://localhost:3001/mcp
```
Then run:
```bash
npm run dev
```
Open `http://localhost:3000` and click **Start Demo Session**.

## Evaluator Token Endpoint
```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```
Returns `{ "token": "twg_..." }` to pass as `Authorization: Bearer <token>` to `/mcp`.

## Evaluation Results (M6)
Run `npx tsx evals/run_evals.ts` with `GOOGLE_GENERATIVE_AI_API_KEY` set:

| Metric | Value |
|---|---|
| Intents Run | 25 |
| Task Success | 25/25 (100%) |
| Constraint Violations | 0 |
| Avg Tool Calls | 4.72 |
| Avg Latency | 5313 ms |
| Est. Cost | $0.0905 |

## Live URLs
- **Genie Web App:** https://twiggy-genie-gilt-alpha.vercel.app
- **API Base URL (`POST /api/eval/token`):** `https://twiggy-genie-tjwa.onrender.com`
- **MCP Endpoint (`POST` with `Authorization: Bearer <token>`):** `https://twiggy-genie-tjwa.onrender.com/mcp`
