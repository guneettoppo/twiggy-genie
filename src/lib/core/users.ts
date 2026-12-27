import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth";
import { addressForCity, cityOrDefault } from "@/lib/geo";
import { DIETS, normalizeAllergens, type Diet } from "@/lib/policy";
import type { Profile } from "@/lib/types";
import { AppError } from "./errors";

type UserRow = typeof users.$inferSelect;

export function toProfile(row: UserRow): Profile {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: (DIETS.includes(row.diet as Diet) ? row.diet : "veg") as Diet,
    allergens: normalizeAllergens(JSON.parse(row.allergens || "[]")),
    budget: row.budget,
  };
}

export async function getUserById(id: string): Promise<Profile | null> {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows.length ? toProfile(rows[0]) : null;
}

export async function getUserByEmail(email: string): Promise<UserRow | null> {
  const rows = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  return rows.length ? rows[0] : null;
}

export async function requireUser(id: string): Promise<Profile> {
  const p = await getUserById(id);
  if (!p) throw new AppError("UNAUTHORIZED", "User no longer exists");
  return p;
}

export interface CreateUserInput {
  email: string;
  password: string;
  name: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: string;
  allergens?: unknown;
  budget?: number;
}

export async function createUser(input: CreateUserInput): Promise<Profile> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AppError("BAD_REQUEST", "Enter a valid email address");
  if (input.password.length < 6) throw new AppError("BAD_REQUEST", "Password must be at least 6 characters");
  if (await getUserByEmail(email)) throw new AppError("BAD_REQUEST", "That email is already registered");

  const diet = (DIETS.includes(input.diet as Diet) ? input.diet : "veg") as Diet;
  const city = cityOrDefault(input.city);
  const seed = input.address?.trim() || email + String(Date.now());
  const loc = addressForCity(city, seed);
  const budget = Number.isFinite(input.budget) ? Math.max(50, Math.min(20000, Number(input.budget))) : 500;

  const row: typeof users.$inferInsert = {
    id: `u_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
    email,
    passwordHash: hashPassword(input.password),
    name: input.name.trim() || "Twiggy Diner",
    city,
    address: input.address?.trim() || loc.address,
    lat: Number.isFinite(input.lat) ? Number(input.lat) : loc.lat,
    lng: Number.isFinite(input.lng) ? Number(input.lng) : loc.lng,
    diet,
    allergens: JSON.stringify(normalizeAllergens(input.allergens)),
    budget,
    createdAt: Date.now(),
  };
  await db.insert(users).values(row).run();
  return toProfile(row as UserRow);
}

export async function updateProfile(
  userId: string,
  patch: Partial<Pick<Profile, "name" | "city" | "address" | "diet" | "allergens" | "budget" | "lat" | "lng">>,
): Promise<Profile> {
  const current = await requireUser(userId);
  const next: Record<string, unknown> = {};
  if (patch.name) next.name = patch.name.trim();
  if (patch.city) next.city = cityOrDefault(patch.city);
  if (patch.address) next.address = patch.address.trim();
  if (patch.diet && DIETS.includes(patch.diet)) next.diet = patch.diet;
  if (patch.allergens !== undefined) next.allergens = JSON.stringify(normalizeAllergens(patch.allergens));
  if (patch.budget !== undefined) next.budget = Math.max(50, Math.min(20000, Number(patch.budget)));
  if (patch.lat !== undefined && Number.isFinite(patch.lat)) next.lat = Number(patch.lat);
  if (patch.lng !== undefined && Number.isFinite(patch.lng)) next.lng = Number(patch.lng);
  if (Object.keys(next).length === 0) return current;
  await db.update(users).set(next).where(eq(users.id, userId)).run();
  return requireUser(userId);
}
