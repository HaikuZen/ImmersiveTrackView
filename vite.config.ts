import { defineConfig } from "vite";

export default defineConfig({
  // The address the built site is served under: "/" by default, and
  // "/ImmersiveTrackView/" on GitHub Pages (set by .github/workflows/pages.yml).
  base: process.env.BASE_PATH ?? "/",
  // The map's own chunks are large (the engine, its WebAssembly, the globe's overview).
  build: { target: "esnext", chunkSizeWarningLimit: 1500 },
  worker: { format: "es" },
  server: { port: 5180 },
  preview: { port: 4180 },
});
