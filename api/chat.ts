import { estimateMeal } from "../server/chat.js";

export const maxDuration = 75;

export default {
  fetch(request: Request) {
    const openaiKey = process.env.OPENAI_API_KEY;
    const groqKey = process.env.GROQ_API_KEY;
    const hosted = openaiKey ? { provider: "openai" as const, key: openaiKey }
      : groqKey ? { provider: "groq" as const, key: groqKey } : undefined;
    return estimateMeal(request, hosted ?? null);
  },
};
