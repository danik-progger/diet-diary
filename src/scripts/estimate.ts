import { statedNutrition } from "./statedNutrition";
import { createMeal, getCalories, suggestMealKind, type Meal } from "./nutrition";
type ChatInput = { message: string; images: string[] };
type Estimate = { kind?: unknown; reply: string; meal: Meal | null; source?: "usda" | "label" };

const estimateCacheKey = "nutriday-estimates-usda-2021-2023-v4";

async function estimateKey({ message, images }: ChatInput) {
  const input = new TextEncoder().encode(JSON.stringify([message.trim(), [...new Set(images)].sort()]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readEstimateCache(): [string, Estimate][] {
  try {
    const cache = JSON.parse(localStorage.getItem(estimateCacheKey) ?? "[]");
    if (Array.isArray(cache)) return cache;
  } catch { /* The estimate remains available when storage is blocked. */ }
  return [];
}

// A short dish name labels the photo. Quantities and change requests need their own estimate.
function dishName(text: string) {
  return text.length <= 40 && /^[\p{L}][\p{L}'’-]*(?: +[\p{L}'’-]+){0,4}$/u.test(text)
    && !/(?:^| )(?:add|include|remove|plus|minus|subtract|without|no|extra|half|double|twice|less|more|only|one|two|three|small|large|добавь|убери|без|плюс|минус|половина|половину|удвой|только|два|две|три|больше|меньше)(?: |$)/iu.test(text);
}

export async function requestEstimate(input: ChatInput, signal: AbortSignal): Promise<Estimate> {
  const text = input.message.trim();
  const title = input.images.length && dishName(text) ? text : undefined;
  const key = await estimateKey(title ? { ...input, message: "" } : input).catch(() => null);
  signal.throwIfAborted();
  const cache = key ? readEstimateCache() : [];
  const cached = cache.find((entry) => Array.isArray(entry) && entry[0] === key)?.[1];
  let result = cached;
  if (!result) {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    result = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = result as { error?: string } | undefined;
      throw new Error(failure?.error ?? "Meal chat is unavailable. Try again.");
    }
  }
  if (typeof result?.reply !== "string" || !("meal" in result)) throw new Error("The estimate could not be read. Try again.");
  const meal = result.meal === null ? null : createMeal(result.meal ?? {});
  if (result.meal !== null && !meal) throw new Error("The estimate could not be read. Try again.");
  if (meal) {
    meal.type = suggestMealKind(input.message, meal, result.kind, new Date().getHours());
    for (const key of ["protein", "fat", "carbs"] as const) meal[key] = Math.round(meal[key]);
  }
  const estimate = { kind: result.kind, reply: result.reply, meal, source: result.source };
  if (meal && key && !cached) {
    try {
      localStorage.setItem(estimateCacheKey, JSON.stringify([[key, estimate], ...cache].slice(0, 30)));
    } catch { /* Storage is optional. */ }
  }
  if (meal && title) meal.title = title;
  return estimate;
}

export async function reviseMeal(base: Meal, change: string, images: string[], signal: AbortSignal): Promise<Estimate> {
  const totals = { protein: base.protein, fat: base.fat, carbs: base.carbs, calories: getCalories(base) };
  const fields = ["protein", "fat", "carbs", "calories"] as const;
  const scale = change.match(/^(?:i (?:only )?ate |make it )?(half|double|twice|\d+(?:\.\d+)?%)(?: (?:of )?(?:it|the portion|the meal))?[.!]?$/i);
  const macro = change.match(/^(add|remove|set) (\d+(?:\.\d+)?)\s*(?:g\s*)?(?:of )?(protein|fat|carbs|calories)$/i);
  const rename = change.match(/^(?:rename(?: to)?|назови|переименуй в)\s+(.{1,40})$/iu);
  if (!images.length && (rename || dishName(change)))
    return { reply: "", meal: { ...base, title: rename?.[1] ?? change } };
  let note = change;
  const stated = /^(add|remove|subtract|plus|minus)\b/i.test(change) ? null : statedNutrition(change);
  if (stated?.error) return {meal:null, reply:stated.error};
  if (stated?.apply) {
    Object.assign(totals,stated.apply(totals));
  } else if (scale) {
    const factor = /half/i.test(scale[1]) ? .5 : scale[1].endsWith("%") ? parseFloat(scale[1])/100 : 2;
    for (const key of fields) totals[key] = Math.round(totals[key] * factor);
  } else if (macro) {
    const field = fields.find(key => key === macro[3].toLowerCase())!;
    const amount = Number(macro[2]);
    const delta = /^set/i.test(change) ? amount - totals[field] : /^remove/i.test(change) ? -amount : amount;
    totals[field] += delta;
    if (field !== "calories") totals.calories += delta * (field === "fat" ? 9 : 4);
  } else {
    const addition = change.match(/^(?:add|plus|include)\s+(.+)$/i);
    const message = addition?.[1] || `Estimate ONLY the food difference in this edit. The original meal is context only, never include unchanged food in portions. Return positive portions of the added or removed food. Start reply with ADD or REMOVE to indicate direction. If unclear or both directions are needed, return empty portions and ask for one change at a time. Original: ${JSON.stringify({title:base.title,description:base.description,...totals})}. Edit: ${change || "Add the food in the new photo"}`;
    const result = await requestEstimate({message, images}, signal);
    if (!result.meal) return result;
    const direction = /^(remove|subtract|without|minus)\b/i.test(change) ? -1 :
      /^(add|plus|include)\b/i.test(change) || !change ? 1 :
      /^REMOVE\b/i.test(result.reply) ? -1 : /^ADD\b/i.test(result.reply) ? 1 : 0;
    if (!direction) return {meal:null, reply:"Try “add” or “remove” with a food and amount."};
    for (const key of fields) totals[key] += direction * (key === "calories" ? getCalories(result.meal) : result.meal[key]);
    note = (direction > 0 ? "Added " : "Removed ") + (result.meal.description || change);
  }
  if (fields.some(key => !Number.isFinite(totals[key]) || totals[key] < 0))
    return {meal:null, reply:"That change exceeds the meal totals. Check the amount."};
  return {reply:"", meal:{...base,...totals,description:[base.description || base.title,note].filter(Boolean).join("; ").slice(-500)}};
}
