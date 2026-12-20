import { estimateMeal } from "./chat";

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.PORT ?? 1421),
  maxRequestBodySize: 520_000,
  idleTimeout: 120,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/chat") return estimateMeal(request);
    if ((request.method !== "GET" && request.method !== "HEAD") ||
      !/^\/(?:assets\/)?[\w.-]*$/.test(pathname) || pathname.endsWith("/.") || pathname.endsWith("/..")) {
      return new Response("Not found", { status: 404 });
    }
    const file = Bun.file(new URL(`../dist${pathname === "/" ? "/index.html" : pathname}`, import.meta.url));
    if (!await file.exists()) return new Response("Not found", { status: 404 });
    return new Response(request.method === "HEAD" ? null : file, { headers: { "Content-Type": file.type } });
  },
});

console.info(`NutriDay server listening on ${server.url}`);
