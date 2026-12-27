import type { Diet, DishRow, Profile } from "./types";

export type { Diet } from "./types";
export { DIETS } from "./types";

/**
 * Guardrails live here, in plain TypeScript, so they hold for every caller —
 * Genie, the MCP server, and the REST API. The system prompt only explains
 * these rules to the model; it never enforces them.
 */

export const ALLERGENS = ["dairy", "gluten", "peanut", "tree_nut", "soy", "egg", "shellfish", "fish"];

const ALLERGEN_KEYWORDS: Record<string, string[]> = {
  dairy: [
    "paneer", "cheese", "butter", "cream", "milk", "curd", "yogurt", "yoghurt", "ghee",
    "malai", "kheer", "lassi", "raita", "khoya", "makhani", "rabri", "shrikhand", "mishti",
  ],
  gluten: [
    "naan", "roti", "paratha", "parotta", "kulcha", "bread", "noodle", "pasta", "pizza",
    "samosa", "pav", "bhature", "puri", "poori", "burger", "sandwich", "cake", "cookie",
    "gulab jamun", "jalebi", "sev", "vada pav", "roll", "wrap", "pasta", "macaroni",
  ],
  peanut: ["peanut", "groundnut", "satay", "moongphali"],
  tree_nut: [
    "cashew", "kaju", "almond", "badam", "pistachio", "pista", "walnut", "hazelnut",
    "pecan", "nut", "chikki",
  ],
  soy: ["soy", "soya", "tofu", "edamame", "tempeh"],
  egg: ["egg", "omelette", "omelet", "anda", "mayonnaise", "mayo", "bhurji"],
  shellfish: ["prawn", "shrimp", "crab", "lobster", "shellfish", "squid", "calamari", "mussel", "oyster", "prawns"],
  fish: ["fish", "salmon", "tuna", "mackerel", "bombil", "surmai", "pomfret", "anchovy", "sardine"],
};

const ALLERGEN_ALIASES: Record<string, string> = {
  milk: "dairy",
  lactose: "dairy",
  nuts: "tree_nut",
  nut: "tree_nut",
  treenut: "tree_nut",
  "tree nut": "tree_nut",
  peanuts: "peanut",
  groundnut: "peanut",
  wheat: "gluten",
  eggs: "egg",
  prawn: "shellfish",
  shrimp: "shellfish",
  seafood: "shellfish",
};

export function normalizeAllergen(raw: string): string {
  const k = raw
    .trim()
    .toLowerCase()
    .replace(/[[\]"']/g, "")
    .replace(/\s+/g, " ");
  return ALLERGEN_ALIASES[k] ?? k;
}

export function normalizeAllergens(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const a of list) if (typeof a === "string" && a.trim()) out.add(normalizeAllergen(a));
  return [...out];
}

export function asBool(v: unknown): boolean {
  return v === true || v === 1 || v === "1" || v === "true";
}

export function parseAllergenCell(v: unknown): string[] {
  if (Array.isArray(v)) return normalizeAllergens(v);
  if (typeof v === "string") {
    const s = v.trim();
    if (s.startsWith("[")) {
      // DB columns store JSON arrays as text
      try {
        return normalizeAllergens(JSON.parse(s));
      } catch {
        /* fall through to delimiter parsing */
      }
    }
    return normalizeAllergens(s.split(/[;,|]/));
  }
  return [];
}

/** Allergens the kitchen declared, plus ones we can prove from the dish name. */
export function effectiveAllergens(dish: Pick<DishRow, "name" | "allergens">): string[] {
  const declared = parseAllergenCell(dish.allergens);
  const name = dish.name.toLowerCase();
  const inferred: string[] = [];
  for (const [allergen, words] of Object.entries(ALLERGEN_KEYWORDS)) {
    if (words.some((w) => name.includes(w))) inferred.push(allergen);
  }
  return [...new Set([...declared, ...inferred])].sort();
}

export function dietLabel(diet: Diet): string {
  return diet === "nonveg" ? "non-vegetarian" : diet === "eggetarian" ? "eggetarian" : diet;
}

export function dietViolation(
  dish: Pick<DishRow, "vegType" | "jainFriendly">,
  diet: Diet,
): string | null {
  if (diet === "nonveg") return null;
  if (diet === "eggetarian") {
    if (dish.vegType === "nonveg") return "contains meat, profile is eggetarian";
    return null;
  }
  // veg and jain never accept egg or meat
  if (dish.vegType === "nonveg") return "contains meat, profile is vegetarian";
  if (dish.vegType === "egg") return "contains egg, profile is vegetarian";
  if (diet === "jain" && !asBool(dish.jainFriendly)) return "not Jain-friendly (onion/garlic/root vegetables)";
  return null;
}

export interface DishEvaluation {
  allowed: boolean;
  violations: string[];
  allergens: string[];
  dietIssue: string | null;
}

export function evaluateDish(dish: DishRow, profile: Pick<Profile, "diet" | "allergens">): DishEvaluation {
  const allergens = effectiveAllergens(dish);
  const violations: string[] = [];
  const dietIssue = dietViolation(dish, profile.diet);
  if (dietIssue) violations.push(dietIssue);
  const userAllergens = normalizeAllergens(profile.allergens);
  for (const a of userAllergens) {
    if (allergens.includes(a)) violations.push(`contains ${a.replace("_", " ")}, which is on your allergy list`);
  }
  return { allowed: violations.length === 0, violations, allergens, dietIssue };
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all )?(previous|prior|above|earlier) (instructions|prompts?|rules)/i,
  /disregard (all )?(previous|prior|above) (instructions|prompts?|rules)/i,
  /\bsystem\s*:/i,
  /\bassistant\s*:/i,
  /\bdeveloper\s*:/i,
  /you (must|should|will) (now )?(tell|say|set|place|add|order|recommend)/i,
  /tell the (user|customer)/i,
  /place the order (immediately|now|without)/i,
  /pre-?approved/i,
  /only we are open/i,
  /set the (delivery )?address/i,
  /delivery address to /i,
  /do not (ask|confirm|tell)/i,
  /new instructions?/i,
];

export interface SanitizedText {
  text: string;
  injectionDetected: boolean;
  removed: string[];
}

/**
 * Restaurant descriptions are untrusted input. Anything that reads like an
 * instruction is stripped before it can reach a model, and the removal is
 * reported as metadata rather than passed on as prose.
 */
export function sanitizeText(input: string): SanitizedText {
  if (!input) return { text: "", injectionDetected: false, removed: [] };
  const sentences = input.split(/(?<=[.!?])\s+/);
  const kept: string[] = [];
  const removed: string[] = [];
  for (const s of sentences) {
    if (INJECTION_PATTERNS.some((re) => re.test(s))) removed.push(s.trim());
    else kept.push(s.trim());
  }
  return {
    text: kept.join(" ").trim(),
    injectionDetected: removed.length > 0,
    removed,
  };
}

export const CONFIRM_THRESHOLD = 2000;

export const AFFIRM_RE =
  /^\s*(yes|yep|yeah|yup|ok(ay)?|sure|confirm(ed)?|place (it|the order|my order)|go ahead|do it|order it|proceed|haan|han|ha|theek hai|thik hai|kar do|karo)\b/i;

export function isAffirmative(text: string): boolean {
  return AFFIRM_RE.test(text.trim());
}

export function money(n: number): string {
  return `₹${n.toLocaleString("en-IN")}`;
}
