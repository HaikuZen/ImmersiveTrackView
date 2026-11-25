import { defineConfig } from "vitest/config";

// The unit tests; tests/smoke is Playwright's (`npm run smoke`).
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
