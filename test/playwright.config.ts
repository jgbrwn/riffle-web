import { defineConfig, devices } from "@playwright/test";

// BASE: the site to test (a deploy, or test/serve.mjs, which is started if BASE is not given).
const local = !process.env.BASE;
export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1, // a solve takes every core
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: process.env.BASE || "http://localhost:18899", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: local ? { command: "node serve.mjs 18899", url: "http://localhost:18899/", reuseExistingServer: true } : undefined,
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], viewport: { width: 1400, height: 900 } } },
    { name: "safari", use: { ...devices["Desktop Safari"], viewport: { width: 1400, height: 900 } } },
  ],
});
