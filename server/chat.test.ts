import { expect, spyOn, test } from "bun:test";
import { estimateMeal } from "./chat";
import { getCalories, suggestMealKind } from "../src/scripts/nutrition";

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
    portions: [{ food: "chicken breast", grams: 100 }, { food: "white rice", grams: 200 }], labels: [],
  };
  const upstream = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
    done: true,
    done_reason: "stop",
    message: { content: JSON.stringify(estimate) },
  }));

  try {
    const textResponse = await submit("Lunch was rice and chicken");
    expect(textResponse.status).toBe(200);
    expect(getCalories((await textResponse.json()).meal)).toBe(419);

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

    estimate = { reply: "What was the portion?", portions: [], labels: [] };
    expect(await (await submit("A bowl")).json()).toEqual({ reply: "What was the portion?", meal: null });
    estimate = { reply: "Invalid portion", portions: [{ food: "rice", grams: -1 }], labels: [] };
    expect((await submit("Rice")).status).toBe(502);
    estimate = { reply: "", portions: [{ food: "unrecognized dish", grams: 100 }], labels: [] };
    expect((await (await submit("Mystery dish")).json()).meal).toBeNull();

    for (let run = 0; run < 2; run++) {
      const direct = await (await submit("100 g chicken breast, 200 g white rice")).json();
      expect(direct.source).toBe("usda");
      expect(direct.meal).toMatchObject({ calories: 419, protein: 35.5, carbs: 56, fat: 4.1 });
    }
    const pork = await (await submit("100 g grilled pork chop, 100 g mashed potatoes, 100 g coleslaw")).json();
    expect(pork.source).toBe("usda");
    expect(pork.meal.type).toBe("Lunch");
    expect(suggestMealKind("", pork.meal, undefined, 19)).toBe("Dinner");
    expect(suggestMealKind("my breakfast", pork.meal, "Main", 19)).toBe("Breakfast");
    expect(suggestMealKind("", pork.meal, "Snack", 12)).toBe("Snack");
    expect(pork.meal.calories).toBe(414);
    expect((await submit("")).status).toBe(400);
    expect((await submit("", [...photos, photos[0]])).status).toBe(400);
    expect((await submit("", ["https://example.com/image.jpg"])).status).toBe(400);
    expect((await submit("Rice", [], "https://example.com")).status).toBe(403);
    upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await submit("Rice")).status).toBe(503);
    upstream.mockRejectedValueOnce(new Error("Connection refused"));
    expect((await submit("Rice")).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(9);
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
      summary: "Grilled chicken with white rice.", reply: "Estimated portions.", portions: [{ food: "chicken breast", grams: 100 }, { food: "white rice", grams: 200 }], labels: [],
    }) } }],
  }));

  try {
    const result = await handler.fetch(new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Chicken and rice", images }),
    }));
    expect(result.status).toBe(200);
    const { meal } = await result.json();
    expect(getCalories(meal)).toBe(419);
    expect(meal.description).toBe("Grilled chicken with white rice.");
    const [target, init] = upstream.mock.calls[0];
    expect(target).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-key");
    const body = JSON.parse(String(init?.body));
    expect(body.messages[1].content).toEqual([
      { type: "text", text: "Chicken and rice" },
      ...images.map((url) => ({ type: "image_url", image_url: { url } })),
    ]);
    upstream.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "61" } }));
    const limited = await handler.fetch(new Request(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Chicken and rice", images }),
    }));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error).toContain("Groq has temporarily limited AI requests. Try again in about 2 min.");
  } finally {
    upstream.mockRestore();
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
  }
});

test("configured OpenAI provider receives photos and uses readable label totals", async () => {
  const upstream = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      kind: "Breakfast", summary: "Yogurt with granola.", reply: "One labeled serving.",
      portions: [],
      labels: [
        { name: "Yogurt", servings: 1, calories: 140, protein: 12, carbs: 13, fat: 4 },
        { name: "Granola", servings: 1, calories: null, protein: 5, carbs: 30, fat: 10 },
      ],
    }) } }],
  }));
  try {
    const response = await estimateMeal(new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "", images: ["data:image/jpeg;base64,/9j/2Q=="] }),
    }), { provider: "openai", key: "test-key" });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.source).toBe("label");
    expect(result.meal.type).toBe("Breakfast");
    expect(result.meal.description).toBe("Yogurt with granola.");
    expect(getCalories(result.meal)).toBe(370);
    const [endpoint, init] = upstream.mock.calls[0];
    expect(endpoint).toBe("https://api.openai.com/v1/chat/completions");
    expect(JSON.parse(String(init?.body)).messages[1].content[1].type).toBe("image_url");
  } finally {
    upstream.mockRestore();
  }
});

test("typed macro amounts override photo estimates and English notes get English names", async () => {
  const upstream = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
    done: true, done_reason: "stop", message: {content: JSON.stringify({
      title: "Свиная котлета", summary: "Pork with 45 g protein", reply: "45 g protein",
      portions: [{food:"pork chop", grams:180}], labels:[]
    })}
  }));
  try {
    const {meal} = await (await submit("25 proteins", ["data:image/jpeg;base64,/9j/2Q=="])).json();
    expect(meal.protein).toBe(25);
    expect(meal.title).toMatch(/pork/i);
    expect(meal.description).not.toContain("45 g protein");
    expect(meal.calories).toBe(100 + 9 * meal.fat + 4 * meal.carbs);
  } finally { upstream.mockRestore(); }
});

test("portion scaling, database fallback and explicit whole meal values", async () => {
  const scaled = await (await submit("250 g yogurt, per 100 g: 10 g protein, 6 g carbs, 2 g fat")).json();
  expect(scaled.meal).toMatchObject({protein:25,carbs:15,fat:5,calories:205});
  const partial = await (await submit("100 g banana, 25 proteins")).json();
  expect(partial.meal).toMatchObject({protein:25,carbs:23,fat:0,calories:192});
  const whole = await (await submit("400 g bowl, 25 proteins, 0 fat, 30 carbs, 225 kcal for the whole meal")).json();
  expect(whole.meal).toMatchObject({protein:25,carbs:30,fat:0,calories:225});
  expect((await (await submit("25 proteins per 100 g")).json()).meal).toBeNull();
});

test("Russian per-100-g overrides scale with the whole photo portion or typed weight", async () => {
  const upstream = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
    done: true, done_reason: "stop", message: {content: JSON.stringify({
      title: "Котлета", reply: "", labels: [],
      portions: [{food:"grilled meat patty", grams:120}, {food:"mashed potatoes", grams:150}, {food:"coleslaw", grams:80}]
    })}
  }));
  try {
    const photos = ["data:image/jpeg;base64,/9j/2Q=="];
    const note = "25 грамм протеина на 100 грамм";
    const result = await (await submit(note, photos)).json();
    expect(result.meal.protein).toBe(88);
    expect(result.meal.fat).toBeGreaterThan(0);
    expect(result.reply).toContain("350 г");
    expect((await (await submit(note + ", порция 200 г", photos)).json()).meal.protein).toBe(50);
    expect((await (await submit("25 г белка, 0 г жира, 30 г углеводов", photos)).json()).meal)
      .toMatchObject({protein:25, fat:0, carbs:30, calories:220});
  } finally { upstream.mockRestore(); }
});

test("single dish name corrects the title without changing the meal", async () => {
  const { reviseMeal } = await import("../src/scripts/estimate");
  const base = {id:"1", type:"Lunch" as const, title:"Pork chop plate", calories:563, protein:45, fat:25, carbs:37};
  const result = await reviseMeal(base, "Котлета", [], new AbortController().signal);
  expect(result.meal).toEqual({...base, title:"Котлета"});
  expect((await (await submit("30 g gravy, 10 g butter, 2 g dill")).json()).meal.calories).toBe(91);
});

test("Russian photo meal resolves patty variants without dropping the side", async () => {
  let food = "fryed meat patty";
  const upstream = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
    done:true, done_reason:"stop", message:{content:JSON.stringify({
      title:"Котлета с пюрешкой", reply:"", labels:[],
      portions:[{food, grams:120},{food:"mashed potatoes", grams:150}]
    })}
  }));
  try {
    const plate = async () => (await (await submit("Котлета с пюрешкой", ["data:image/jpeg;base64,/9j/2Q=="])).json()).meal;
    const meal = await plate();
    expect(meal.title).toBe("Котлета с пюрешкой");
    expect(meal.carbs).toBeGreaterThan(0);
    expect(meal.protein).toBeGreaterThan(30);
    for (food of ["fried meat patty", "pan-fried ground beef patty", "grilled meat patty"])
      expect((await plate()).calories).toBe(meal.calories);
    food = "fried mystery patty";
    expect(await plate()).toBeNull();
  } finally { upstream.mockRestore(); }
});

test("a photo keeps its macros across names but weights get a separate estimate", async () => {
  const {requestEstimate} = await import("../src/scripts/estimate");
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const cache = new Map();
  Object.defineProperty(globalThis, "localStorage", {configurable:true, value:{getItem:cache.get.bind(cache), setItem:cache.set.bind(cache)}});
  let calls = 0;
  const upstream = spyOn(globalThis,"fetch").mockImplementation(async () => Response.json({
    reply:"", meal:{type:"Lunch", title:"Pork chop plate", protein:++calls === 1 ? 45 : 35, carbs:37, fat:25, calories:563}
  }));
  try {
    const estimate = async (message:string) => (await requestEstimate({message,images:["photo"]}, new AbortController().signal)).meal;
    const first = await estimate("");
    for (const title of ["Котлета","Котлета с пюрешкой","Pork chop plate"]) {
      expect(await estimate(title)).toMatchObject({title, protein:first!.protein, fat:25, carbs:37, calories:563});
    }
    expect(calls).toBe(1);
    expect((await estimate("200 g pork"))?.protein).toBe(35);
    await estimate("без масла");
    expect(calls).toBe(3);
  } finally {
    upstream.mockRestore();
    if (storage) Object.defineProperty(globalThis,"localStorage",storage);
    else Reflect.deleteProperty(globalThis,"localStorage");
  }
});

test("cucumber and vegetable salad resolve locally, missing ingredient uses USDA per 100g", async () => {
  const { calculatePortions } = await import("./food-catalog");
  const lookup = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({foods: [{
    fdcId: 123, description: "Testfruit, raw",
    foodNutrients: [1008,1003,1005,1004].map((nutrientId,i) => ({nutrientId,value:[40,1,9,0][i]})),
  }]}));
  try {
    const result = await calculatePortions(["cucumber","vegetable salad","testfruit"].map(food => ({food,grams:50})));
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(result.meal?.calories).toBe(40);
  } finally { lookup.mockRestore(); }
});

test("USDA coffee plus an AI-only product survive a lookup outage", async () => {
  const { calculatePortions } = await import("./food-catalog");
  const lookup = spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline"));
  try {
    const fallback = { kcal100: 200, protein100: 10, carbs100: 22, fat100: 8 };
    const result = await calculatePortions([
      { food: "coffee, brewed, black", grams: 300, ...fallback },
      { food: "house biscuit", grams: 50, ...fallback },
    ]);
    expect(result.estimated).toEqual(["house biscuit"]);
    expect(result.meal).toMatchObject({ calories: 103, protein: 5.4, carbs: 11, fat: 4.1 });
    expect((await calculatePortions([{food:"house biscuit", grams:50, ...fallback, fat100:-1}])).meal).toBeNull();
  } finally { lookup.mockRestore(); }
});
