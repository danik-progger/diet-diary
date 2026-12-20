import { expect, spyOn, test } from "bun:test";
import { estimateMeal } from "./chat";
import { getCalories } from "../src/scripts/nutrition";

const url = "http://127.0.0.1:1421/api/chat";

function submit(message: string, images: string[] = [], origin = "http://localhost:1420") {
  return estimateMeal(new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, Host: "localhost:1420" },
    body: JSON.stringify({ message, images }),
  }));
}

test("estimates a meal from text and two photos using local Ollama", async () => {
  let estimate: object = {
    reply: "Assuming one medium serving.",
    description: "Rice and chicken", protein: 30, carbs: 50, fat: 10,
  };
  const upstream = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
    done: true,
    done_reason: "stop",
    message: { content: JSON.stringify(estimate) },
  }));

  try {
    const textResponse = await submit("Lunch was rice and chicken");
    expect(textResponse.status).toBe(200);
    expect(getCalories((await textResponse.json()).meal)).toBe(410);

    const photos = ["/9j/2Q==", "/9j/4A=="].map((data) => `data:image/jpeg;base64,${data}`);
    const combinedResponse = await submit("A bowl of chicken and rice", photos);
    expect(combinedResponse.status).toBe(200);
    expect(upstream.mock.calls[1]?.[0]).toBe("http://127.0.0.1:11434/api/chat");
    const requestBody = JSON.parse(String(upstream.mock.calls[1]?.[1]?.body));
    expect(requestBody.model).toBe("qwen2.5vl:3b");
    expect(requestBody.messages[1]).toEqual({
      role: "user", content: "A bowl of chicken and rice", images: ["/9j/2Q==", "/9j/4A=="],
    });
    expect((await submit("", photos)).status).toBe(200);

    estimate = { reply: "What was the portion?", description: "", protein: 0, carbs: 0, fat: 0 };
    expect(await (await submit("A bowl")).json()).toEqual({ reply: "What was the portion?", meal: null });
    estimate = { reply: "Invalid macros", description: "Rice", protein: -1, carbs: 20, fat: 0 };
    expect((await submit("Rice")).status).toBe(502);
    expect((await submit("")).status).toBe(400);
    expect((await submit("", [...photos, photos[0]])).status).toBe(400);
    expect((await submit("", ["https://example.com/image.jpg"])).status).toBe(400);
    expect((await submit("Rice", [], "https://example.com")).status).toBe(403);
    upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await submit("Rice")).status).toBe(503);
    upstream.mockRejectedValueOnce(new Error("Connection refused"));
    expect((await submit("Rice")).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(7);
  } finally {
    upstream.mockRestore();
  }
});

test("the Vercel route sends the meal and both photo parts to the hosted model", async () => {
  const { default: handler } = await import("../api/chat");
  const previousKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-key";
  const images = ["data:image/jpeg;base64,/9j/2Q==", "data:image/jpeg;base64,/9j/4A=="];
  const upstream = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      reply: "Estimated portions.", description: "Chicken and rice", protein: 30, carbs: 50, fat: 10,
    }) } }],
  }));

  try {
    const result = await handler.fetch(new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Chicken and rice", images }),
    }));
    expect(result.status).toBe(200);
    expect(getCalories((await result.json()).meal)).toBe(410);
    const [target, init] = upstream.mock.calls[0];
    expect(target).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-key");
    const body = JSON.parse(String(init?.body));
    expect(body.messages[1].content).toEqual([
      { type: "text", text: "Chicken and rice" },
      ...images.map((url) => ({ type: "image_url", image_url: { url } })),
    ]);
  } finally {
    upstream.mockRestore();
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
  }
});
