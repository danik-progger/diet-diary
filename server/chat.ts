import { statedNutrition } from "../src/scripts/statedNutrition.js";
import { createMeal, getCalories, isMealImages, mealKinds, suggestMealKind, type Meal } from "../src/scripts/nutrition.js";

import { calculatePortions, measuredPortions } from "./food-catalog.js";

const mealEstimateSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "title", "summary", "reply", "portions", "labels"],
  properties: {
    kind: { type: "string", enum: [...mealKinds, "Main"] },
    title: { type: "string" },
    summary: { type: "string" },
    reply: { type: "string" },
    portions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["food", "grams", "kcal100", "protein100", "carbs100", "fat100"],
        properties: { food: { type: "string" }, grams: { type: "number" },
          kcal100: { type: "number" }, protein100: { type: "number" },
          carbs100: { type: "number" }, fat100: { type: "number" } },
      },
    },
    labels: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "servings", "calories", "protein", "carbs", "fat"],
        properties: {
          name: { type: "string" },
          servings: { type: "number" },
          calories: { type: ["number", "null"] },
          protein: { type: "number" },
          carbs: { type: "number" },
          fat: { type: "number" },
        },
      },
    },
  },
};

const instructions = `Identify the food and edible grams of the entire meal, for lookup in USDA FoodData Central.
Infer kind from the description, photos, portions and food combinations. Respect the user's stated meal. Use Breakfast for breakfast dishes, Snack for small bites, and Main for full meals when Lunch versus Dinner is unclear.
Return an entry for each visible component with a short, generic English food name and grams.
For a generic котлета use "meat patty" and for картофельное пюре or пюрешка use "mashed potatoes". Keep preparation in the summary.\nPrefer familiar names like "mashed potatoes", "coleslaw", "grilled chicken breast", or "white rice".
Keep relevant preparation details. Count different views of the same meal only once. Use supplied weights over visual estimates.
For every portion including drinks, branded products, sauces and mixed dishes, estimate kcal100 (kcal), protein100, carbs100 and fat100 (grams) per 100 grams as prepared, never per serving. These are fallback estimates. Use the closest typical recipe if exact data is unavailable. Include every identifiable item once. Never invent hidden ingredients. For photos use typical portions when plausible and say that they are estimated.
Use a typical serving when weight is unclear. Only if no food or drink can be identified, return an empty portions list and ask a concise follow-up in reply.
If every consumed food has an explicit nutrition label with all three readable macros, return one labels entry per food with the printed per-serving values and servings consumed. Leave portions empty for fully labeled meals.
Use null for calories if they are absent. Never guess label values. Otherwise leave labels empty and identify foods by weight.
Use the language of the typed message, ignoring the photo language. For English notes including "25 proteins", always use English. Do not treat nutrition amounts as ingredient weights. Write title as a 1–3 word dish name in the user’s language, e.g. Chicken breast. No quantities or sentences.
Write summary as one short diary entry in the user's language (under 500 characters). Combine the photos and notes, preserving stated portions, preparation, changes and extras. Use natural food names, mark estimated quantities, and omit nutrition totals and commentary. Leave summary empty for clarification.
Briefly explain assumptions or ask for clarification in reply, in the user's language when possible. Never claim the meal was saved.`;

type HostedProvider = { key: string; provider: "groq" | "openai" };

export async function estimateMeal(request: Request, hosted?: HostedProvider | null) {
  const error = (message: string, status: number) => Response.json({ error: message }, { status });
  if (request.method !== "POST") return error("Use POST to submit a meal.", 405);
  const origin = request.headers.get("origin");
  const host = request.headers.get("host") ?? new URL(request.url).host;
  if (origin && URL.parse(origin)?.host !== host) {
    return error("Submit meals from NutriDay.", 403);
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return error("Send a JSON meal description.", 415);
  }

  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== "object" || !("message" in input) || typeof input.message !== "string" ||
    input.message.length > 4000 || !("images" in input) || !isMealImages(input.images) ||
    input.images.length > 2 || (!input.message.trim() && !input.images.length)) {
    return error("Describe a meal or attach a photo.", 400);
  }

  const text = input.message.trim();
  let stated = text.includes("Original: {") ? null : statedNutrition(text);
  const inferWeight = stated?.needsWeight && input.images.length > 0;
  if (stated?.error && !inferWeight) return Response.json({reply: stated.error, meal: null});
  const english = /[a-z]/i.test(text) && !/[^\p{Script=Latin}\P{L}]/u.test(text);
  const systemPrompt = inferWeight ? instructions + " Estimate edible grams for each visible food. The 100 g is a nutrition reference only, never the portion weight. Return portions, not labels." : english ? instructions + " The typed note is English. Return an English dish title, summary and reply, even for very short macro notes." : instructions;
  const validLanguage = (value: string) => !english || !/[^\p{Script=Latin}\P{L}]/u.test(value);
  const classify = (meal: Meal, kind?: unknown, summary?: unknown, title?: unknown) => ({
    meal: {
      ...meal,
      ...stated?.apply?.(meal),
      type: suggestMealKind(input.message as string, meal, kind, 12),
      title: typeof title === "string" && title.length <= 40 && validLanguage(title) ? title.trim() :
        english && title ? (validLanguage(meal.description || "") ? meal.description?.split(/[,(]/)[0].trim().split(/\s+/).slice(0,3).join(" ").slice(0,40) : "Meal") : undefined,
      description: typeof summary === "string" && summary.trim() && summary.length <= 500 && validLanguage(summary) && !(stated && statedNutrition(summary))
        ? summary.trim() : meal.description,
    },
    kind,
  });
  const images = [...new Set(input.images)];
  if (stated?.complete && !images.length) {
    const name = stated.food.replace(/\b(?:for the whole meal|total|per meal|and|with)\b/gi," ").replace(/\d+(?:[.,]\d+)?\s*g(?:rams?)?\b/gi," ").replace(/[^\p{L} -]/gu," ").trim().split(/\s+/).slice(0,3).join(" ");
    const meal = createMeal({type:"Snack", ...stated.apply({protein:0,carbs:0,fat:0}), description:text.slice(0,500), title:name.slice(0,40) || "Meal"});
    if (meal) return Response.json({reply:"", ...classify(meal, undefined, text, meal.title)});
  }
  const measured = !images.length && measuredPortions(stated?.food ?? text);
  if (measured) {
    const result = await calculatePortions(measured, true);
    if (result.meal) return Response.json({ reply: "", ...classify(result.meal, undefined, stated?.food ?? text), source: stated ? undefined : "usda" });
  }

  if (hosted === null) return error("Hosted meal analysis needs an API key.", 503);

  const message = input.message.trim() || "Estimate the meal shown in these photos.";
  const openai = hosted?.provider === "openai";
  try {
    const response = await (hosted
      ? fetch(openai ? "https://api.openai.com/v1/chat/completions" : "https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + hosted.key },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          model: openai ? "gpt-4.1-mini" : "qwen/qwen3.8-27b",
          temperature: 0,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: [
              { type: "text", text: message },
              ...images.map((url) => ({ type: "image_url", image_url: { url } })),
            ] },
          ],
          max_completion_tokens: 1800,
          ...(openai ? {} : { reasoning_effort: "none" }),
          response_format: { type: "json_schema", json_schema: { name: "meal_estimate", strict: true, schema: mealEstimateSchema } },
        }),
      })
      : fetch("http://127.0.0.1:11434/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(115_000),
        body: JSON.stringify({
          model: "qwen2.5vl:3b",
          stream: false,
          format: mealEstimateSchema,
          options: { temperature: 0, num_predict: 1800 },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: message, images: images.map((image) => image.slice("data:image/jpeg;base64,".length)) },
          ],
        }),
      })).catch(() => null);
    if (hosted && !response?.ok) {
      if (response?.status === 429) {
        const provider = openai ? "OpenAI" : "Groq";
        const seconds = Number(response.headers.get("retry-after"));
        const retry = Number.isFinite(seconds) && seconds > 0
          ? `Try again in about ${Math.ceil(seconds / 60)} min.`
          : "Try again later.";
        return error(`${provider} has temporarily limited AI requests. ${retry} You can still enter food names and weights in grams.`, 429);
      }
      if (response?.status === 403 || response?.status === 402) {
        console.warn("Meal provider rejected the request", response.status, (await response.json().catch(() => null))?.error?.type);
      }
      return error("The hosted meal estimator is unavailable. Try again shortly.", 503);
    }
    if (!response) return error("Ollama did not respond. Make sure it is running and try again.", 503);
    if (response.status === 404) return error("The local model is missing. Run ollama pull qwen2.5vl:3b.", 503);
    if (!response.ok) return error("The local meal estimator is unavailable. Try again shortly.", 502);

    const result = await response.json();
    const completion = result.choices?.[0];
    const content = hosted
      ? completion?.finish_reason === "stop" && completion.message?.content
      : result.done === true && result.done_reason !== "length" && result.message?.content;
    if (typeof content !== "string") throw new Error("Incomplete estimate");
    const estimate = JSON.parse(content);
    if (typeof estimate?.reply !== "string" || estimate.reply.length > 2000 ||
      !Array.isArray(estimate.portions) || estimate.portions.length > 12) throw new Error("Invalid estimate");

    const { portions, labels } = estimate;
    let reply = stated && statedNutrition(estimate.reply) ? "" : estimate.reply;
    if (inferWeight && !portions.length) return Response.json({reply: stated?.error, meal: null});
    if (!portions.length && Array.isArray(labels) && labels.length > 0 && labels.length <= 12 &&
      labels.every((item) => item && typeof item.name === "string" && item.name.trim() && item.name.length <= 120 &&
        Number.isFinite(item.servings) && item.servings > 0 && item.servings <= 50 &&
        (item.calories === null || (Number.isFinite(item.calories) && item.calories >= 0 && item.calories <= 10_000)) &&
        [item.protein, item.carbs, item.fat].every((value) => Number.isFinite(value) && value >= 0 && value <= 2500))) {
      const totals = { calories: 0, protein: 0, carbs: 0, fat: 0 };
      const descriptions: string[] = [];
      for (const { name, servings, calories, protein, carbs, fat } of labels) {
        totals.calories += servings * (calories ?? getCalories({ protein, carbs, fat }));
        totals.protein += servings * protein;
        totals.carbs += servings * carbs;
        totals.fat += servings * fat;
        descriptions.push(`${name} (${servings} serving${servings === 1 ? "" : "s"})`);
      }
      const meal = createMeal({ ...totals, type: "Snack", description: descriptions.join(", ").slice(0, 500) });
      if (meal) {
        const calculatedCalories = labels.some((item) => item.calories === null);
        return Response.json({
          reply: calculatedCalories ? "Calories were calculated from the listed macros where the label omitted them." : "",
          ...classify(meal, estimate.kind, estimate.summary, estimate.title),
          source: stated ? undefined : "label",
        });
      }
    }

    if (!portions.every((portion) => portion && typeof portion.food === "string" &&
      portion.food.trim() && portion.food.length <= 120 &&
      Number.isFinite(portion.grams) && portion.grams > 0 && portion.grams <= 5000)) {
      throw new Error("Invalid portions");
    }
    if (inferWeight) {
      const grams = Math.round(portions.reduce((sum: number, item: { grams: number }) => sum + item.grams, 0));
      stated = statedNutrition(text, grams);
      if (stated?.error) return Response.json({reply: stated.error, meal: null});
      reply = /[а-яё]/i.test(text) ? `По фото вся порция ≈ ${grams} г.` : `Estimated whole portion ≈ ${grams} g.`;
    }
    if (stated?.complete) {
      const entry = createMeal({type:"Snack", ...stated.apply({protein:0,carbs:0,fat:0}), description:text.slice(0,500)});
      if (entry) return Response.json({reply, ...classify(entry, estimate.kind, estimate.summary, estimate.title || "Meal")});
    }
    if (!portions.length) return Response.json({ reply: reply || "What food and portion did you have?", meal: null });
    const { meal, unmatched, estimated } = await calculatePortions(portions);
    if (!meal) return Response.json({
      reply: `I couldn’t verify nutrition for ${unmatched.join(", ")}. Can you confirm the food or share its nutrition label?`,
      meal: null,
    });
    if (estimated.length) reply = [reply.includes("≈") ? reply : "", "≈ AI estimate: " + estimated.join(", ")].filter(Boolean).join(" ");
    return Response.json({ reply, ...classify(meal, estimate.kind, estimate.summary, estimate.title), source: stated || estimated.length ? undefined : "usda" });
  } catch {
    return error("I couldn't estimate this meal. Try again with a clear photo or a short description.", 502);
  }
}
