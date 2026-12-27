import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import type { Dish, Restaurant, UserProfile } from "../services/guardrails.js";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface CartItem {
  dish_id: string;
  name: string;
  unit_price: number;
  qty: number;
  prep_minutes: number;
}

export interface Cart {
  user_id: string;
  restaurant_id: string | null;
  items: CartItem[];
}

export interface Confirmation {
  id: string;
  user_id: string;
  cart_hash: string;
  total: number;
  requires_high_value_ack: boolean;
  expires_at: number;
  used_at: number | null;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  eta_min: number;
  status: OrderStatus;
  history: { status: OrderStatus; at: string }[];
  created_at: string;
}

export const db = {
  users: new Map<string, UserProfile>(),
  tokens: new Map<string, string>(),
  restaurants: new Map<string, Restaurant>(),
  dishes: new Map<string, Dish>(),
  carts: new Map<string, Cart>(),
  confirmations: new Map<string, Confirmation>(),
  orders: new Map<string, Order>(),
};

export function hashCart(cart: Cart, total: number): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ restaurant_id: cart.restaurant_id, items: cart.items, total }))
    .digest("hex");
}

export function getOrCreateCart(userId: string): Cart {
  let cart = db.carts.get(userId);
  if (!cart) {
    cart = { user_id: userId, restaurant_id: null, items: [] };
    db.carts.set(userId, cart);
  }
  return cart;
}

export function computeCartTotals(cart: Cart) {
  const subtotal = cart.items.reduce((sum, i) => sum + i.unit_price * i.qty, 0);
  const delivery_fee = subtotal === 0 ? 0 : subtotal >= 500 ? 0 : 40;
  const gst = Math.round(subtotal * 0.05);
  return { subtotal, delivery_fee, gst, total: subtotal + delivery_fee + gst };
}

export function seedFromDataset(dataDir = path.resolve(process.cwd(), "data")) {
  const restFile = path.join(dataDir, "restaurants.json");
  const dishFile = path.join(dataDir, "dishes.json");
  if (!fs.existsSync(restFile) || !fs.existsSync(dishFile)) {
    console.warn(`[seed] Missing ${restFile} or ${dishFile}`);
    return;
  }
  const restaurants: Restaurant[] = JSON.parse(fs.readFileSync(restFile, "utf-8"));
  const dishes: Dish[] = JSON.parse(fs.readFileSync(dishFile, "utf-8"));
  for (const r of restaurants) db.restaurants.set(r.id, r);
  for (const d of dishes) db.dishes.set(d.id, d);
  console.log(`[seed] Loaded ${db.restaurants.size} restaurants and ${db.dishes.size} dishes.`);
}

const CITY_COORDS: Record<string, [number, number]> = {
  bengaluru: [12.9716, 77.5946],
  bangalore: [12.9716, 77.5946],
  hyderabad: [17.385, 78.4867],
  mumbai: [19.076, 72.8777],
  delhi: [28.6139, 77.209],
  chennai: [13.0827, 80.2707],
  pune: [18.5204, 73.8567],
};

export function createEvalUser(input: {
  diet: UserProfile["diet"];
  allergens: string[];
  city: string;
  budget: number;
}): { token: string; user: UserProfile } {
  const id = `usr_${uuidv4().slice(0, 8)}`;
  const [lat, lng] = CITY_COORDS[input.city.toLowerCase()] ?? [12.9716, 77.5946];
  const user: UserProfile = {
    id,
    email: `${id}@eval.twiggy.local`,
    diet: input.diet,
    allergens: input.allergens ?? [],
    city: input.city,
    address: `Default Eval Address, ${input.city}`,
    lat,
    lng,
    default_budget: input.budget ?? 500,
  };
  const token = `twg_${crypto.randomBytes(24).toString("hex")}`;
  db.users.set(id, user);
  db.tokens.set(token, id);
  return { token, user };
}

export function startOrderSimulator(orderId: string, intervalMs = 10_000) {
  const sequence: OrderStatus[] = ["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
  let idx = 0;
  const timer = setInterval(() => {
    const order = db.orders.get(orderId);
    if (!order || order.status === "CANCELLED" || idx >= sequence.length) {
      clearInterval(timer);
      return;
    }
    const next = sequence[idx++];
    order.status = next;
    order.history.push({ status: next, at: new Date().toISOString() });
  }, intervalMs);
}