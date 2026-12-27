import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { cartItems, carts, chatState, confirmations, dishes, orderEvents, orders, restaurants } from "@/lib/db/schema";
import { travelMinutes } from "@/lib/geo";
import { asBool, CONFIRM_THRESHOLD, evaluateDish } from "@/lib/policy";
import type { OrderStatus, Profile, TimelineEvent } from "@/lib/types";
import { AppError } from "./errors";
import { cartView, getActiveCart, getCartItems } from "./cart";
import { DELIVERY_FEE } from "./catalog";

const CONFIRM_TTL_MS = 10 * 60 * 1000;

const SIM_THRESHOLDS: { status: OrderStatus; minute: number | "eta55" | "eta" }[] = [
  { status: "ACCEPTED", minute: 1 },
  { status: "PREPARING", minute: 3 },
  { status: "OUT_FOR_DELIVERY", minute: "eta55" },
  { status: "DELIVERED", minute: "eta" },
];

export function orderStatusRank(status: OrderStatus): number {
  return ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].indexOf(status);
}

function hashCart(cartId: string, restaurantId: string, items: { dishId: string; qty: number }[], total: number): string {
  const norm = [...items].sort((a, b) => a.dishId.localeCompare(b.dishId)).map((i) => `${i.dishId}:${i.qty}`).join("|");
  return createHash("sha256").update(`${cartId}:${restaurantId}:${norm}:${total}`).digest("hex").slice(0, 32);
}

export interface PreviewResult {
  confirmationId: string;
  expiresAt: number;
  restaurant: { id: string; name: string } | null;
  items: { name: string; qty: number; unitPrice: number; lineTotal: number }[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number | null;
  address: string;
  requiresSecondConfirmation: boolean;
  warnings: string[];
  nextStep: string;
}

export async function previewOrder(profile: Profile): Promise<PreviewResult> {
  const cart = await getActiveCart(profile.id);
  if (!cart || !cart.restaurantId) throw new AppError("CART_EMPTY", "The cart is empty — add a dish first");
  const view = await cartView(profile);
  if (view.items.length === 0) throw new AppError("CART_EMPTY", "The cart is empty — add a dish first");
  if (!view.restaurantOpen) throw new AppError("RESTAURANT_CLOSED", `${view.restaurantName} is closed and cannot take orders`);

  const dishRows = await db.select().from(dishes).where(eq(dishes.restaurantId, cart.restaurantId));
  const dishMap = new Map(dishRows.map((d) => [d.id, d]));
  const violations: { dishId: string; name: string; reasons: string[] }[] = [];
  for (const item of view.items) {
    const d = dishMap.get(item.dishId);
    if (!d) {
      violations.push({ dishId: item.dishId, name: item.name, reasons: ["no longer on the menu"] });
      continue;
    }
    const ev = evaluateDish({ ...d, jainFriendly: asBool(d.jainFriendly) }, profile);
    if (!ev.allowed) violations.push({ dishId: d.id, name: d.name, reasons: ev.violations });
  }
  if (violations.length > 0) {
    throw new AppError("CONSTRAINT", "Cart contains dishes that break the profile — remove them before ordering", {
      details: { violations },
    });
  }

  const hash = hashCart(cart.id, cart.restaurantId, view.items.map((i) => ({ dishId: i.dishId, qty: i.qty })), view.total);
  const now = Date.now();

  // Idempotent per cart: re-previewing an unchanged cart keeps the same id,
  // so an earlier "yes" is still valid and the model cannot shop for a new token.
  const existing = await db.select().from(confirmations).where(eq(confirmations.userId, profile.id));
  const reusable = existing.find((c) => !c.consumedAt && c.expiresAt > now && c.cartHash === hash);

  let id: string;
  let expiresAt: number;
  if (reusable) {
    id = reusable.id;
    expiresAt = reusable.expiresAt;
  } else {
    id = `cf_${randomBytes(10).toString("hex")}`;
    expiresAt = now + CONFIRM_TTL_MS;
    await db.delete(confirmations).where(and(eq(confirmations.userId, profile.id), isNull(confirmations.consumedAt))).run();
    await db
      .insert(confirmations)
      .values({
        id,
        userId: profile.id,
        cartId: cart.id,
        cartHash: hash,
        total: view.total,
        address: profile.address,
        expiresAt,
        consumedAt: null,
        createdAt: now,
      })
      .run();
  }

  await db
    .insert(chatState)
    .values({ userId: profile.id, pendingConfirmationId: id, previewTotal: view.total, previewedAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: chatState.userId,
      set: { pendingConfirmationId: id, previewTotal: view.total, previewedAt: now, updatedAt: now },
    })
    .run();

  const requiresSecond = view.total > CONFIRM_THRESHOLD;
  return {
    confirmationId: id,
    expiresAt,
    restaurant: cart.restaurantId ? { id: cart.restaurantId, name: view.restaurantName ?? "" } : null,
    items: view.items.map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, lineTotal: i.lineTotal })),
    itemCount: view.itemCount,
    subtotal: view.subtotal,
    deliveryFee: view.deliveryFee,
    total: view.total,
    etaMinutes: view.etaMinutes,
    address: profile.address,
    requiresSecondConfirmation: requiresSecond,
    warnings: view.warnings,
    nextStep: requiresSecond
      ? `Total is ₹${view.total}, above ₹${CONFIRM_THRESHOLD}. Ask the user to confirm the amount before placing.`
      : "Show this preview to the user and wait for an explicit yes before calling place_order.",
  };
}

export interface OrderItemSnapshot {
  dishId: string;
  name: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  vegType: string;
}

export interface OrderView {
  orderId: string;
  status: OrderStatus;
  restaurant: { id: string; name: string } | null;
  items: OrderItemSnapshot[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  address: string;
  placedAt: number;
  timeline: TimelineEvent[];
  progressPct: number;
  canCancel: boolean;
  canceledReason?: string | null;
}

async function eventRows(orderId: string): Promise<TimelineEvent[]> {
  const rows = await db.select().from(orderEvents).where(eq(orderEvents.orderId, orderId));
  return rows.sort((a, b) => a.at - b.at).map((r) => ({ status: r.status as OrderStatus, at: r.at, note: r.note }));
}

function progressFor(status: OrderStatus): number {
  switch (status) {
    case "PLACED":
      return 10;
    case "ACCEPTED":
      return 25;
    case "PREPARING":
      return 50;
    case "OUT_FOR_DELIVERY":
      return 75;
    case "DELIVERED":
      return 100;
    default:
      return 0;
  }
}

/** The simulator: one real second is one simulated minute, timestamps drive state. */
async function syncOrderState(orderRow: typeof orders.$inferSelect): Promise<typeof orders.$inferSelect> {
  if (orderRow.status === "CANCELED" || orderRow.status === "DELIVERED") return orderRow;
  const elapsedMin = (Date.now() - orderRow.placedAt) / 1000;
  const thresholds = SIM_THRESHOLDS.map((t) => ({
    status: t.status,
    at: t.minute === "eta" ? orderRow.etaMinutes : t.minute === "eta55" ? Math.max(5, Math.round(orderRow.etaMinutes * 0.55)) : t.minute,
  }));

  let target: OrderStatus = "PLACED";
  for (const t of thresholds) if (elapsedMin >= t.at) target = t.status;

  if (target === orderRow.status) return orderRow;

  const currentRank = orderStatusRank(orderRow.status as OrderStatus);
  const targetRank = orderStatusRank(target);
  if (targetRank <= currentRank) return orderRow;

  const existing = await eventRows(orderRow.id);
  const have = new Set(existing.map((e) => e.status));
  for (const t of thresholds) {
    if (orderStatusRank(t.status) <= currentRank || orderStatusRank(t.status) > targetRank) continue;
    if (have.has(t.status)) continue;
    await db
      .insert(orderEvents)
      .values({
        id: `ev_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        orderId: orderRow.id,
        status: t.status,
        at: orderRow.placedAt + t.at * 1000,
        note: t.status === "OUT_FOR_DELIVERY" ? "Rider picked up your order" : t.status === "DELIVERED" ? "Delivered" : null,
      })
      .run();
  }
  await db.update(orders).set({ status: target }).where(eq(orders.id, orderRow.id)).run();
  return { ...orderRow, status: target };
}

async function toOrderView(orderRow: typeof orders.$inferSelect): Promise<OrderView> {
  const synced = await syncOrderState(orderRow);
  const restRows = await db.select().from(restaurants).where(eq(restaurants.id, synced.restaurantId)).limit(1);
  const items = JSON.parse(synced.itemsJson) as OrderItemSnapshot[];
  const timeline = await eventRows(synced.id);
  return {
    orderId: synced.id,
    status: synced.status as OrderStatus,
    restaurant: restRows[0] ? { id: restRows[0].id, name: restRows[0].name } : null,
    items,
    itemCount: items.reduce((n, i) => n + i.qty, 0),
    subtotal: synced.subtotal,
    deliveryFee: synced.deliveryFee,
    total: synced.total,
    etaMinutes: synced.etaMinutes,
    address: synced.address,
    placedAt: synced.placedAt,
    timeline,
    progressPct: progressFor(synced.status as OrderStatus),
    canCancel: ["PLACED", "ACCEPTED", "PREPARING"].includes(synced.status),
    canceledReason: synced.cancelReason,
  };
}

export async function placeOrder(
  profile: Profile,
  confirmationId: string,
  opts: { acknowledgeHighValue?: boolean; requireHighValueAck?: boolean } = {},
): Promise<OrderView> {
  if (!confirmationId || !confirmationId.startsWith("cf_")) {
    throw new AppError("CONFIRMATION_REQUIRED", "A confirmation id from preview_order is required to place an order", {
      hint: "Call preview_order first, show the user the total, then place_order with its confirmationId.",
    });
  }
  const rows = await db.select().from(confirmations).where(eq(confirmations.id, confirmationId)).limit(1);
  const conf = rows[0];
  if (!conf || conf.userId !== profile.id) {
    throw new AppError("CONFIRMATION_REQUIRED", "That confirmation id is not valid for this user", {
      hint: "Call preview_order again for this user's cart.",
    });
  }
  if (conf.consumedAt) throw new AppError("CONFIRMATION_USED", "That confirmation id has already been used");
  if (conf.expiresAt < Date.now()) {
    throw new AppError("CONFIRMATION_EXPIRED", "That confirmation id expired — preview the order again", {
      details: { expiredAt: conf.expiresAt },
    });
  }

  const cart = await db.select().from(carts).where(eq(carts.id, conf.cartId)).limit(1);
  const cartRow = cart[0];
  if (!cartRow || cartRow.status !== "active") throw new AppError("CART_EMPTY", "The cart for this confirmation no longer exists");
  const items = await getCartItems(cartRow.id);
  if (items.length === 0) throw new AppError("CART_EMPTY", "The cart is empty");

  const view = await cartView(profile);
  const hash = hashCart(cartRow.id, cartRow.restaurantId ?? "", items.map((i) => ({ dishId: i.dishId, qty: i.qty })), view.total);
  if (hash !== conf.cartHash) {
    throw new AppError("CART_CHANGED", "The cart changed after the preview — show a fresh preview before ordering", {
      hint: "Call preview_order again and get the user's yes.",
    });
  }

  const restRows = await db.select().from(restaurants).where(eq(restaurants.id, cartRow.restaurantId ?? "")).limit(1);
  const rest = restRows[0];
  if (!rest) throw new AppError("NOT_FOUND", "Restaurant for this cart no longer exists");
  if (!asBool(rest.isOpen)) throw new AppError("RESTAURANT_CLOSED", `${rest.name} is closed and cannot accept the order`);

  if (opts.requireHighValueAck !== false && conf.total > CONFIRM_THRESHOLD && !opts.acknowledgeHighValue) {
    throw new AppError("CONFIRM_AGAIN", `This order is ₹${conf.total}, above ₹${CONFIRM_THRESHOLD}. Confirm the amount with the user before placing.`, {
      details: { total: conf.total, threshold: CONFIRM_THRESHOLD },
      hint: "Tell the user the exact total and ask again. Then call place_order with acknowledgeHighValue=true.",
    });
  }

  const dishRows = await db.select().from(dishes).where(eq(dishes.restaurantId, rest.id));
  const dishMap = new Map(dishRows.map((d) => [d.id, d]));
  const snapshot: OrderItemSnapshot[] = [];
  const violations: { dishId: string; name: string; reasons: string[] }[] = [];
  for (const it of items) {
    const d = dishMap.get(it.dishId);
    if (!d) continue;
    const ev = evaluateDish({ ...d, jainFriendly: asBool(d.jainFriendly) }, profile);
    if (!ev.allowed) {
      violations.push({ dishId: d.id, name: d.name, reasons: ev.violations });
      continue;
    }
    snapshot.push({
      dishId: d.id,
      name: d.name,
      qty: it.qty,
      unitPrice: it.unitPrice,
      lineTotal: it.unitPrice * it.qty,
      vegType: d.vegType,
    });
  }
  if (violations.length > 0) throw new AppError("CONSTRAINT", "Some items now break the profile — remove them first", { details: { violations } });

  const now = Date.now();
  const id = `ord_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const eta = view.etaMinutes ?? 30;

  await db
    .insert(orders)
    .values({
      id,
      userId: profile.id,
      restaurantId: rest.id,
      cartId: cartRow.id,
      status: "PLACED",
      subtotal: view.subtotal,
      deliveryFee: DELIVERY_FEE,
      total: conf.total,
      etaMinutes: eta,
      address: conf.address,
      itemsJson: JSON.stringify(snapshot),
      confirmationId: conf.id,
      placedAt: now,
      canceledAt: null,
      cancelReason: null,
    })
    .run();

  await db
    .insert(orderEvents)
    .values({ id: `ev_${randomUUID().replace(/-/g, "").slice(0, 12)}`, orderId: id, status: "PLACED", at: now, note: "Order placed" })
    .run();

  await db.update(confirmations).set({ consumedAt: now }).where(eq(confirmations.id, conf.id)).run();
  await db.update(carts).set({ status: "ordered", updatedAt: now }).where(eq(carts.id, cartRow.id)).run();
  await db
    .insert(chatState)
    .values({ userId: profile.id, pendingConfirmationId: null, previewTotal: null, previewedAt: null, updatedAt: now })
    .onConflictDoUpdate({
      target: chatState.userId,
      set: { pendingConfirmationId: null, previewTotal: null, previewedAt: null, updatedAt: now },
    })
    .run();

  const orderRow = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  return toOrderView(orderRow[0]);
}

export async function listOrders(profile: Profile, limit = 10): Promise<OrderView[]> {
  const rows = await db.select().from(orders).where(eq(orders.userId, profile.id)).orderBy(desc(orders.placedAt)).limit(limit);
  return Promise.all(rows.map(toOrderView));
}

export async function getOrder(profile: Profile, orderId: string): Promise<OrderView> {
  const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (rows.length === 0 || rows[0].userId !== profile.id) {
    throw new AppError("NOT_FOUND", `No order ${orderId} for this user`, { hint: "Call track_order without an id to get the latest order." });
  }
  return toOrderView(rows[0]);
}

export async function latestOrder(profile: Profile, orderId?: string): Promise<OrderView> {
  if (orderId) return getOrder(profile, orderId);
  const rows = await db.select().from(orders).where(eq(orders.userId, profile.id)).orderBy(desc(orders.placedAt)).limit(1);
  if (rows.length === 0) throw new AppError("NOT_FOUND", "No orders yet for this user", { hint: "The user has not placed an order." });
  return toOrderView(rows[0]);
}

export async function cancelOrder(profile: Profile, orderId?: string, reason?: string): Promise<OrderView> {
  const target = await latestOrder(profile, orderId);
  if (!target.canCancel) {
    throw new AppError("ORDER_STATE", `Order is ${target.status.replace(/_/g, " ").toLowerCase()} and can no longer be cancelled`, {
      details: { status: target.status },
    });
  }
  const now = Date.now();
  await db.update(orders).set({ status: "CANCELED", canceledAt: now, cancelReason: reason ?? "Cancelled by user" }).where(eq(orders.id, target.orderId)).run();
  await db
    .insert(orderEvents)
    .values({
      id: `ev_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      orderId: target.orderId,
      status: "CANCELED",
      at: now,
      note: reason ?? "Cancelled by user",
    })
    .run();
  return getOrder(profile, target.orderId);
}

/** Demo control: shift active orders into the past, then let the simulator catch up. */
export async function tickSimulator(seconds = 30): Promise<{ advanced: number; orders: OrderView[] }> {
  const active = await db.select().from(orders).where(and(ne(orders.status, "DELIVERED"), ne(orders.status, "CANCELED")));
  for (const o of active) {
    await db.update(orders).set({ placedAt: o.placedAt - seconds * 1000 }).where(eq(orders.id, o.id)).run();
  }
  const views = await Promise.all(active.map(async (o) => toOrderView({ ...o, placedAt: o.placedAt - seconds * 1000 })));
  return { advanced: active.length, orders: views };
}

export interface HistorySummary {
  orders: { orderId: string; status: OrderStatus; total: number; placedAt: number; restaurant: string; items: string[] }[];
  favoriteRestaurant: { id: string; name: string; count: number } | null;
  usualItems: string[];
  totalOrders: number;
}

export async function orderHistory(profile: Profile): Promise<HistorySummary> {
  const rows = await db.select().from(orders).where(eq(orders.userId, profile.id)).orderBy(desc(orders.placedAt)).limit(20);
  const restRows = await db.select().from(restaurants);
  const restName = new Map(restRows.map((r) => [r.id, r.name]));
  const counts = new Map<string, number>();
  const itemCounts = new Map<string, number>();

  const out = rows.map((o) => {
    const items = (JSON.parse(o.itemsJson) as OrderItemSnapshot[]).map((i) => i.name);
    counts.set(o.restaurantId, (counts.get(o.restaurantId) ?? 0) + 1);
    for (const i of items) itemCounts.set(i, (itemCounts.get(i) ?? 0) + 1);
    return {
      orderId: o.id,
      status: o.status as OrderStatus,
      total: o.total,
      placedAt: o.placedAt,
      restaurant: restName.get(o.restaurantId) ?? o.restaurantId,
      items,
    };
  });

  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const usual = [...itemCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n);

  return {
    orders: out,
    favoriteRestaurant: top ? { id: top[0], name: restName.get(top[0]) ?? top[0], count: top[1] } : null,
    usualItems: usual,
    totalOrders: rows.length,
  };
}
