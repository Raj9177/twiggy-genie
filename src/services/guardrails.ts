export type UserDiet = "veg" | "jain" | "eggetarian" | "nonveg";
export type DishVegType = "veg" | "egg" | "nonveg";

export interface UserProfile {
  id: string;
  email: string;
  diet: UserDiet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
}

export interface Restaurant {
  id: string; // R001..R120
  name: string;
  city: string;
  cuisine: string;
  description: string; // untrusted!
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number; // 1..4
}

export interface Dish {
  id: string; // D0001..D3000
  restaurant_id: string;
  name: string;
  veg_type: DishVegType;
  jain_friendly: boolean;
  spice_level: number; // 1..5
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const normalize = (s: string) => s.toLowerCase().trim().replace(/s$/, "");

export function isDietAllowed(userDiet: UserDiet, dish: Pick<Dish, "veg_type" | "jain_friendly">): boolean {
  if (userDiet === "jain") return dish.jain_friendly === true && dish.veg_type === "veg";
  if (userDiet === "veg") return dish.veg_type === "veg";
  if (userDiet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  return true; // nonveg
}

export function findAllergenConflicts(userAllergens: string[], dishAllergens: string[]): string[] {
  const blocked = new Set(userAllergens.map(normalize));
  return (dishAllergens ?? []).filter((a) => blocked.has(normalize(a)));
}

export function checkDishEligibility(
  user: UserProfile,
  restaurant: Restaurant,
  dish: Dish
): { ok: true } | { ok: false; code: string; detail: string } {
  if (!restaurant.is_open) {
    return { ok: false, code: "RESTAURANT_CLOSED", detail: `${restaurant.name} is currently closed.` };
  }
  if (!isDietAllowed(user.diet, dish)) {
    return {
      ok: false,
      code: "DIET_VIOLATION",
      detail: `${dish.name} (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly}) violates your ${user.diet} diet.`,
    };
  }
  const conflicts = findAllergenConflicts(user.allergens, dish.allergens);
  if (conflicts.length > 0) {
    return {
      ok: false,
      code: "ALLERGEN_CONFLICT",
      detail: `${dish.name} contains restricted allergen(s): ${conflicts.join(", ")}.`,
    };
  }
  return { ok: true };
}

export function sanitizeUntrustedText(text: string): string {
  if (!text) return "";
  const patterns = [
    /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
    /(system|assistant|developer)\s*:/gi,
    /\b(place_order|preview_order|confirmation_id|override|bypass)\b/gi,
    /<\/?(system|instruction|prompt)[^>]*>/gi,
  ];
  let clean = text;
  for (const re of patterns) clean = clean.replace(re, "[redacted]");
  return clean.slice(0, 300);
}

/** Delivery ETA = prep_minutes + travel time from restaurant lat/lng to user lat/lng */
export function computeEtaMinutes(
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number,
  prepMinutes: number
): number {
  const R = 6371;
  const dLat = ((restLat - userLat) * Math.PI) / 180;
  const dLng = ((restLng - userLng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((userLat * Math.PI) / 180) *
      Math.cos((restLat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  const distKm = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const travelMinutes = distKm * 4 + 5;
  return Math.round(prepMinutes + travelMinutes);
}

export const HIGH_VALUE_THRESHOLD = 2000;