import { estimateMeal } from "../server/chat.js";

export const maxDuration = 75;

export default {
  fetch(request: Request) {
    const token = process.env.GROQ_API_KEY;
    if (!token) return Response.json({ error: "Hosted meal chat needs GROQ_API_KEY configured." }, { status: 503 });
    return estimateMeal(request, token);
  },
};
