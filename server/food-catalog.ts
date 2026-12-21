import foods from "./usda-foods.json" with { type: "json" };
import { createMeal } from "../src/scripts/nutrition.js";

type Food = [id: number, name: string, calories: number, protein: number, carbs: number, fat: number];
type Portion = { food: string; grams: number };

function normalize(name: string) {
  return name.toLowerCase().replace(/\bpotatoes\b/g, "potato").replace(/[^a-z0-9]+/g, " ").trim();
}

const aliases = new Map([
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

export function calculatePortions(portions: Portion[], exact = false) {
  const totals = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  const descriptions: string[] = [];
  const unmatched: string[] = [];

  for (const { food, grams } of portions) {
    const row = matchFood(food, exact);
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
  return { meal, unmatched };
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
