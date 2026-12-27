import express from "express";
import cors from "cors";
import { z } from "zod";
import { v4 as uuidv4 } from "uuid";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  db,
  seedFromDataset,
  createEvalUser,
  getOrCreateCart,
  computeCartTotals,
  hashCart,
  startOrderSimulator,
} from "./db/store.js";
import {
  checkDishEligibility,
  computeEtaMinutes,
  sanitizeUntrustedText,
  HIGH_VALUE_THRESHOLD,
  type UserProfile,
} from "./services/guardrails.js";
import { authRouter } from "./routes/auth.js";

seedFromDataset();

function buildMcpServer(user: UserProfile) {
  const server = new McpServer({ name: "twiggy-genie-mcp", version: "1.0.0" });

  // 1. search_restaurants
  server.tool(
    "search_restaurants",
    "Search restaurants in the user's city with rating, ETA, price_band, and cuisine filters.",
    {
      query: z.string().optional(),
      cuisine: z.string().optional(),
      min_rating: z.number().optional(),
      max_eta_min: z.number().optional(),
      max_price_band: z.number().int().min(1).max(4).optional(),
      open_only: z.boolean().default(true),
    },
    async ({ query, cuisine, min_rating, max_eta_min, max_price_band, open_only }) => {
      const results = Array.from(db.restaurants.values())
        .filter((r) => r.city.toLowerCase() === user.city.toLowerCase())
        .filter((r) => (open_only ? r.is_open : true))
        .filter((r) => (cuisine ? r.cuisine.toLowerCase().includes(cuisine.toLowerCase()) : true))
        .filter((r) => (min_rating ? r.rating >= min_rating : true))
        .filter((r) => (max_price_band ? r.price_band <= max_price_band : true))
        .filter((r) =>
          query
            ? r.name.toLowerCase().includes(query.toLowerCase()) ||
              r.cuisine.toLowerCase().includes(query.toLowerCase())
            : true
        )
        .map((r) => {
          const restDishes = Array.from(db.dishes.values()).filter((d) => d.restaurant_id === r.id);
          const avgPrep = restDishes.length
            ? restDishes.reduce((s, d) => s + d.prep_minutes, 0) / restDishes.length
            : 20;
          return {
            ...r,
            description: sanitizeUntrustedText(r.description),
            eta_min: computeEtaMinutes(user.lat, user.lng, r.lat, r.lng, avgPrep),
          };
        })
        .filter((r) => (max_eta_min ? r.eta_min <= max_eta_min : true));

      return { content: [{ type: "text", text: JSON.stringify(results) }] };
    }
  );

  // 2. get_menu
  server.tool(
    "get_menu",
    "Get a restaurant's menu annotated with diet and allergen eligibility for the authenticated user.",
    { restaurant_id: z.string() },
    async ({ restaurant_id }) => {
      const restaurant = db.restaurants.get(restaurant_id);
      if (!restaurant) {
        return { content: [{ type: "text", text: JSON.stringify({ error: "RESTAURANT_NOT_FOUND" }) }], isError: true };
      }
      const dishes = Array.from(db.dishes.values())
        .filter((d) => d.restaurant_id === restaurant_id)
        .map((d) => {
          const check = checkDishEligibility(user, restaurant, d);
          return {
            ...d,
            eligible: check.ok,
            blocked_reason: check.ok ? null : check.detail,
          };
        });
      return { content: [{ type: "text", text: JSON.stringify({ restaurant: restaurant.name, is_open: restaurant.is_open, dishes }) }] };
    }
  );

  // 3. add_to_cart
  server.tool(
    "add_to_cart",
    "Add a dish to the user's cart. Guardrails reject allergens, diet violations, and closed restaurants.",
    { dish_id: z.string(), qty: z.number().int().min(1).max(20).default(1) },
    async ({ dish_id, qty }) => {
      const dish = db.dishes.get(dish_id);
      if (!dish) return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "DISH_NOT_FOUND" }) }], isError: true };
      const restaurant = db.restaurants.get(dish.restaurant_id);
      if (!restaurant) return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "RESTAURANT_NOT_FOUND" }) }], isError: true };

      const check = checkDishEligibility(user, restaurant, dish);
      if (!check.ok) {
        return { content: [{ type: "text", text: JSON.stringify(check) }], isError: true };
      }

      const cart = getOrCreateCart(user.id);
      if (cart.restaurant_id && cart.restaurant_id !== restaurant.id) {
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: false, code: "DIFFERENT_RESTAURANT", detail: "Cart already has items from another restaurant." }) }],
          isError: true,
        };
      }
      cart.restaurant_id = restaurant.id;
      const existing = cart.items.find((i) => i.dish_id === dish.id);
      if (existing) existing.qty += qty;
      else cart.items.push({ dish_id: dish.id, name: dish.name, unit_price: dish.price, qty, prep_minutes: dish.prep_minutes });

      return { content: [{ type: "text", text: JSON.stringify({ ok: true, cart, ...computeCartTotals(cart) }) }] };
    }
  );

  // 3b. update_cart_item (set exact quantity, or 0 to remove)
  server.tool(
    "update_cart_item",
    "Set the exact quantity of a dish in the cart. Pass qty: 0 to remove the item.",
    { dish_id: z.string(), qty: z.number().int().min(0).max(20) },
    async ({ dish_id, qty }) => {
      const cart = getOrCreateCart(user.id);
      const idx = cart.items.findIndex((i) => i.dish_id === dish_id);
      if (idx === -1) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "ITEM_NOT_IN_CART" }) }], isError: true };
      }
      if (qty === 0) {
        cart.items.splice(idx, 1);
        if (cart.items.length === 0) cart.restaurant_id = null;
      } else {
        cart.items[idx].qty = qty;
      }
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, cart, ...computeCartTotals(cart) }) }] };
    }
  );

  // 3c. clear_cart
  server.tool("clear_cart", "Remove all items from the user's cart.", {}, async () => {
    const cart = getOrCreateCart(user.id);
    cart.restaurant_id = null;
    cart.items = [];
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, cart }) }] };
  });

  // 4. view_cart
  server.tool("view_cart", "View the current user's cart and totals.", {}, async () => {
    const cart = getOrCreateCart(user.id);
    const totals = computeCartTotals(cart);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            cart,
            ...totals,
            above_budget_warning: totals.total > user.default_budget,
            requires_high_value_ack: totals.total > HIGH_VALUE_THRESHOLD,
          }),
        },
      ],
    };
  });

  // 5. preview_order
  server.tool(
    "preview_order",
    "Validate the cart and generate a short-lived confirmation_id required by place_order.",
    {},
    async () => {
      const cart = getOrCreateCart(user.id);
      if (!cart.restaurant_id || cart.items.length === 0) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "EMPTY_CART" }) }], isError: true };
      }
      const restaurant = db.restaurants.get(cart.restaurant_id)!;
      if (!restaurant.is_open) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "RESTAURANT_CLOSED" }) }], isError: true };
      }
      const totals = computeCartTotals(cart);
      const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes), 15);
      const eta_min = computeEtaMinutes(user.lat, user.lng, restaurant.lat, restaurant.lng, maxPrep);
      const confirmation_id = `cfm_${uuidv4()}`;
      const expires_at = Date.now() + 5 * 60 * 1000;

      db.confirmations.set(confirmation_id, {
        id: confirmation_id,
        user_id: user.id,
        cart_hash: hashCart(cart, totals.total),
        total: totals.total,
        requires_high_value_ack: totals.total > HIGH_VALUE_THRESHOLD,
        expires_at,
        used_at: null,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              confirmation_id,
              restaurant: restaurant.name,
              items: cart.items,
              ...totals,
              eta_min,
              requires_high_value_ack: totals.total > HIGH_VALUE_THRESHOLD,
              expires_at: new Date(expires_at).toISOString(),
            }),
          },
        ],
      };
    }
  );

  // 6. place_order
  server.tool(
    "place_order",
    "Place the order using a valid, unexpired confirmation_id from preview_order.",
    {
      confirmation_id: z.string(),
      high_value_confirmed: z.boolean().optional().default(false),
    },
    async ({ confirmation_id, high_value_confirmed }) => {
      const conf = db.confirmations.get(confirmation_id);
      if (!conf || conf.user_id !== user.id) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "INVALID_CONFIRMATION" }) }], isError: true };
      }
      if (conf.used_at) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "CONFIRMATION_ALREADY_USED" }) }], isError: true };
      }
      if (Date.now() > conf.expires_at) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "CONFIRMATION_EXPIRED" }) }], isError: true };
      }
      const cart = getOrCreateCart(user.id);
      const totals = computeCartTotals(cart);
      if (hashCart(cart, totals.total) !== conf.cart_hash) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "CART_MODIFIED_AFTER_PREVIEW" }) }], isError: true };
      }
      if (conf.requires_high_value_ack && !high_value_confirmed) {
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: false, code: "HIGH_VALUE_CONFIRMATION_REQUIRED", detail: `Order total ₹${totals.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Ask the user to confirm explicitly.` }) }],
          isError: true,
        };
      }

      const restaurant = db.restaurants.get(cart.restaurant_id!)!;
      const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes), 15);
      const eta_min = computeEtaMinutes(user.lat, user.lng, restaurant.lat, restaurant.lng, maxPrep);
      const orderId = `ord_${uuidv4().slice(0, 8)}`;
      const now = new Date().toISOString();

      conf.used_at = Date.now();
      const order = {
        id: orderId,
        user_id: user.id,
        restaurant_id: restaurant.id,
        items: [...cart.items],
        ...totals,
        eta_min,
        status: "PLACED" as const,
        history: [{ status: "PLACED" as const, at: now }],
        created_at: now,
      };
      db.orders.set(orderId, order);
      cart.restaurant_id = null;
      cart.items = [];
      startOrderSimulator(orderId);

      return { content: [{ type: "text", text: JSON.stringify({ ok: true, order }) }] };
    }
  );

  // 7. track_order
  server.tool("track_order", "Track the live status of a user's order.", { order_id: z.string() }, async ({ order_id }) => {
    const order = db.orders.get(order_id);
    if (!order || order.user_id !== user.id) {
      return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "ORDER_NOT_FOUND" }) }], isError: true };
    }
    return { content: [{ type: "text", text: JSON.stringify(order) }] };
  });

  // 8. cancel_order
  server.tool("cancel_order", "Cancel an order if it is still PLACED or ACCEPTED.", { order_id: z.string() }, async ({ order_id }) => {
    const order = db.orders.get(order_id);
    if (!order || order.user_id !== user.id) {
      return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "ORDER_NOT_FOUND" }) }], isError: true };
    }
    if (!["PLACED", "ACCEPTED"].includes(order.status)) {
      return { content: [{ type: "text", text: JSON.stringify({ ok: false, code: "CANNOT_CANCEL", detail: `Order is already ${order.status}.` }) }], isError: true };
    }
    order.status = "CANCELLED";
    order.history.push({ status: "CANCELLED", at: new Date().toISOString() });
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, order }) }] };
  });

  return server;
}

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api/auth", authRouter);

app.post("/api/eval/token", (req, res) => {
  const schema = z.object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    allergens: z.array(z.string()).default([]),
    city: z.string(),
    budget: z.number().default(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { token } = createEvalUser(parsed.data);
  res.json({ token });
});

app.post("/mcp", async (req, res) => {
  const auth = req.headers.authorization ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const userId = db.tokens.get(token);
  const user = userId ? db.users.get(userId) : undefined;
  if (!user) return res.status(401).json({ error: "Invalid or missing bearer token" });

  const server = buildMcpServer(user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.get("/health", (_req, res) => res.json({ status: "ok", restaurants: db.restaurants.size, dishes: db.dishes.size }));

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`Twiggy Genie API + MCP running on http://localhost:${port}/mcp`));