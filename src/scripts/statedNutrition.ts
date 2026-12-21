import { getCalories, type NutritionValues } from "./nutrition.js";

export function statedNutrition(text: string, estimatedGrams?: number) {
  const russian = /[а-яё]/i.test(text);
  if (russian) text = text
    .replace(/(?<!\p{L})на\s*(?=100\s*(?:г|g))/giu, "per ")
    .replace(/(?<!\p{L})кг(?!\p{L})/giu, "kg")
    .replace(/(?<!\p{L})г(?:рамм(?:а|ов)?)?(?!\p{L})/giu, "g")
    .replace(/(?<!\p{L})(?:протеин(?:а|ов|ы)?|бел(?:ок|ка|ки|ков))(?!\p{L})/giu, "protein")
    .replace(/(?<!\p{L})жир(?:а|ов|ы)?(?!\p{L})/giu, "fat")
    .replace(/(?<!\p{L})углевод(?:а|ы|ов)?(?!\p{L})/giu, "carbs")
    .replace(/(?<!\p{L})(?:ккал|калори[ийя])(?!\p{L})/giu, "kcal");
  const values: Partial<NutritionValues> = {};
  const weights: number[] = [];
  const perHundred = /(?:\b(?:per|for|in|every)\s+|\/\s*)100\s*g(?:rams?)?\b/i;
  const basis = perHundred.test(text);
  const food = text.replace(perHundred, " ").replace(
    /\b(?:(\d+(?:[.,]\d+)?)\s*(?:g(?:rams?)?\s*)?(?:of\s+)?(proteins?|carbs?|carbohydrates?|fats?|kcal|calories?)\b(?!\s+(?:powder|shake|bar|yogurt|bread)\b)|(proteins?|carbs?|carbohydrates?|fats?|kcal|calories?)\b\s*(?:(?:is|are|to|:|=)\s*)?(\d+(?:[.,]\d+)?)\s*(?:g(?:rams?)?\b)?)/gi,
    (_, n, name, reverse, amount) => {
      const label = (name || reverse).toLowerCase();
      const key = label.startsWith("p") ? "protein" : label.startsWith("f") ? "fat" : label.startsWith("car") ? "carbs" : "calories";
      values[key] = Number((n || amount).replace(",", "."));
      return " ";
    }).replace(/^[\s,;:]+|[\s,;:]+$/g, "");
  if (!Object.keys(values).length) return null;
  for (const m of food.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(kg|g|grams?)\b/gi))
    weights.push(Number(m[1].replace(",", ".")) * (m[2].toLowerCase() === "kg" ? 1000 : 1));
  const grams = weights.length === 1 ? weights[0] : !weights.length ? estimatedGrams : undefined;
  if (basis && !grams) return { needsWeight: !weights.length, error: russian ? "Сколько граммов во всей порции?" : "How many grams did you eat? Include the per-100-g values and portion weight." };
  const factor = basis ? grams! / 100 : 1;
  for (const key of Object.keys(values) as (keyof NutritionValues)[]) {
    const scaled = values[key]! * factor;
    if (!Number.isFinite(scaled) || scaled > (key === "calories" ? 100000 : 10000)) return {error:"Check the nutrition amounts and portion size."};
    values[key] = Math.round(scaled);
  }
  const complete = values.protein !== undefined && values.carbs !== undefined && values.fat !== undefined;
  return { food, complete, apply(base: Omit<NutritionValues,"calories"> & {calories?:number}) {
    const macros = {protein: Math.round(base.protein), fat: Math.round(base.fat), carbs: Math.round(base.carbs), ...values};
    return {...macros, calories: values.calories ?? getCalories(macros)};
  }};
}
