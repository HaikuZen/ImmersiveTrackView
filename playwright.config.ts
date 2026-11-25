// The smoke test: the app in Chromium with WebGPU, against the dev server.
//
//   npx playwright test
//
// WebGPU runs on the machine's GPU. CHROMIUM names a Chromium or Chrome to
// use (Debian's /usr/bin/chromium by default on Linux); without it, the one
// Playwright installs (`npx playwright install chromium`). It needs network
// access for the map's hosted tiles.
import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const executablePath = process.env.CHROMIUM ?? (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);

export default defineConfig({
  testDir: "tests/smoke",
  timeout: 90_000,
  use: {
    baseURL: "http://localhost:5181",
    viewport: { width: 1280, height: 800 },
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--enable-gpu", "--ignore-gpu-blocklist"],
    },
  },
  webServer: { command: "npx vite --port 5181 --strictPort", url: "http://localhost:5181", reuseExistingServer: true },
});
