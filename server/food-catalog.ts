import foods from "./usda-foods.json" with { type: "json" };
import { createMeal } from "../src/scripts/nutrition.js";

type Food = [id: number, name: string, calories: number, protein: number, carbs: number, fat: number];
type Portion = { food: string; grams: number; kcal100?: number; protein100?: number; carbs100?: number; fat100?: number };

function normalize(name: string) {
  return name.toLowerCase().replace(/\bpotatoes\b/g, "potato").replace(/[^a-z0-9]+/g, " ").trim();
}

const aliases = new Map([
  ["coffee brewed black", 2710375],
  ["black coffee", 2710375],
  ["americano", 2710375],
  ["cucumber", 2709784],
  ["cucumbers", 2709784],
  ["sliced cucumber", 2709784],
  ["vegetable salad", 2709822],
  ["mixed vegetable salad", 2709822],
  ["garden salad", 2709822],
  ["gravy", 2707149],
  ["butter", 2710154],
  ["banana", 2709224],
  ["apple", 2709215],
  ["yogurt", 2705414],
  ["plain yogurt", 2705417],
  ["granola", 2708461],
  ["rice", 2708408],
  ["white rice", 2708408],
  ["cooked white rice", 2708408],
  ["chicken breast", 2705956],
  ["roasted chicken breast", 2705956],
  ["grilled chicken breast", 2705968],
  ["mashed potato", 2709492],
  // Generic meat patties use the USDA ground beef patty as a proxy.
  ["meat patty", 2705855],
  ["beef patty", 2705855],
  ["pork chop", 2705866],
  ["grilled pork chop", 2705866],
  ["pork cutlet", 2705866],
  ["grilled pork cutlet", 2705866],
  ["breaded pork cutlet", 2705869],
  ["pork schnitzel", 2705869],
  ["schnitzel", 2705869],
  ["cabbage and carrot salad", 2709816],
  ["carrot and cabbage salad", 2709816],
]);
const catalog = (foods as Food[]).map((row) => ({ row, name: normalize(row[1]) }));
const names = new Map(catalog.map(({ row, name }) => [name, row]));
const ids = new Map(catalog.map(({ row }) => [row[0], row]));

function matchFood(food: string, exact: boolean) {
  const name = normalize(food);
  // USDA SR28, NDB 02045. Fresh dill is absent from the survey catalog.
  if (name === "dill" || name === "fresh dill" || name === "dill weed fresh")
    return [2045, "Dill weed, fresh", 43, 3.46, 7.02, 1.12] as Food;
  // Only collapse cooking variants for known patty types, never fish or plant patties.
  const patty = name.match(/^(?:(?:pan )?(?:fried|fryed|seared)|grilled|roasted|baked|cooked) (?:ground |minced )?(meat|beef) patt(?:y|ies)$/);
  const id = aliases.get(patty ? patty[1] + " patty" : name);
  const match = id === undefined ? names.get(name) : ids.get(id);
  if (match || exact) return match;

  const words = name.split(" ");
  if (words.length < 2) return undefined;
  const candidates = catalog.filter((entry) => {
    const candidate = entry.name.split(" ");
    return words.every((word) => candidate.includes(word)) && candidate.length <= words.length + 2;
  });
  const shortest = Math.min(...candidates.map((entry) => entry.name.split(" ").length));
  const closest = candidates.filter((entry) => entry.name.split(" ").length === shortest);
  return closest.length === 1 ? closest[0].row : undefined;
}

async function fetchFood(query: string): Promise<Food | undefined> {
  if (!query) return;
  try {
    const params = new URLSearchParams({
      query, dataType: "SR Legacy,Survey (FNDDS)", pageSize: "20",
      api_key: process.env.FDC_API_KEY || "DEMO_KEY",
    });
    const response = await fetch("https://api.nal.usda.gov/fdc/v1/foods/search?" + params,
      { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return;
    const { foods } = await response.json();
    for (const item of foods) {
      if (!Number.isInteger(item.fdcId) || typeof item.description !== "string") continue;
      const name = normalize(item.description);
      if (![query, query + " raw", query + "s raw"].includes(name)) continue;
      const nutrient = (id: number) => item.foodNutrients.find(
        (n: { nutrientId: number }) => n.nutrientId === id)?.value;
      const row: Food = [item.fdcId, item.description, nutrient(1008), nutrient(1003), nutrient(1005), nutrient(1004)];
      if (row.slice(2).every((v, i) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= (i ? 100 : 950))) return row;
    }
  } catch {
    // Unavailable or incomplete USDA data must not become zero calories.
  }
}

export async function calculatePortions(portions: Portion[], exact = false) {
  const totals = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  const descriptions: string[] = [];
  const unmatched: string[] = [];

  const rows = new Map(portions.map(({ food }) => [food, matchFood(food, exact)]));
  await Promise.all([...rows].map(async ([food, row]) => {
    if (!row) rows.set(food, await fetchFood(normalize(food)));
  }));
  const estimated: string[] = [];
  for (const { food, grams, kcal100, protein100, carbs100, fat100 } of portions) {
    let row = rows.get(food);
    if (!row && typeof kcal100 === "number" && kcal100 >= 0 && kcal100 <= 950 &&
        typeof protein100 === "number" && typeof carbs100 === "number" && typeof fat100 === "number" &&
        Math.min(protein100, carbs100, fat100) >= 0 && protein100 + carbs100 + fat100 <= 101) {
      row = [0, food, kcal100, protein100, carbs100, fat100];
      estimated.push(food);
    }
    if (!row) {
      unmatched.push(food);
      continue;
    }
    const [, name, calories, protein, carbs, fat] = row;
    const fraction = grams / 100;
    totals.calories += calories * fraction;
    totals.protein += protein * fraction;
    totals.carbs += carbs * fraction;
    totals.fat += fat * fraction;
    descriptions.push(`${name} (${grams} g)`);
  }

  const description = descriptions.join(", ");
  const meal = unmatched.length ? null : createMeal({
    type: "Snack",
    description: description.length <= 500 ? description : description.slice(0, 499) + "…",
    calories: Math.round(totals.calories),
    protein: Math.round(totals.protein * 10) / 10,
    carbs: Math.round(totals.carbs * 10) / 10,
    fat: Math.round(totals.fat * 10) / 10,
  });
  return { meal, unmatched, estimated };
}

export function measuredPortions(message: string) {
  const items = message.split(/[,;\n]+/);
  if (items.length > 12) return null;
  const portions: Portion[] = [];
  for (const item of items) {
    const match = item.trim().match(/^(\d+(?:\.\d+)?)\s*g(?:rams?)?\s+(?:of\s+)?([a-z][a-z\s'-]{0,100})$/i);
    if (!match || Number(match[1]) <= 0 || Number(match[1]) > 5000) return null;
    portions.push({ food: match[2], grams: Number(match[1]) });
  }
  return portions;
}
