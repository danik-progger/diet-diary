# NutriDay

Private nutrition diary web app built with Preact and Vite.

```bash
bun install
bun run dev
```

Open `http://localhost:1420/`. For deployment, run `bun run build` and publish `dist/` to a private HTTPS site. On iPhone, open that site in Safari and use **Add to Home Screen**.

Entries currently live in this browser's local storage. They do not sync or back up automatically.

## Meal chat

Install [Ollama](https://ollama.com/download) on the computer running NutriDay. Open the Ollama app or start it with `ollama serve`. Then download Qwen2.5-VL 3B once (about 3.2 GB).

```sh
ollama pull qwen2.5vl:3b
```

Run `bun run serve` in a second terminal alongside `bun run dev`. In **Chat**, describe a meal and attach up to two photos. You can also submit either input on its own. Review the estimated calories and grams of protein, carbs, and fat, then log the meal. Chat entries start under **Snack**. You can edit a saved entry in **Food**.

On Vercel, add a free-tier Groq API key as a sensitive `GROQ_API_KEY` environment variable in Preview and Production. The server sends meal text and photos to Groq’s Qwen 3.8 27B model for estimation, subject to Groq’s free quota.

For higher hosted limits, set a sensitive `OPENAI_API_KEY` in Vercel. When configured, it takes precedence over Groq, and the server sends meal text and photos to GPT-4.1 mini. The API has separate limits and billing. Eligible ChatGPT plans can claim [OpenAI API credits](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions).

The bundled U.S. Department of Agriculture [FoodData Central](https://fdc.nal.usda.gov/download-datasets/) FNDDS 2021–2023 catalog supplies calories and macros per 100 g. Enter measured portions such as `100 g chicken breast, 200 g white rice` to look up supported foods without calling a model. For photos, the model identifies foods and estimates their weights before the server calculates nutrition. Readable nutrition labels can supply values directly. The browser caches up to 30 successful estimates for identical submissions, using a digest of the inputs as the lookup key.

For a self-hosted deployment with chat, run `bun run build` and `bun run serve`. The Bun server serves both the built app and the chat API on loopback port 1421 by default. Put it behind a private HTTPS reverse proxy with access control and preserve the original Host header. Static hosting alone supports manual tracking only.

Ollama runs on the same computer as the Bun server. The model runs locally without an API key or per-request fees. Keep Ollama running while using chat. Photo-based portions are approximate. The diary stores confirmed meal estimates locally. Chat messages and photos are kept in memory until you reload or close the app.
