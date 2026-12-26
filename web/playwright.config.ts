import { defineConfig } from "@playwright/test";

// In CI the app runs as a production build: the dev server compiles every route on its first hit, which is slow.
// Locally it stays on the dev server.
const production = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://localhost:3000" },
  webServer: {
    command: production ? "npm run build && npm run start" : "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: production ? 300_000 : 120_000,
  },
});
