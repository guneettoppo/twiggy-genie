import { z } from "zod";

const dietEnum = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

export const dishViewSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  price: z.number(),
  vegType: z.string(),
  jainFriendly: z.boolean(),
  spiceLevel: z.number(),
  allergens: z.array(z.string()),
  etaMinutes: z.number(),
  rating: z.number(),
  allowed: z.boolean(),
  blockedReason: z.string().nullable(),
});

export const restaurantViewSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  cuisine: z.string(),
  city: z.string(),
  description: z.string(),
  rating: z.number(),
  isOpen: z.boolean(),
  etaMinutes: z.number(),
  distanceKm: z.number(),
  deliveryFee: z.number(),
  dishes: z.array(dishViewSchema),
});

const cartSchema = z.looseObject({
  cartId: z.string().nullable(),
  restaurantId: z.string().nullable(),
  restaurantName: z.string().nullable(),
  restaurantOpen: z.boolean(),
  items: z.array(z.looseObject({
    dishId: z.string(),
    name: z.string(),
    qty: z.number(),
    unitPrice: z.number(),
    lineTotal: z.number(),
    spiceLevel: z.number(),
  })),
  itemCount: z.number(),
  subtotal: z.number(),
  deliveryFee: z.number(),
  total: z.number(),
  etaMinutes: z.number().nullable(),
  warnings: z.array(z.string()),
});

const orderSchema = z.looseObject({
  orderId: z.string(),
  status: z.string(),
  restaurant: z.looseObject({ id: z.string(), name: z.string() }).nullable(),
  items: z.array(z.looseObject({ dishId: z.string(), name: z.string(), qty: z.number(), unitPrice: z.number(), lineTotal: z.number() })),
  itemCount: z.number(),
  subtotal: z.number(),
  deliveryFee: z.number(),
  total: z.number(),
  etaMinutes: z.number(),
  address: z.string(),
  placedAt: z.number(),
  timeline: z.array(z.looseObject({ status: z.string(), at: z.number() })),
  progressPct: z.number(),
  canCancel: z.boolean(),
});

export const searchRestaurantsInput = z.object({
  query: z.string().max(200).optional().describe("Free text: dish, cuisine or restaurant name, e.g. 'spicy biryani' or 'Spice House 7'."),
  city: z.string().max(40).optional().describe("City to search in. Defaults to the user's saved city."),
  cuisine: z.string().max(40).optional().describe("Cuisine filter, e.g. Biryani, Chinese, South Indian, Desserts."),
  maxDishPrice: z.number().int().min(20).max(5000).optional().describe("Maximum price of a single dish in rupees."),
  maxEtaMinutes: z.number().int().min(5).max(180).optional().describe("Maximum delivery ETA in minutes (prep + travel)."),
  minRating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating."),
  diet: dietEnum.optional().describe("Diet to apply for this search. Defaults to the user's profile diet."),
  spiceMin: z.number().int().min(0).max(5).optional().describe("Minimum spice level, 0-5."),
  spiceMax: z.number().int().min(0).max(5).optional().describe("Maximum spice level, 0-5."),
  sort: z.enum(["relevance", "rating", "eta", "price"]).optional().describe("Sort order for restaurants."),
  includeClosed: z.boolean().optional().describe("Include closed restaurants (they still cannot take orders)."),
  limit: z.number().int().min(1).max(50).optional().describe("Number of restaurants to return (default 5)."),
});

export const searchRestaurantsOutput = z.looseObject({
  city: z.string(),
  count: z.number(),
  restaurants: z.array(restaurantViewSchema),
  injectionsBlocked: z.array(z.looseObject({ restaurantId: z.string(), removed: z.string() })),
  notes: z.array(z.string()),
});

export const getMenuInput = z.object({
  restaurantId: z.string().min(1).describe("Restaurant id from search_restaurants, e.g. R001."),
  maxPrice: z.number().int().min(20).max(5000).optional().describe("Only show dishes at or below this price."),
  includeBlocked: z.boolean().optional().describe("Also list dishes blocked by diet/allergens, with the reason."),
});

export const getMenuOutput = z.looseObject({
  restaurant: z.looseObject({ id: z.string(), name: z.string(), cuisine: z.string(), isOpen: z.boolean(), rating: z.number() }),
  dishes: z.array(dishViewSchema),
  allowedCount: z.number(),
  blockedCount: z.number(),
  notes: z.array(z.string()),
});

export const addToCartInput = z.object({
  restaurantId: z.string().min(1).describe("Restaurant id the dishes belong to."),
  items: z
    .array(
      z.object({
        dishId: z.string().min(1).describe("Dish id, e.g. D0001."),
        qty: z.number().int().min(1).max(20).optional().describe("Quantity, default 1."),
        notes: z.string().max(200).optional().describe("Kitchen note, e.g. 'less spicy'."),
      }),
    )
    .min(1)
    .max(20)
    .describe("Dishes to add. All dishes must come from the same restaurant."),
  replaceExisting: z
    .boolean()
    .optional()
    .describe("Set true only after the user agrees to replace a cart from a different restaurant."),
});

export const addToCartOutput = z.looseObject({
  cart: cartSchema,
  added: z.array(z.looseObject({ dishId: z.string(), name: z.string(), qty: z.number() })),
  replacedCart: z.boolean(),
});

export const viewCartInput = z.object({});

export const viewCartOutput = cartSchema;

export const previewOrderInput = z.object({});

export const previewOrderOutput = z.looseObject({
  confirmationId: z.string(),
  expiresAt: z.number(),
  restaurant: z.looseObject({ id: z.string(), name: z.string() }).nullable(),
  items: z.array(z.looseObject({ name: z.string(), qty: z.number(), unitPrice: z.number(), lineTotal: z.number() })),
  itemCount: z.number(),
  subtotal: z.number(),
  deliveryFee: z.number(),
  total: z.number(),
  etaMinutes: z.number().nullable(),
  address: z.string(),
  requiresSecondConfirmation: z.boolean(),
  warnings: z.array(z.string()),
  nextStep: z.string(),
});

export const placeOrderInput = z.object({
  confirmationId: z.string().min(4).describe("The confirmation id returned by preview_order. Required."),
  acknowledgeHighValue: z
    .boolean()
    .optional()
    .describe("Set true only after the user has confirmed a total above ₹2,000."),
});

export const orderOutput = orderSchema;

export const orderIdInput = z.object({
  orderId: z.string().optional().describe("Order id. Omit to use the user's most recent order."),
});

export const cancelOrderInput = z.object({
  orderId: z.string().optional().describe("Order id. Omit to cancel the user's most recent order."),
  reason: z.string().max(200).optional().describe("Reason for cancelling."),
});

export const searchDishesInput = z.object({
  query: z.string().max(200).optional().describe("Dish name keywords, e.g. 'paneer', 'dosa', 'gulab jamun'."),
  restaurantId: z.string().optional().describe("Restrict to one restaurant."),
  maxPrice: z.number().int().min(20).max(5000).optional(),
  spiceMin: z.number().int().min(0).max(5).optional(),
  spiceMax: z.number().int().min(0).max(5).optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

export const updateCartItemInput = z.object({
  dishId: z.string().min(1).describe("Dish id already in the cart."),
  qty: z.number().int().min(0).max(20).describe("New quantity. 0 removes the dish."),
});

export const cartItemInput = z.object({
  dishId: z.string().min(1).describe("Dish id already in the cart."),
});

export const emptyInput = z.object({});
