import { createMeal, isMealImages } from "../src/scripts/nutrition.js";

const mealEstimateSchema = {
  type: "object",
  additionalProperties: false,
  required: ["description", "protein", "carbs", "fat", "reply"],
  properties: {
    description: { type: "string" },
    protein: { type: "number" },
    carbs: { type: "number" },
    fat: { type: "number" },
    reply: { type: "string" },
  },
};

const instructions = "You are a food diary assistant. Estimate total protein, carbohydrate, and fat in grams for the entire meal described or shown. Use any provided quantities or nutrition label. Name the foods and estimated portions in the description (at most 500 characters). Briefly state the main portion or ingredient assumptions in reply, in the user's language when possible. The diary calculates calories from macros. If food or portion cannot be reasonably identified, or the user is asking about something other than logging a meal, return an empty description with zero grams and ask for details in reply. If you can estimate the meal, always return a non-empty description and put the combined total grams in the numeric fields. Never claim an entry has been saved. Use the description and all photos together. Count repeated views of the same food only once. If the user provides exact portions, use them.";

export async function estimateMeal(request: Request, groqKey?: string) {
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

  const message = input.message.trim() || "Estimate the meal shown in these photos.";
  try {
    const response = await (groqKey
      ? fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + groqKey },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          model: "qwen/qwen3.8-27b",
          messages: [
            { role: "system", content: instructions },
            { role: "user", content: [
              { type: "text", text: message },
              ...input.images.map((url) => ({ type: "image_url", image_url: { url } })),
            ] },
          ],
          max_completion_tokens: 1000,
          reasoning_effort: "none",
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
          options: { temperature: 0, num_predict: 600 },
          messages: [
            { role: "system", content: instructions },
            { role: "user", content: message, images: input.images.map((image) => image.slice("data:image/jpeg;base64,".length)) },
          ],
        }),
      })).catch(() => null);
    if (groqKey && !response?.ok) {
      if (response?.status === 429) return error("The hosted model is at its request limit. Try again later.", 429);
      if (response?.status === 403 || response?.status === 402) {
        console.warn("Groq rejected the request", response.status, (await response.json().catch(() => null))?.error?.type);
      }
      return error("The hosted meal estimator is unavailable. Try again shortly.", 503);
    }
    if (!response) return error("Ollama did not respond. Make sure it is running and try again.", 503);
    if (response.status === 404) return error("The local model is missing. Run ollama pull qwen2.5vl:3b.", 503);
    if (!response.ok) return error("The local meal estimator is unavailable. Try again shortly.", 502);

    const result = await response.json();
    const completion = result.choices?.[0];
    const content = groqKey
      ? completion?.finish_reason === "stop" && completion.message?.content
      : result.done === true && result.done_reason !== "length" && result.message?.content;
    if (typeof content !== "string") throw new Error("Incomplete estimate");
    const estimate = JSON.parse(content);
    if (typeof estimate?.reply !== "string" || !estimate.reply.trim() ||
      estimate.reply.length > 2000) throw new Error("Invalid estimate");
    const { reply, description, protein, carbs, fat } = estimate;
    if (description === "" && protein === 0 && carbs === 0 && fat === 0) return Response.json({ reply, meal: null });
    const meal = createMeal({ type: "Snack", description, protein, carbs, fat });
    if (!meal || !meal.description || [meal.protein, meal.carbs, meal.fat].some((grams) => grams > 10_000)) {
      throw new Error("Invalid meal");
    }
    return Response.json({ reply, meal });
  } catch {
    return error("I couldn't estimate this meal. Try again with a clear photo or a short description.", 502);
  }
}
