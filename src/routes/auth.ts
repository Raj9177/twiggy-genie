import { Router } from "express";
import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { z } from "zod";
import { db } from "../db/store.js";
import type { UserProfile } from "../services/guardrails.js";

export const authRouter = Router();

const passwords = new Map<string, string>();
const emailToUserId = new Map<string, string>();

const hashPassword = (pw: string) =>
  crypto.createHash("sha256").update(pw).digest("hex");

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().default("Bengaluru"),
  address: z.string().default("Default Address"),
  default_budget: z.number().default(500),
});

authRouter.post("/signup", (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { email, password, ...profile } = parsed.data;
  if (emailToUserId.has(email)) return res.status(409).json({ error: "Email already exists" });

  const id = `usr_${uuidv4().slice(0, 8)}`;
  const user: UserProfile = { id, email, lat: 12.9716, lng: 77.5946, ...profile };
  const token = `twg_${crypto.randomBytes(24).toString("hex")}`;

  db.users.set(id, user);
  db.tokens.set(token, id);
  passwords.set(email, hashPassword(password));
  emailToUserId.set(email, id);

  res.status(201).json({ token, user });
});

authRouter.post("/login", (req, res) => {
  const { email, password } = req.body ?? {};
  const userId = emailToUserId.get(email);
  if (!userId || passwords.get(email) !== hashPassword(password ?? "")) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  const token = `twg_${crypto.randomBytes(24).toString("hex")}`;
  db.tokens.set(token, userId);
  res.json({ token, user: db.users.get(userId) });
});