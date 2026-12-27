import { sqliteTable, text, integer, real, index } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  address: text("address").notNull(),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  diet: text("diet").notNull().default("veg"),
  allergens: text("allergens").notNull().default("[]"),
  budget: integer("budget").notNull().default(500),
  createdAt: integer("created_at").notNull(),
});

export const restaurants = sqliteTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: integer("is_open", { mode: "boolean" }).notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("rest_city_idx").on(t.city), index("rest_cuisine_idx").on(t.cuisine)],
);

export const dishes = sqliteTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id").notNull(),
    name: text("name").notNull(),
    vegType: text("veg_type").notNull(),
    jainFriendly: integer("jain_friendly", { mode: "boolean" }).notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").notNull().default("[]"),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dish_rest_idx").on(t.restaurantId), index("dish_name_idx").on(t.name)],
);

export const carts = sqliteTable(
  "carts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    restaurantId: text("restaurant_id"),
    status: text("status").notNull().default("active"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("cart_user_idx").on(t.userId, t.status)],
);

export const cartItems = sqliteTable(
  "cart_items",
  {
    id: text("id").primaryKey(),
    cartId: text("cart_id").notNull(),
    dishId: text("dish_id").notNull(),
    qty: integer("qty").notNull(),
    unitPrice: integer("unit_price").notNull(),
    notes: text("notes"),
  },
  (t) => [index("ci_cart_idx").on(t.cartId)],
);

export const confirmations = sqliteTable("confirmations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  cartId: text("cart_id").notNull(),
  cartHash: text("cart_hash").notNull(),
  total: integer("total").notNull(),
  address: text("address").notNull(),
  expiresAt: integer("expires_at").notNull(),
  consumedAt: integer("consumed_at"),
  createdAt: integer("created_at").notNull(),
});

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    restaurantId: text("restaurant_id").notNull(),
    cartId: text("cart_id").notNull(),
    status: text("status").notNull(),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    address: text("address").notNull(),
    itemsJson: text("items_json").notNull(),
    confirmationId: text("confirmation_id"),
    placedAt: integer("placed_at").notNull(),
    canceledAt: integer("canceled_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("order_user_idx").on(t.userId), index("order_status_idx").on(t.status)],
);

export const orderEvents = sqliteTable(
  "order_events",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    status: text("status").notNull(),
    at: integer("at").notNull(),
    note: text("note"),
  },
  (t) => [index("oe_order_idx").on(t.orderId)],
);

/** Server-side Genie conversation state so the preview→confirm flow survives turns. */
export const chatState = sqliteTable("chat_state", {
  userId: text("user_id").primaryKey(),
  pendingConfirmationId: text("pending_confirmation_id"),
  previewTotal: integer("preview_total"),
  previewedAt: integer("previewed_at"),
  updatedAt: integer("updated_at").notNull(),
});
