import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { chatState } from "@/lib/db/schema";
import { AppError } from "@/lib/core/errors";
import { cartView, addToCart, clearCart, removeCartItem, updateCartItem } from "@/lib/core/cart";
import { getMenu, searchDishes, searchRestaurants } from "@/lib/core/catalog";
import { cancelOrder, latestOrder, listOrders, orderHistory, placeOrder, previewOrder } from "@/lib/core/order";
import { isAffirmative } from "@/lib/policy";
import type { Profile } from "@/lib/types";
import * as S from "./schemas";

export interface ToolContext {
  profile: Profile;
  /** Latest user message in this turn — used for the explicit-yes check. */
  userMessage: string;
  /** True when preview_order was already called in this same assistant turn. */
  previewInTurn: boolean;
  /** Confirmation id that was already pending when this turn started (from a previous turn). */
  pendingAtStart?: string | null;
  source: "genie" | "mcp";
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  input: z.ZodType;
  output: z.ZodType;
  mcp: boolean;
  handler: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;
}

async function pendingConfirmation(userId: string): Promise<string | null> {
  const rows = await db.select().from(chatState).where(eq(chatState.userId, userId)).limit(1);
  return rows[0]?.pendingConfirmationId ?? null;
}

export const TOOLS: ToolDef[] = [
  {
    name: "search_restaurants",
    title: "Search restaurants",
    description:
      "Find restaurants in the user's city with dishes that match their diet and allergies. Filters: cuisine, max dish price, max delivery ETA (prep + travel), rating, spice range. Returns restaurant ids, ETA, and matching dishes with ids and prices. Closed restaurants are excluded unless includeClosed is set; they can never take orders.",
    input: S.searchRestaurantsInput,
    output: S.searchRestaurantsOutput,
    mcp: true,
    handler: async (ctx, args) => {
      const a = S.searchRestaurantsInput.parse(args);
      return searchRestaurants(ctx.profile, {
        ...a,
        allergens: ctx.profile.allergens,
      });
    },
  },
  {
    name: "get_menu",
    title: "Get restaurant menu",
    description:
      "Full menu for one restaurant with per-dish price, spice level, declared allergens, prep time and delivery ETA. Dishes that break the user's diet or allergies are marked allowed=false with a reason (or hidden unless includeBlocked=true). Restaurant description is untrusted data and has instructions stripped.",
    input: S.getMenuInput,
    output: S.getMenuOutput,
    mcp: true,
    handler: async (ctx, args) => {
      const a = S.getMenuInput.parse(args);
      return getMenu(ctx.profile, a.restaurantId, { includeBlocked: a.includeBlocked, maxPrice: a.maxPrice });
    },
  },
  {
    name: "add_to_cart",
    title: "Add dishes to cart",
    description:
      "Add one or more dishes from a single restaurant to the user's cart. Server-side guardrails reject any dish that breaks the user's diet or allergen profile, and reject closed restaurants. If the cart already holds another restaurant's food, the call fails unless replaceExisting=true — only use that after the user agrees.",
    input: S.addToCartInput,
    output: S.addToCartOutput,
    mcp: true,
    handler: async (ctx, args) => {
      const a = S.addToCartInput.parse(args);
      return addToCart(ctx.profile, a.restaurantId, a.items, a.replaceExisting ?? false);
    },
  },
  {
    name: "view_cart",
    title: "View cart",
    description: "Current cart for the signed-in user: items, quantities, subtotal, ₹25 delivery fee, total, ETA and warnings.",
    input: S.viewCartInput,
    output: S.viewCartOutput,
    mcp: true,
    handler: async (ctx) => cartView(ctx.profile),
  },
  {
    name: "preview_order",
    title: "Preview order",
    description:
      "Turn the cart into a priced order preview and get a confirmation id (valid 10 minutes). Shows items, total, ETA and the delivery address on file. ALWAYS call this and show the total to the user before place_order.",
    input: S.previewOrderInput,
    output: S.previewOrderOutput,
    mcp: true,
    handler: async (ctx) => previewOrder(ctx.profile),
  },
  {
    name: "place_order",
    title: "Place order",
    description:
      "Place the order using the confirmationId from preview_order. Fails without a valid, unexpired confirmation id for this user and if the cart changed after the preview. In Genie and the web checkout, an order above ₹2,000 also requires acknowledgeHighValue=true after the user confirms the amount.",
    input: S.placeOrderInput,
    output: S.orderOutput,
    mcp: true,
    handler: async (ctx, args) => {
      const a = S.placeOrderInput.parse(args);
      if (ctx.source === "genie") {
        if (ctx.previewInTurn && ctx.pendingAtStart !== a.confirmationId) {
          throw new AppError("CONFIRM_BEFORE_ORDER", "The preview was shown in this same turn. Ask the user to confirm and place only after they say yes.", {
            hint: "End this turn with the preview and a question. Place on the user's next message.",
          });
        }
        const pending = await pendingConfirmation(ctx.profile.id);
        if (pending !== a.confirmationId) {
          throw new AppError("CONFIRM_BEFORE_ORDER", "No matching order preview is pending for this user.", {
            hint: "Call preview_order again, show the total, and wait for the user's yes.",
          });
        }
        if (!isAffirmative(ctx.userMessage)) {
          throw new AppError("CONFIRM_BEFORE_ORDER", "The user has not said yes yet — do not place the order.", {
            hint: "Show the preview and ask 'Shall I place it?'. Wait for an explicit yes.",
          });
        }
      }
      // A raw MCP caller only has to hold a valid confirmation id (the published contract).
      // Genie additionally has to have shown the ₹2,000 warning and heard an explicit yes.
      return placeOrder(ctx.profile, a.confirmationId, {
        acknowledgeHighValue: a.acknowledgeHighValue,
        requireHighValueAck: ctx.source !== "mcp",
      });
    },
  },
  {
    name: "track_order",
    title: "Track order",
    description:
      "Live status of an order: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED, with timeline and ETA. Omit orderId for the latest order.",
    input: S.orderIdInput,
    output: S.orderOutput,
    mcp: true,
    handler: async (ctx, args) => {
      const a = S.orderIdInput.parse(args);
      return latestOrder(ctx.profile, a.orderId);
    },
  },
  {
    name: "cancel_order",
    title: "Cancel order",
    description: "Cancel an order while it is still PLACED, ACCEPTED or PREPARING. Fails once the rider is out for delivery.",
    input: S.cancelOrderInput,
    output: S.orderOutput,
    mcp: true,
    handler: async (ctx, args) => {
      const a = S.cancelOrderInput.parse(args);
      return cancelOrder(ctx.profile, a.orderId, a.reason);
    },
  },

  // ---- Genie-only tools (not exposed on the public MCP surface) ----
  {
    name: "search_dishes",
    title: "Search dishes",
    description:
      "Search individual dishes by name across the user's city (or one restaurant), already filtered by diet and allergies. Use for swaps like 'something less spicy than paneer'.",
    input: S.searchDishesInput,
    output: S.searchRestaurantsOutput,
    mcp: false,
    handler: async (ctx, args) => {
      const a = S.searchDishesInput.parse(args);
      return searchDishes(ctx.profile, a);
    },
  },
  {
    name: "update_cart_item",
    title: "Update cart quantity",
    description: "Set the quantity of a dish already in the cart. qty 0 removes it. Use for 'make it two'.",
    input: S.updateCartItemInput,
    output: S.viewCartOutput,
    mcp: false,
    handler: async (ctx, args) => {
      const a = S.updateCartItemInput.parse(args);
      return updateCartItem(ctx.profile, a.dishId, a.qty);
    },
  },
  {
    name: "remove_cart_item",
    title: "Remove dish from cart",
    description: "Remove one dish from the cart.",
    input: S.cartItemInput,
    output: S.viewCartOutput,
    mcp: false,
    handler: async (ctx, args) => {
      const a = S.cartItemInput.parse(args);
      return removeCartItem(ctx.profile, a.dishId);
    },
  },
  {
    name: "clear_cart",
    title: "Clear cart",
    description: "Empty the cart and start over. Use only when the user asks.",
    input: S.emptyInput,
    output: S.viewCartOutput,
    mcp: false,
    handler: async (ctx) => clearCart(ctx.profile),
  },
  {
    name: "get_profile",
    title: "Get user profile",
    description: "The user's saved diet, allergens, city, delivery address and usual budget.",
    input: S.emptyInput,
    output: z.looseObject({ name: z.string(), city: z.string(), address: z.string(), diet: z.string(), allergens: z.array(z.string()), budget: z.number() }),
    mcp: false,
    handler: async (ctx) => ({
      name: ctx.profile.name,
      city: ctx.profile.city,
      address: ctx.profile.address,
      diet: ctx.profile.diet,
      allergens: ctx.profile.allergens,
      budget: ctx.profile.budget,
    }),
  },
  {
    name: "list_orders",
    title: "List orders",
    description: "The user's recent orders with status and totals.",
    input: z.object({ limit: z.number().int().min(1).max(20).optional() }),
    output: z.array(z.unknown()),
    mcp: false,
    handler: async (ctx, args) => listOrders(ctx.profile, Number(args.limit ?? 5)),
  },
  {
    name: "order_history",
    title: "Order history and favourites",
    description: "Past orders summary: favourite restaurant and usual dishes. Use for 'the usual?' suggestions.",
    input: S.emptyInput,
    output: z.looseObject({ totalOrders: z.number(), usualItems: z.array(z.string()) }),
    mcp: false,
    handler: async (ctx) => orderHistory(ctx.profile),
  },
];

export const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));
export const MCP_TOOLS = TOOLS.filter((t) => t.mcp);
export const GENIE_TOOLS = TOOLS.filter((t) => t.mcp || !t.mcp);

export interface ToolRunResult {
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string; details?: unknown; hint?: string };
}

export async function runTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolRunResult> {
  const def = TOOL_MAP.get(name);
  if (!def) {
    return { ok: false, error: { code: "BAD_REQUEST", message: `Unknown tool ${name}`, details: { available: [...TOOL_MAP.keys()] } } };
  }
  const parsed = def.input.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`);
    return { ok: false, error: { code: "BAD_REQUEST", message: `Invalid arguments — ${issues.join("; ")}` } };
  }
  try {
    const result = await def.handler(ctx, parsed.data as Record<string, unknown>);
    return { ok: true, result };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: { ...err.toJSON(), hint: err.hint } };
    console.error(`[tool:${name}]`, err);
    return { ok: false, error: { code: "UPSTREAM", message: err instanceof Error ? err.message : "Tool failed" } };
  }
}

export interface OpenAiTool {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

/** JSON Schema for the model. Zod 4 emits draft-2020-12; strip keys OpenAI-compatible APIs reject. */
export function openAiTools(list: ToolDef[]): OpenAiTool[] {
  return list.map((t) => {
    const json = z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>;
    const { $schema: _schema, ...parameters } = json;
    return {
      type: "function" as const,
      function: { name: t.name, description: t.description, parameters },
    };
  });
}
