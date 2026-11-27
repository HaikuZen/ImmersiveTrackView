import { defineConfig } from "vite";

export default defineConfig({
  // The map's own chunks are large (the engine, its WebAssembly, the globe's overview).
  build: { target: "esnext", chunkSizeWarningLimit: 1500 },
  worker: { format: "es" },
  server: { port: 5180 },
  preview: { port: 4180 },
});
