import { defineConfig } from "vite";

export default defineConfig({
  // The map's own chunks are large (the engine, its WebAssembly, the globe's overview).
  build: { target: "esnext", chunkSizeWarningLimit: 1500 },
  worker: { format: "es" },
  // Not pre-bundled in dev: the map loads some of its modules lazily from its
  // own files, and a pre-bundled copy beside them would be a second instance
  // of the same modules, with the map never drawing a frame.
  optimizeDeps: { exclude: ["@artembobkin/immersive-map"] },
  server: { port: 5180 },
  preview: { port: 4180 },
});
