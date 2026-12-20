import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

const proxy = { "/api/chat": { target: "http://127.0.0.1:1421", changeOrigin: false } };

export default defineConfig({
  plugins: [preact()],
  server: { port: 1420, strictPort: true, proxy },
  preview: { proxy },
});
