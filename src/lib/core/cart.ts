import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cartItems, carts, dishes, restaurants } from "@/lib/db/schema";
import { travelMinutes } from "@/lib/geo";
import { asBool, evaluateDish, isAffirmative } from "@/lib/policy";
import type { CartView, Profile } from "@/lib/types";
import { AppError } from "./errors";
import { DELIVERY_FEE } from "./catalog";

export interface AddItemInput {
  dishId: string;
  qty?: number;
  notes?: string;
}

export async function getActiveCart(userId: string) {
  const rows = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "active")))
    .limit(1);
  return rows.length ? rows[0] : null;
}

export async function getCartItems(cartId: string) {
  return db.select().from(cartItems).where(eq(cartItems.cartId, cartId));
}

async function ensureCart(userId: string, restaurantId: string) {
  const existing = await getActiveCart(userId);
  if (existing) return existing;
  const now = Date.now();
  const id = `cart_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
  await db.insert(carts).values({ id, userId, restaurantId, status: "active", createdAt: now, updatedAt: now }).run();
  return { id, userId, restaurantId, status: "active", createdAt: now, updatedAt: now };
}

export async function cartView(profile: Profile): Promise<CartView> {
  const cart = await getActiveCart(profile.id);
  const empty: CartView = {
    cartId: null,
    restaurantId: null,
    restaurantName: null,
    restaurantOpen: false,
    items: [],
    itemCount: 0,
    subtotal: 0,
    deliveryFee: 0,
    total: 0,
    etaMinutes: null,
    warnings: [],
  };
  if (!cart) return empty;

  const items = await getCartItems(cart.id);
  if (items.length === 0) return { ...empty, cartId: cart.id, restaurantId: cart.restaurantId };

  const restRows = cart.restaurantId
    ? await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId)).limit(1)
    : [];
  const rest = restRows[0];
  const dishRows = await db.select().from(dishes).where(eq(dishes.restaurantId, cart.restaurantId ?? ""));
  const dishMap = new Map(dishRows.map((d) => [d.id, d]));

  const warnings: string[] = [];
  if (rest && !asBool(rest.isOpen)) warnings.push(`${rest.name} is closed right now — this cart cannot be ordered.`);

  let subtotal = 0;
  let prep = 0;
  const views = items.map((it) => {
    const d = dishMap.get(it.dishId);
    const lineTotal = it.unitPrice * it.qty;
    subtotal += lineTotal;
    if (d) prep = Math.max(prep, d.prepMinutes);
    return {
      dishId: it.dishId,
      name: d?.name ?? "Unknown dish",
      qty: it.qty,
      unitPrice: it.unitPrice,
      lineTotal,
      vegType: d?.vegType ?? "veg",
      spiceLevel: d?.spiceLevel ?? 0,
      prepMinutes: d?.prepMinutes ?? 0,
    };
  });

  if (rest) {
    for (const d of dishRows) {
      const inCart = items.find((i) => i.dishId === d.id);
      if (!inCart) continue;
      const ev = evaluateDish({ ...d, jainFriendly: asBool(d.jainFriendly) }, profile);
      if (!ev.allowed) warnings.push(`${d.name} conflicts with your profile: ${ev.violations.join("; ")}.`);
    }
  }

  if (subtotal > profile.budget) {
    warnings.push(`Cart total ₹${subtotal} is above your usual budget of ₹${profile.budget}.`);
  }

  const eta = rest ? prep + travelMinutes(rest.lat, rest.lng, profile.lat, profile.lng) : null;
  const total = subtotal + (items.length ? DELIVERY_FEE : 0);

  return {
    cartId: cart.id,
    restaurantId: cart.restaurantId,
    restaurantName: rest?.name ?? null,
    restaurantOpen: rest ? asBool(rest.isOpen) : false,
    items: views,
    itemCount: views.reduce((n, v) => n + v.qty, 0),
    subtotal,
    deliveryFee: items.length ? DELIVERY_FEE : 0,
    total,
    etaMinutes: eta,
    warnings,
  };
}

export interface AddToCartResult {
  cart: CartView;
  added: { dishId: string; name: string; qty: number }[];
  replacedCart: boolean;
}

export async function addToCart(
  profile: Profile,
  restaurantId: string,
  items: AddItemInput[],
  replaceExisting = false,
): Promise<AddToCartResult> {
  if (!Array.isArray(items) || items.length === 0) throw new AppError("BAD_REQUEST", "Add at least one dish");
  if (items.length > 20) throw new AppError("BAD_REQUEST", "Too many distinct dishes in one call (max 20)");

  const restRows = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (restRows.length === 0) throw new AppError("NOT_FOUND", `No restaurant with id ${restaurantId}`);
  const rest = restRows[0];
  if (!asBool(rest.isOpen)) {
    throw new AppError("RESTAURANT_CLOSED", `${rest.name} is closed and cannot take orders right now`, {
      hint: "Offer the user an open alternative instead.",
      details: { restaurantId, isOpen: false },
    });
  }

  const cart = await getActiveCart(profile.id);
  if (cart?.restaurantId && cart.restaurantId !== restaurantId && !replaceExisting) {
    const currentRows = await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId)).limit(1);
    throw new AppError(
      "CART_CONFLICT",
      `Your cart already has items from ${currentRows[0]?.name ?? "another restaurant"}. Ask the user before replacing that cart.`,
      {
        hint: "Call add_to_cart again with replaceExisting=true only after the user agrees.",
        details: { currentRestaurantId: cart.restaurantId, requestedRestaurantId: restaurantId },
      },
    );
  }

  const dishRows = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId));
  const dishMap = new Map(dishRows.map((d) => [d.id, d]));

  const violations: { dishId: string; name: string; reasons: string[] }[] = [];
  const normalized: AddItemInput[] = [];
  for (const it of items) {
    const d = dishMap.get(it.dishId);
    if (!d) {
      violations.push({ dishId: it.dishId, name: it.dishId, reasons: [`not on ${rest.name}'s menu`] });
      continue;
    }
    const qty = Math.max(1, Math.min(20, Math.trunc(it.qty ?? 1)));
    const ev = evaluateDish({ ...d, jainFriendly: asBool(d.jainFriendly) }, profile);
    if (!ev.allowed) {
      violations.push({ dishId: d.id, name: d.name, reasons: ev.violations });
      continue;
    }
    normalized.push({ dishId: d.id, qty, notes: it.notes?.slice(0, 200) });
  }

  if (violations.length > 0) {
    throw new AppError("CONSTRAINT", "Refused: some dishes break this user's diet or allergy profile", {
      details: { violations },
      hint: "Do not retry the same dish. Suggest an allowed alternative from get_menu.",
    });
  }

  let targetCart = cart;
  if (!targetCart || targetCart.restaurantId !== restaurantId || replaceExisting) {
    if (targetCart) {
      await db.delete(cartItems).where(eq(cartItems.cartId, targetCart.id)).run();
      await db
        .update(carts)
        .set({ restaurantId, updatedAt: Date.now() })
        .where(eq(carts.id, targetCart.id))
        .run();
    } else {
      targetCart = await ensureCart(profile.id, restaurantId);
    }
  }

  const existingItems = await getCartItems(targetCart.id);
  const byDish = new Map(existingItems.map((i) => [i.dishId, i]));
  const added: AddToCartResult["added"] = [];

  for (const it of normalized) {
    const d = dishMap.get(it.dishId)!;
    const qty = it.qty ?? 1;
    const prev = byDish.get(it.dishId);
    if (prev) {
      const nextQty = Math.min(20, prev.qty + qty);
      await db.update(cartItems).set({ qty: nextQty, notes: it.notes ?? prev.notes }).where(eq(cartItems.id, prev.id)).run();
      added.push({ dishId: d.id, name: d.name, qty: nextQty });
    } else {
      await db
        .insert(cartItems)
        .values({
          id: `ci_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
          cartId: targetCart.id,
          dishId: d.id,
          qty,
          unitPrice: d.price,
          notes: it.notes ?? null,
        })
        .run();
      added.push({ dishId: d.id, name: d.name, qty });
    }
  }

  await db.update(carts).set({ updatedAt: Date.now() }).where(eq(carts.id, targetCart.id)).run();
  return { cart: await cartView(profile), added, replacedCart: Boolean(cart && cart.restaurantId !== restaurantId) };
}

export async function updateCartItem(profile: Profile, dishId: string, qty: number): Promise<CartView> {
  const cart = await getActiveCart(profile.id);
  if (!cart) throw new AppError("CART_EMPTY", "There is no active cart");
  const items = await getCartItems(cart.id);
  const item = items.find((i) => i.dishId === dishId);
  if (!item) throw new AppError("NOT_FOUND", `Dish ${dishId} is not in the cart`, { hint: "Call view_cart to see the current items." });

  if (qty <= 0) {
    await db.delete(cartItems).where(eq(cartItems.id, item.id)).run();
  } else {
    const dishRows = await db.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
    const dish = dishRows[0];
    if (dish) {
      const ev = evaluateDish({ ...dish, jainFriendly: asBool(dish.jainFriendly) }, profile);
      if (!ev.allowed) {
        throw new AppError("CONSTRAINT", `${dish.name} is not allowed for this profile`, { details: { violations: ev.violations } });
      }
    }
    await db.update(cartItems).set({ qty: Math.min(20, Math.trunc(qty)) }).where(eq(cartItems.id, item.id)).run();
  }

  const remaining = await getCartItems(cart.id);
  if (remaining.length === 0) {
    await db.delete(carts).where(eq(carts.id, cart.id)).run();
    return cartView(profile);
  }
  await db.update(carts).set({ updatedAt: Date.now() }).where(eq(carts.id, cart.id)).run();
  return cartView(profile);
}

export async function removeCartItem(profile: Profile, dishId: string): Promise<CartView> {
  return updateCartItem(profile, dishId, 0);
}

export async function clearCart(profile: Profile): Promise<CartView> {
  const cart = await getActiveCart(profile.id);
  if (!cart) return cartView(profile);
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id)).run();
  await db.delete(carts).where(eq(carts.id, cart.id)).run();
  return cartView(profile);
}

export function looksLikeYes(text: string): boolean {
  return isAffirmative(text);
}
