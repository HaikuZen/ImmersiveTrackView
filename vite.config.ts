import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

/** A package's version, for the About box. */
const versionOf = (path: string): string => (JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as { version: string }).version;

export default defineConfig({
  // The address the built site is served under: "/" by default, and
  // "/ImmersiveTrackView/" on GitHub Pages (set by .github/workflows/pages.yml).
  base: process.env.BASE_PATH ?? "/",
  define: {
    __APP_VERSION__: JSON.stringify(versionOf("./package.json")),
    __MAP_VERSION__: JSON.stringify(versionOf("./node_modules/@artembobkin/immersive-map/package.json")),
  },
  // The map's own chunks are large (the engine, its WebAssembly, the globe's overview).
  build: { target: "esnext", chunkSizeWarningLimit: 1500 },
  worker: { format: "es" },
  server: { port: 5180 },
  preview: { port: 4180 },
});
