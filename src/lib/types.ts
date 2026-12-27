export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export const DIETS: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELED";

export const ORDER_FLOW: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export interface Profile {
  id: string;
  name: string;
  email: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
}

export interface DishRow {
  id: string;
  restaurantId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string;
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface CartItemView {
  dishId: string;
  name: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  vegType: string;
  spiceLevel: number;
  prepMinutes: number;
}

export interface CartView {
  cartId: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantOpen: boolean;
  items: CartItemView[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number | null;
  warnings: string[];
}

export interface DishView {
  id: string;
  name: string;
  price: number;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  prepMinutes: number;
  etaMinutes: number;
  rating: number;
  allowed: boolean;
  blockedReason: string | null;
}

export interface TimelineEvent {
  status: OrderStatus;
  at: number;
  note?: string | null;
}
